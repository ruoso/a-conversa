# Architecture

> Status: Early architectural design phase. Foundational decisions made; specific tech-stack choices still open.

This document describes the engineering shape of `a-conversa` — how the data model and methodology defined in [data-model.md](data-model.md) and [methodology.md](methodology.md) get implemented as a working system. It is the engineering counterpart to those two design docs.

## Scope (v1)

V1 is the **live YouTube show format**: real-time debate with one moderator, two debaters, an audience watching the broadcast, and replay available afterward. It also includes **Solo Prep** — a single-participant session mode in which one person maps their own side of a topic as preparation, reusing the whole session machinery via a boolean `solo` flag (see [solo-prep.md](solo-prep.md)). Promotion of a prep session into a live debate stays out of scope for v1.

## Sessions and the global graph

A **session** is a single debate. Each session is independent — it has its own host, its own authenticated participants (moderator and debaters), its own event log, and its own state. Sessions are the unit of activity in the platform.

**Nodes and edges are global graph entities, related to sessions M-N.** A node (with its wording) and an edge (with its role and endpoints) exist independently of any session. A node may appear in many sessions; a session contains many nodes and edges. This lets one session **build on top of another** — a debate in session B can reference a node that was first introduced in session A, citing prior establishment without recreating it.

What's global vs. session-scoped:

- **Global (intrinsic to the graph entity):**
  - Node: `id`, `wording` (the statement text), creator, creation timestamp.
  - Edge: `id`, `role`, source/target node ids, creator, creation timestamp.
- **Session-scoped (in the session's event log):**
  - Node `classification` facet (the same statement may be read as `normative` in one debate and `value` in another).
  - `substance` facets (per-session — agreement on truth depends on participants).
  - Per-participant agreement state on every facet.
  - Axiom marks (per-participant by definition; participants are session-scoped).
  - Annotations.
  - All structural diagnostics computed against the session's view of the graph.

A node referenced in a new session **starts fresh** in v1: participants re-engage with classification, substance, axiom-marking, etc. State does not auto-inherit from prior sessions. Future versions may offer "import with prior state as starting proposal" as a courtesy, but inheritance-by-default would let one session implicitly bind another's participants.

Edges work the same way: the structural fact "edge E with role `supports` from N1 to N2 exists in the global graph" is global; whether a given session's participants agree the support holds is session-scoped.

### Cross-session reference permissions

Sessions are **public by default**; the host may mark a session **private**. Reference rules follow:

- **Public session** — any authenticated user can reference the session's nodes and edges in a new session.
- **Private session** — only participants of the original session (or the host) can reference its nodes and edges.

This aligns with the YouTube-show context (shows are public by their nature) while preserving the option for private debates that aren't meant to be cited externally.

### Session lifecycle markers

A session row carries two nullable timestamps that mark its position in the lifecycle:

- **`started_at`** (`TIMESTAMPTZ NULL`) — `NULL` ⟺ the session is still in its **lobby** (gathered, not yet begun); non-`NULL` ⟺ it has **started**. Added by migration [`0018_sessions_started_at.sql`](../apps/server/migrations/0018_sessions_started_at.sql), which also backfills existing rows and creates a partial index for the public list (`WHERE privacy = 'public' AND started_at IS NOT NULL`).
- **`ended_at`** (`TIMESTAMPTZ NULL`) — `NULL` ⟺ the session is **live**; non-`NULL` ⟺ it has **ended**.

The two markers together place a session in one of three states: lobby (`started_at IS NULL`), live (`started_at IS NOT NULL AND ended_at IS NULL`), or ended (`ended_at IS NOT NULL`).

The ended state is **reversible**: a moderator may **restart** an ended session, moving it ended → live. A restart resets `ended_at` back to `NULL` and leaves `started_at` untouched, so the row returns to the live state (`started_at IS NOT NULL AND ended_at IS NULL`) — it does not return to the lobby. The transition is carried by the `session-restarted` event (see *State model: event-sourced* below) and is exposed by `POST /api/sessions/:id/restart`, which shares the end endpoint's authority/visibility contract (moderator-only — `403` for a non-host, `404` for a session the caller cannot see) and refuses a session that is not currently ended with `409`.

### Session discovery

Two HTTP listing endpoints let users find sessions rather than navigating by direct URL:

- **`GET /api/sessions/mine`** — authenticated ([`apps/server/src/sessions/routes.ts:2169`](../apps/server/src/sessions/routes.ts)). Returns the caller's own sessions, each row annotated with the caller's role in that session (`host` | `moderator` | `debater-A` | `debater-B`). It applies **no** public-visibility gate: the caller's lobby and ended sessions are both included, since the point is to let a participant resume or revisit their own work. It requires a valid session cookie — the standard authenticated HTTP posture is unchanged here.
- **`GET /api/sessions/public`** — **anonymous** ([`routes.ts:2336`](../apps/server/src/sessions/routes.ts)); any session cookie is ignored. Its visibility gate is the load-bearing lobby-secrecy rule, quoted verbatim from the handler ([`routes.ts:2406`](../apps/server/src/sessions/routes.ts)):

  ```sql
  privacy = 'public' AND started_at IS NOT NULL
  ```

  Public **and started**. Unstarted (lobby) public sessions and all private sessions are absent — a not-yet-started session is indistinguishable from a nonexistent one to an anonymous caller. The gate lives **server-side in the endpoint**; the listing UI pins the same predicate as defence in depth, but the server is the boundary. The response carries **listing fields only** (id, topic, lifecycle timestamps) — no host identity, no participant data.

  Note the deliberate divergence from the anonymous **WS** subscribe gate (ADR 0029), which additionally requires `ended_at IS NULL`. The listing gate is `started_at`-only, so an **ended** public session still appears in the public list — that is the discovery path to its replay (`/a/replay/:id`). Whether an anonymous viewer may then see the replay *content* is the separate concern decided in [ADR 0045](adr/0045-audience-replay-surface-visibility-gating.md); the listing gate only decides what is *discoverable*.

## State model: event-sourced

The data model treats the change history as canonical and the current graph as a projection of it. The implementation follows directly:

- The **event log** is the source of truth: every per-facet status transition, every axiom mark, every decomposition / interpretive split / meta-move, every withdrawal of agreement, with proposer, per-participant agreement state, and timestamp.
- **Session lifecycle is logged too.** `session-created`, `session-ended`, and `session-restarted` are recorded as events alongside the methodology events. `session-restarted` (the fifth lifecycle event kind, added by `sl_restart_endpoint`) carries an empty payload; its effect is to clear `ended_at` back to `NULL` and return the session to live. The projection/replay handler applies these in sequence order, so the session's current liveness is derived from the log — the latest lifecycle event by sequence being something other than `session-ended` means the session is live. (Event-envelope shape and the per-kind registry are in [ADR 0021](adr/0021-event-envelope-discriminated-union-with-zod.md).)
- The **current graph** is a projection of the event log into an in-memory data structure for each active debate.
- **Snapshots** (segment breaks, end-of-show artifacts) are named immutable references to a position in the event log. Replay is "play the log up to position X."

This makes replay, withdrawal, audit, segment-snapshots, and post-debate analysis fall out of the same primitive instead of being bolted on.

## Concurrency: server-authoritative real-time

- A single server holds the canonical event log per active debate.
- Clients (moderator, debaters, audience) connect over **WebSockets**.
- The moderator's commit is the only operation that mutates the canonical state. The server validates and broadcasts.
- All clients see proposed changes (in `proposed` state) immediately; committed changes are broadcast as state-transition events.
- No CRDT, no operational transform — the live format doesn't need them.

## Storage

- **PostgreSQL** for everything. Boring, reliable, runs anywhere.
- **Global tables** (one row per entity, no session column): `nodes`, `edges`, `annotations`, `users`.
- **Session tables**: `sessions`, `session_participants`, `session_nodes` / `session_edges` / `session_annotations` (M-N joins recording which graph entities each session includes), and a per-session append-only `session_events` table — the event log.
- **In-memory graph projection per active session**, rebuilt from the session's event log (joined against the global node/edge tables) on session load and updated as events stream in. Cycle detection, multi-warrant detection, and contradiction detection all run against this in-memory representation — cheap for graphs of debate size (tens to low hundreds of nodes).
- **No graph database** in v1. The in-memory projection handles structural queries; the operational and conceptual cost of adding a graph DB isn't justified at this scale.

## Replay

Replay is a v1 feature. Given the event-sourced architecture, replay is essentially free at the data layer; the engineering work is in the **viewer**.

The audience-facing replay surface preserves the on-camera feel of the live show: animated reveals as nodes appear, classification proposals showing in `proposed` state and resolving as participants commit, segment snapshots as natural chapter markers, withdrawals visibly reverting.

The unified primitive across live and replay surfaces is **"render the graph at a position in the event log."** Live = position is "head" with auto-advance as events stream in. Replay = position is anywhere, advanced manually or auto-played.

**Replay is reachable from the live surfaces, not only from discovery.** Each of the three live surfaces (`/m`, `/p`, `/a`) carries a link to the session's replay, and the discovery list shows a "see replay" affordance on every *started* row — live as well as ended — so a live debate's log-so-far can be replayed mid-show. Conversely, the replay surface offers a "go live" return link back to the live audience view *while the session is still live*. That liveness is derived from the same log the replay reads — the latest lifecycle event by sequence not being `session-ended` (the projector rule above) — so a session that has ended (or has not been restarted) shows no "go live" link. None of these added entry points widens who may replay a session; visibility stays gated at the data layer per [ADR 0045](adr/0045-audience-replay-surface-visibility-gating.md).

## Frontend surfaces

V1 ships four distinct surfaces, sharing a TypeScript codebase and connecting to the same backend:

- **Moderator** — full operator UI. Capture text, propose classification, draw edges, propose decomposition / interpretive split / meta-move, commit, view change history, watch structural diagnostics fire. Detailed flow design in [moderator-ui.md](moderator-ui.md).
- **Debaters (×2)** — agreement controls (agree / dispute / withdraw) on each pending facet, plus a read-only graph view. Voting is per-facet, not per-bundle. Designed for a tablet held in the debater's hand or placed nearby. Detailed flow design in [participant-ui.md](participant-ui.md).
- **Audience / broadcast** — read-only, designed for video. Animated reveals on commit, clean typography, distinct visual states for `proposed` / `agreed` / `disputed` / `meta-disagreement`. This is the show. Served at a stable URL that **mirrors session privacy** — public sessions have a public viewer URL (anyone can load); private sessions require auth.
- **Producer / director** — change-history scrubbing, segment-snapshot triggers, possibly OBS scene-switching cues. Useful for a polished broadcast; cuttable from v1 if the moderator surface plus OBS suffice.

### Discovery surface

The four surfaces above are reached from two **discovery routes** in the root app (they list and dispatch into the surfaces; they are not new surfaces of their own — see [ADR 0026](adr/0026-micro-frontend-root-app.md)):

- **`/sessions`** — the anonymous public list ([`apps/root/src/routes/PublicSessionsRoute.tsx`](../apps/root/src/routes/PublicSessionsRoute.tsx)), backed by `GET /api/sessions/public`.
- **`/sessions/mine`** — the authenticated, role-annotated list ([`apps/root/src/routes/MySessionsRoute.tsx`](../apps/root/src/routes/MySessionsRoute.tsx)), backed by `GET /api/sessions/mine`; an unauthenticated visit bounces to login.

Both render a shared list component ([`apps/root/src/discovery/SessionList.tsx`](../apps/root/src/discovery/SessionList.tsx) — search, date filter, pagination, status column) with a per-row actions slot. A row dispatches into the right surface by **role and lifecycle**, computed by [`joinLiveHref.ts`](../apps/root/src/discovery/joinLiveHref.ts) and [`seeReplayHref.ts`](../apps/root/src/discovery/seeReplayHref.ts):

| Role | Lobby | Live | Ended |
| --- | --- | --- | --- |
| host / moderator | `/m/sessions/:id/lobby` | `/m/sessions/:id/operate` | — |
| debater-A / debater-B | `/p/sessions/:id/lobby` | `/p/sessions/:id` | — |
| anonymous (public list) | (hidden — not started) | `/a/sessions/:id` | — |
| any (ended) | — | — | `/a/replay/:id` |

The table above is the **join-live** dispatch; the "see replay" affordance is computed separately by `seeReplayHref.ts` and is non-null for every *started* row — **live as well as ended** — and null only for a lobby row (no log yet). So a live row shows **both** "join live" and "see replay" in its single actions cell, an ended row shows "see replay" alone, and a lobby row shows neither. This deliberately relaxes the earlier `session_discovery` invariant that a row shows *exactly one* of the two (recorded as D6 in `sd_see_replay_link` / `sd_join_live_link`, relaxed by `sl_session_list_replay_always`). The lobby/live split is driven by `started_at` and the ended state by `ended_at`, the same lifecycle markers the listing endpoints use.

### Localization

V1 ships in three locales: **English (US) `en-US`**, **Brazilian Portuguese `pt-BR`**, and **Latin American Spanish `es-419`**. The localization model is recorded in [ADR 0024](adr/0024-frontend-i18n-react-i18next-with-icu.md); the salient points:

- **Catalogs live in a shared workspace.** `packages/i18n-catalogs/` exports per-locale JSON (`en-US.json`, `pt-BR.json`, `es-419.json`) consumed by all four UI workspaces — the same pattern as `packages/ui-tokens` for design tokens.
- **Public audience and replay use a URL prefix** (`/{locale}/sessions/{id}`, `/{locale}/replay/{id}`) so a producer pointing OBS at the URL chooses the locale explicitly without a user session.
- **Moderator, participant, and private audience use browser detection plus a user-preference cookie**, settable via a small UI control next to the screen-name capture step.
- **The server is locale-agnostic.** The `ApiError` envelope's `code` field is the locale-stable contract; `message` stays English as a developer aid. The server does not parse `Accept-Language` in v1.
- **Methodology vocabulary is localized at the render layer only.** Statement kinds, edge roles, facet states, vote choices, annotation kinds, and diagnostic kinds stay English-coded in the event log, the Postgres schema, the WebSocket payloads, and the OpenAPI spec. The localized rendering is keyed off the English value via the catalog. This preserves event-log durability across translation updates.
- **Participant-supplied content (statement wordings) is not translated.** A debate held in pt-BR has pt-BR wordings on its nodes regardless of which UI locale the moderator runs.

### Test mode

A separate mode (no live participants) loads a saved debate's event log and presents the current graph state plus a **timeline scrubber** that walks backward (and forward) through the event history. Used for design iteration, debugging diagnostics, and demoing the system without three live participants.

The timeline is built on the same "render at log position" primitive as the audience view; test mode is the audience surface with a scrubber instead of live event streaming.

**Granularity is per-event.** Every event in the log is a scrubber stop — proposals, individual participant votes, commits, withdrawals, snapshots, and so on. This makes the methodology's fine-grained workflow visible (e.g., "here's the moment Ben voted dispute on N1's classification, before Maria committed").

## Graph rendering

- **Cytoscape.js** for the audience view — strong layout algorithms, animation hooks, customizable styling for distinct facet/state rendering.
- **ReactFlow** likely for the moderator UI — better drag-to-create-edge ergonomics and direct-manipulation feel for the operator.
- One library if the cost of two is too high; revisit during prototyping.

## Identity

- **Federated identity** via OAuth — accept generic OAuth providers, with first-class wiring for the familiar ones (Google, GitHub, GitLab, etc.).
- **Do not read identity profile data.** OAuth is used purely as an authentication signal.
- **Ask each user a screen name** during the connect flow. The screen name is the only piece of user-supplied info the platform stores.
- **All session participants must be authenticated.** Moderator, debaters, and (for direct viewer pages) anyone joining a session in any role. The audience watching via the OBS broadcast does not authenticate against the platform — they're consuming the produced video and never touch the application.
- **v1 role conflation: host == moderator.** The user who creates a session is the moderator, and the moderator gate is the same as the host check. The event-payload vocabulary already distinguishes `actor` from `host`, so a future task can split these roles without changing the wire format. See [`tasks/refinements/backend-hardening/host_moderator_role_note.md`](../tasks/refinements/backend-hardening/host_moderator_role_note.md). In a **Solo Prep** session (the `solo` flag is set) this conflation extends one step further: the same person is also the sole **position-holder**, so they may mark axioms and hold substance stances that the neutral-moderator rule otherwise reserves to debaters. The two semantic bends are recorded in [ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md); see also [solo-prep.md](solo-prep.md).

This minimizes the PII surface, keeps the open-source story clean (no proprietary identity service required), and lets participants use the platform without revealing more than they want to.

## Broadcast integration

- Audience surface served at a stable URL.
- The producer points an **OBS browser source** at that URL.
- Most accessible for anyone wanting to adopt the format — OBS is the standard, browser sources are universal, no plugin compilation required.

## Deployment

- **Always-on cloud server**, multi-tenant from the start. Hosting cost is low; the live-show experience benefits from a stable URL and persistent state across sessions.
- **Single Docker image** for the application + a managed PostgreSQL.
- The whole stack reproducible by anyone running their own instance — that is part of the open-source story.

Each debate is its own event log; multi-tenancy is lightweight (no cross-debate queries on the live path).

## Local development environment

**Development is done entirely locally** using a Docker Compose setup that brings up everything the application needs. A developer cloning the repo runs a single command and has the full stack running on their machine.

The Compose file brings up:

- The application server.
- PostgreSQL.
- A **local OAuth provider** (e.g., a small mock-OAuth service or a dev-mode self-hosted identity service) so that the auth flow works without depending on external providers during development. Dev accounts and screen names can be created freely; nothing leaves the local machine.
- Any other supporting services the prototype needs (e.g., a static-asset server for the audience surface during dev).

Goals of the local-dev story:

- **One command** to start the full stack — no per-developer secrets, no external account setup required.
- **No reliance on cloud services** for routine development. Every external dependency has a local equivalent or stub in the Compose set.
- **Reproducible builds** — the same Compose file should produce the same dev environment on any machine that has Docker.
- **Aligns with the open-source ethos** — anyone can clone the repo and develop without having to set up infrastructure.

The cloud deployment is a different deployment target (managed Postgres, real OAuth providers, real domain/TLS, etc.) but uses the same application image as local-dev.

## Open architectural questions

- **Backend language / framework.** TypeScript / Node, Go, Elixir (Phoenix has first-class real-time), Rust — all viable. Pick during prototyping based on team preference.
- **Frontend framework.** React, Svelte, Solid — pick during prototyping. Must play well with the chosen graph-rendering library.
- **One graph library or two.** Cytoscape for audience and ReactFlow for moderator vs. one library across surfaces. Resolve during UI prototyping.
- **Auth library / OAuth implementation.** Self-hosted (Keycloak, Authelia, hand-rolled OAuth client) vs. hosted (Auth0, Clerk). Self-hosted aligns with open-source values; hosted is faster to ship.
- **Producer / director surface in v1?** Deferred. The moderator surface plus OBS may do enough; revisit during prototyping.
- **Inheriting prior session state.** Deferred. V1 says imported nodes start fresh in the new session. Whether to add opt-in "import the prior session's classification / axiom marks as starting proposals" is a possible future feature, especially for series-episode formats.
