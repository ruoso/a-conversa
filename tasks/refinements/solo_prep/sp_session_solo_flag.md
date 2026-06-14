# sp_session_solo_flag — Solo mode flag on sessions + creation

## TaskJuggler entry

`solo_prep.sp_session_solo_flag` — defined in
[`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) (lines 30–35). Back-link
note on the task:

> Add a `solo` mode flag to the sessions row (boolean vs. mode-enum is an open
> refinement question) and thread it through session creation and the session
> response/projection. Backend foundation for the solo behaviors; reuses
> backend.session_management wholesale.

This is the **first implementing leaf of the M13 Solo Prep milestone**
(`m_solo_prep`, [`tasks/99-milestones.tji`](../../99-milestones.tji)). It
`depends !sp_adr` — the foundational ADR is settled — and four solo siblings
chain off it (`sp_agreement_satisfied`, `sp_operator_position_acts`,
`sp_create_toggle`, `sp_discovery_badge`).

## Effort estimate

**1d** (from the `.tji`). A single field threaded end-to-end through one
already-well-trodden seam (the privacy field is the exact template), plus a
migration, a Cucumber scenario, and Vitest coverage. No new architecture — the
ADR-level decisions are already recorded in
[ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).

## Inherited dependencies

**Settled:**

- **[ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)**
  (via `!sp_adr`) — records that a session carries a **`solo` mode flag** and
  that every solo-specific branch keys off it; it explicitly defers the
  *concrete column shape* (boolean vs. `mode` enum) to **this task**: "concrete
  column shape — boolean vs. `mode` enum — deferred to
  `solo_prep.sp_session_solo_flag`; not an ADR-level choice."
- **[`docs/solo-prep.md`](../../../docs/solo-prep.md)** — settled design. "Entry
  point: a flag on session creation" (lines 104–111): the same creation
  endpoint, with a `solo` (mode) flag on the session row; "no dedicated route
  and no separate creation flow." Open questions (lines 145–151) list the
  column shape and toggle/badge wording as the only remaining implementation
  choices.
- **The privacy-field end-to-end trace** — the existing
  `backend.session_management` seam threads exactly one optional creation field
  (privacy) through migration → create request → insert → session-created event
  → response, with Cucumber + Vitest pinning it. Solo follows that template
  byte-for-byte (paths below).

**Pending:** none of this task's dependencies are pending — `sp_adr` is `complete
100`. The *consumers* of the flag are downstream and out of scope here (see
Constraints).

## What this task is

Add a **`solo` boolean** to the `sessions` table and thread it through the
session-creation path so that:

1. a session can be **created as solo** (an optional `solo` field on the
   existing `POST /sessions` body, defaulting to `false`);
2. the flag is **persisted** on the row and **recorded in the `session-created`
   event payload** (so replay/projection reconstruct it); and
3. the flag is **exposed on the session response** (`SessionResponse` and the
   `MySessionResponse` per-row shape) so downstream UI and engine tasks can read
   it.

This task **produces and exposes** the flag. It does **not** consume it — the
auto-commit behavior (`sp_agreement_satisfied`), the operator-position acts
(`sp_operator_position_acts`), the creation toggle (`sp_create_toggle`), and the
My Sessions badge (`sp_discovery_badge`) are separate leaves that read the flag
this task lands.

## Why it needs to be done

It is the **backend foundation** for the whole M13 group: every solo behavior is
gated on `session.solo` per ADR 0049 ("A flag, not a role, drives behavior" —
"Every solo-specific branch keys off the session's `solo` flag, never off 'the
moderator happens to be the only participant'"). Until the flag exists on the
row, in the event log, and on the response, none of the four dependent leaves
have anything to branch on. Doing the threading once, here, keeps the dependent
tasks pure (a server gate in `commit.ts`; a frontend toggle; a frontend badge)
rather than each re-deriving where the flag lives.

## Inputs / context

**The privacy field — the template to mirror** (all in
[`apps/server/src/sessions/routes.ts`](../../../apps/server/src/sessions/routes.ts)
unless noted):

- Migration that introduced the column with a default:
  [`apps/server/migrations/0002_sessions.sql:44`](../../../apps/server/migrations/0002_sessions.sql)
  — `privacy TEXT NOT NULL DEFAULT 'public' CHECK (privacy IN ('public','private'))`.
- Pattern for *adding* a session column post-hoc:
  [`apps/server/migrations/0018_sessions_started_at.sql`](../../../apps/server/migrations/0018_sessions_started_at.sql)
  (adds `started_at TIMESTAMPTZ NULL`). **Latest migration is `0019`**
  ([`0019_session_events_session_restarted.sql`](../../../apps/server/migrations/0019_session_events_session_restarted.sql)),
  so the new one is **`0020`**.
- Create-body schema (Fastify JSON-schema, `additionalProperties: false`):
  `routes.ts:943-962` (`createSessionBodySchema`) — `privacy` is an optional
  enum property.
- Handler extract + default: `routes.ts:1806-1808` —
  `const privacy = body.privacy ?? 'public';`.
- INSERT: `routes.ts:1821-1826` —
  `INSERT INTO sessions (host_user_id, privacy, topic) VALUES ($1,$2,$3) RETURNING ...`.
- `session-created` event payload assembly: `routes.ts:1857-1862` (includes
  `privacy`).
- Row interface: `routes.ts:292-299` (`SessionsInsertRow`).
- Response schema + mapper (camelCase): `routes.ts:316-354`
  (`sessionResponseSchema`, required list) and `routes.ts:1487-1503`
  (`sessionRowToResponse`).
- Per-row "My Sessions" shape (feeds the discovery badge):
  `routes.ts:463-520` (`mySessionResponseSchema`, adds `startedAt` + `role`) and
  `routes.ts:1531-1551` (`mySessionRowToResponse`).
- Public listing shape (deliberately minimal): `routes.ts:607-640`
  (`publicSessionResponseSchema` — `{ id, topic, startedAt, endedAt }`).
- Shared event payload Zod schema:
  [`packages/shared-types/src/events.ts:223-232`](../../../packages/shared-types/src/events.ts)
  (`sessionCreatedPayloadSchema`, includes `privacy`) — `validateEvent` enforces
  it schema-on-write.

**Where the flag will later be *consumed* (out of scope here, for orientation):**

- The commit gate's empty-non-moderator-set arm:
  [`apps/server/src/methodology/handlers/commit.ts:225-237`](../../../apps/server/src/methodology/handlers/commit.ts)
  (and its twin at `:299`) — read by `sp_agreement_satisfied`.
- The personal-axiom self-guard:
  [`apps/server/src/methodology/handlers/propose.ts:552`](../../../apps/server/src/methodology/handlers/propose.ts)
  — read by `sp_operator_position_acts`.

**Test harness:**

- Cucumber create-session feature to model on:
  [`tests/behavior/backend/create-session.feature:21-32`](../../../tests/behavior/backend/create-session.feature)
  (asserts response body + event payload fields for privacy); steps in
  [`tests/behavior/steps/backend-create-session.steps.ts`](../../../tests/behavior/steps/backend-create-session.steps.ts);
  pglite world + migration runner in
  [`tests/behavior/support/world.ts`](../../../tests/behavior/support/world.ts)
  and
  [`tests/behavior/support/migrate.ts:50-76`](../../../tests/behavior/support/migrate.ts)
  (applies every SQL file in `apps/server/migrations/` lexicographically — the
  new `0020` is picked up automatically).
- Vitest handler coverage:
  [`apps/server/src/sessions/routes.test.ts:939-1043`](../../../apps/server/src/sessions/routes.test.ts)
  (atomic-write test asserting both the sessions row and the session-created
  event land in one transaction).

## Constraints / requirements

- **Reuse the privacy seam wholesale.** Add the field at every layer privacy
  touches, in the same style, with no new abstraction. ADR 0049: solo "reuses
  the whole session machinery wholesale."
- **`solo` is optional on create and defaults to `false`.** A session is a live
  debate unless created as solo. The default is applied in the handler
  (`body.solo ?? false`), matching the privacy pattern, so existing callers and
  the existing Vitest/Cucumber suites stay green.
- **`solo` is persisted on the row *and* in the `session-created` event
  payload.** ADR 0049 leans on replay coherence ("A shared solo session is a
  real event log of agreed commits; the `/a` and replay surfaces render it with
  existing machinery"). The projector/replay reconstructs session state from the
  event log, so the flag must be in the payload, not the row alone — exactly as
  privacy is.
- **`solo` is immutable after creation.** There is **no toggle endpoint** (unlike
  privacy's `PATCH /sessions/:id/privacy`). You cannot turn a live debate into a
  solo prep or vice-versa; promotion of a prep session into a live debate is
  out of scope (`docs/solo-prep.md` "Out of scope", lines 113–124). Add no
  mutation path.
- **Expose `solo` on `SessionResponse` and `MySessionResponse`; do *not* add it
  to `PublicSessionResponse`.** The core response feeds the `/m` console
  (`sp_mod_solo_ui`) and `GET /sessions/:id`; the My Sessions row feeds the
  badge (`sp_discovery_badge`). Whether the public/audience/replay surfaces show
  a "solo" label is an **explicitly deferred open question** (`docs/solo-prep.md`
  lines 149–151; ADR 0049 Consequences) — leave the minimal public shape
  untouched.
- **No flag *consumption* in this task.** Do not edit `commit.ts` or
  `propose.ts`; the agreement/position behaviors are owned by their own leaves.
  This task ends at "the flag is created, persisted, replayed, and readable."
- **Backend build/test gate applies** (per the global rule — this task touches
  source + schema + a migration, so it is **not** a doc-only commit): run the
  backend build and the relevant Vitest + Cucumber suites before the closer
  commits.
- **Migration is additive and forward-only** per the node-pg-migrate convention
  (ADR 0020): `0020_sessions_solo.sql` adds the column with a default; no
  backfill needed because the default covers every existing row.

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md) (no
throwaway verifications), every check below is a **durable, committed** test or
artifact — no transient one-off scripts.

- **Migration.** `apps/server/migrations/0020_sessions_solo.sql` adds
  `solo BOOLEAN NOT NULL DEFAULT false` to `sessions`. Applying it over an
  existing DB leaves every prior row with `solo = false`.
- **Create request.** `createSessionBodySchema` (`routes.ts:943-962`) gains an
  optional `solo: { type: 'boolean' }` property; the handler reads
  `body.solo ?? false` and includes `solo` in the INSERT
  (`routes.ts:1821-1826`) and in the `session-created` event payload
  (`routes.ts:1857-1862`).
- **Shared event schema.** `sessionCreatedPayloadSchema`
  ([`events.ts:223-232`](../../../packages/shared-types/src/events.ts)) gains
  `solo: z.boolean()`; `validateEvent` rejects a `session-created` event missing
  it (schema-on-write).
- **Response shape.** `sessionResponseSchema` and `mySessionResponseSchema` gain
  a required `solo: { type: 'boolean' }`; `sessionRowToResponse` and
  `mySessionRowToResponse` map `row.solo` through.
  `publicSessionResponseSchema` is **unchanged**.
- **Cucumber (protocol/replay seam — the right pin per the backend rule).** A
  scenario in `tests/behavior/backend/create-session.feature`, modeled on
  lines 21–32, asserts the full round-trip of a `solo: true` creation:
  - `POST /sessions` with `solo true` → `201`;
  - the response body's `solo` is `true`;
  - the `session-created` event's payload `solo` is `true`;
  - the `sessions` row's `solo` is `true`.
  - Plus a default-path scenario (omit `solo`) asserting `solo` is `false` on the
    response, the event payload, and the row — pinning the
    "live unless created solo" default.
  (New step phrasings mirror the existing privacy steps in
  `backend-create-session.steps.ts`.)
- **Vitest.** Extend the atomic-write coverage at
  `routes.test.ts:939-1043` to assert `solo` survives into both the sessions row
  and the `session-created` event payload within the single BEGIN→INSERT→INSERT→COMMIT
  transaction, for both `solo: true` and the defaulted-`false` case. Validation
  coverage asserts a non-boolean `solo` yields `400`.
- **Playwright e2e is *not* in scope here, and nothing new is deferred from it.**
  The `solo` flag this task adds is **not reachable from any UI flow**: no route
  or form sets it yet (the toggle is `sp_create_toggle`), and no console reads it
  yet (`sp_mod_solo_ui`). Per the deferred-e2e exception, component/unit coverage
  (Cucumber + Vitest above) stands in for now, and the **existing** WBS leaves
  carry the user-visible Playwright coverage when the surface becomes reachable:
  `sp_create_toggle` (toggle sets the flag) and `sp_e2e` (the end-to-end solo
  flow: create-via-toggle → build/classify/mark-axiom → auto-commit → share →
  cite). **No new WBS leaf is created** — those targets already exist in the M13
  group, so there is no deferred-e2e debt to register.

## Decisions

- **Boolean column `solo`, not a `mode` enum.** ADR 0049 left the column shape
  to this task and framed the feature throughout as "a *flag*" that "drives
  behavior" — a boolean is the literal, minimal realization. There is exactly
  one axis today (solo vs. not), and every consumer branches as `if
  (session.solo)`.
  *Alternative rejected — a `mode TEXT … CHECK (mode IN ('live','solo'))` enum*
  (matching the privacy column's TEXT+CHECK house style and nominally leaving
  room for future modes like "both-sides"): rejected because its headline
  justification is undercut by ADR 0049's own growth path — both-sides is
  reached by **adding a second seat "without a data migration"**, i.e. it is a
  *seat* change, not a new `mode` value, so the enum buys no real extensibility
  here. A boolean also keeps every downstream branch a plain truth-test instead
  of an enum-string comparison scattered across server and three frontend
  locales. `solo` is semantically a *departure flag* from the default (like
  `archived`/`deleted`), for which boolean-default-false is the honest shape;
  `privacy` is two symmetric first-class values, which is why *it* is an enum.
  If a genuine third mode ever appears, a follow-up additive migration (a second
  boolean, or a `mode` column then) is cheap.
- **Flag lives in the `session-created` event payload, not just the row.** Replay
  and audience reconstruct session state from the event log (ADR 0049 relies on
  this for solo replay coherence), so the projector must see `solo` in the
  payload. This mirrors privacy exactly.
  *Alternative rejected — row-only:* a row-only flag would make a replayed solo
  session indistinguishable from a live one in the event stream, breaking the
  "shared solo session replays as a real event log" property ADR 0049 depends on.
- **Immutable after creation; no toggle endpoint.** Set once on create. There is
  no live↔solo conversion (promotion is out of scope), so a mutation path would
  be dead surface and a foot-gun (auto-commit suddenly turning on/off mid-session).
  *Alternative rejected — a `PATCH /sessions/:id/solo` mirroring the privacy
  toggle:* unnecessary and unsafe given the out-of-scope promotion boundary.
- **`solo` exposed on core + My Sessions responses only; public shape
  untouched.** The downstream `/m` console and the discovery badge need the flag;
  the public/audience/replay "solo label" is an explicitly parked open question
  (`docs/solo-prep.md` lines 149–151). Touching `PublicSessionResponse` now
  would pre-empt that deferred product decision.
- **Default `false`, optional on create.** Keeps every existing caller, Vitest
  case, and Cucumber scenario valid without edits and encodes "a session is a
  live debate unless explicitly created solo." Mirrors the privacy default.
- **Cucumber is the acceptance pin (not Vitest-only).** Per the backend rule,
  `solo` crosses the protocol and replay boundary (it enters the
  `session-created` event payload and the session response), so a Cucumber
  scenario over the pglite-backed real Postgres is the correct durable check;
  Vitest covers the handler's atomic-write internals alongside it.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- Added `apps/server/migrations/0020_sessions_solo.sql` — `ALTER TABLE sessions ADD COLUMN solo BOOLEAN NOT NULL DEFAULT false`.
- Extended `packages/shared-types/src/events.ts` — `sessionCreatedPayloadSchema` gains required `solo: z.boolean()`; `validateEvent` now rejects a `session-created` event missing the field.
- Updated `apps/server/src/sessions/routes.ts` — `createSessionBodySchema` (optional `solo`), handler reads `body.solo ?? false`, INSERT + RETURNING includes `solo`, `session-created` payload includes `solo`, `SessionsInsertRow`/`MySessionRow` types, both mappers, both response schemas (required `solo`); `publicSessionResponseSchema` left untouched; no toggle/mutation path added.
- Threaded `solo: false` (or the test value) through ~95 fixture/event literal sites across production code, Vitest suites, Cucumber steps, test-pool shims, and the walkthrough data (`apps/root/src/walkthrough/walkthrough-events.json`, `walkthrough.data.ts`) to keep `validateEvent` and serialization green.
- Added Cucumber scenarios in `tests/behavior/backend/create-session.feature` + `tests/behavior/steps/backend-create-session.steps.ts` pinning the full round-trip for `solo: true` (row, response, event payload) and the `solo`-omitted default-`false` path.
- Extended Vitest coverage in `apps/server/src/sessions/routes.test.ts`: atomic `solo=true` row+event assertion, defaulted-`false` case, and non-boolean `solo` → 400 validation rejection.
- Extended `packages/shared-types/src/events.test.ts` and `packages/shared-types/src/limits.test.ts`: `validateEvent` rejects `session-created` missing `solo`; rejects non-boolean `solo`; limits fixture base patched with `solo: false`.
- Playwright e2e deferred per scope (`solo` flag not yet UI-reachable; `sp_create_toggle` and `sp_e2e` carry that coverage).
