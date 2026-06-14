# sl_docs — DESIGN.md + docs + ADR/refinement amendment pass

## TaskJuggler entry

`session_lifecycle.sl_docs` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines 110–115). Back-link note
on the task:

> Fold the end/restart lifecycle and the live↔replay cross-links into DESIGN.md and
> docs/architecture.md; document the moderator end/restart controls in docs/moderator-ui.md.
> Amendment pass over what this touches: the `session-restarted` event kind (alongside the session
> lifecycle events / ADR 0021 envelope), the relaxed D6 'exactly one' invariant in the
> session_discovery refinements, and ADR 0045 replay-visibility scope now that replay is reachable
> from the live surfaces.

This is the documentation tail of the session-lifecycle milestone (M12). It ships no source code; it
makes the prose, ADR, and refinement record catch up with the eight feature tasks that already
landed (all **Done** 2026-06-13).

## Effort estimate

0.5d (per the `.tji`). The work is reading-bounded, not engineering-bounded: three living-doc edits,
two ADR amendment lines, and two refinement addenda. No build or test surface changes — this is a
doc-only commit (see Decisions D7).

## Inherited dependencies

**Settled** — every feature task this documents is already **Done** (2026-06-13):

- `sl_restart_endpoint` — `POST /api/sessions/:id/restart`; registered the `session-restarted` event
  kind across the discriminated union (`packages/shared-types/src/events.ts`), migration
  `apps/server/migrations/0019_session_events_session_restarted.sql`, and the projection/replay
  handler (`apps/server/src/projection/replay.ts`). Behavior pinned by
  `tests/behavior/backend/restart-session.feature`.
  (Refinement: [`sl_restart_endpoint.md`](sl_restart_endpoint.md).)
- `sl_mod_end_action` / `sl_mod_restart_action` — the moderator End/Restart controls on the operate
  console (`apps/moderator/src/layout/`).
  (Refinements: [`sl_mod_end_action.md`](sl_mod_end_action.md),
  [`sl_mod_restart_action.md`](sl_mod_restart_action.md).)
- `sl_replay_link_moderator` / `_participant` / `_audience` — the replay affordance on each live
  surface.
- `sl_session_list_replay_always` — the relaxed D6 gate (`apps/root/src/discovery/seeReplayHref.ts`),
  which explicitly **deferred** the refinement/ADR amendment to this task
  ([`sl_session_list_replay_always.md`](sl_session_list_replay_always.md) lines 161–163).
- `sl_replay_go_live` — the replay→audience "go live" return link
  (`apps/audience/src/routes/AudienceGoLiveLink.tsx`).
- `sl_e2e` — the cross-surface Playwright suite
  (`tests/e2e/session-lifecycle-journey.spec.ts`). The behavior this task documents is already
  exercised end-to-end; nothing here re-pins it.

**Pending:** none. This task is purely downstream of completed work.

## What this task is

A documentation amendment pass. Three things shipped that the written record does not yet describe:

1. **The end/restart lifecycle.** A session can be ended (`session-ended`) and then reopened
   (`session-restarted`, the new fifth lifecycle event kind), driven by moderator controls on the
   operate console. The `session-restarted` event clears `ended_at` back to `NULL` and returns the
   row to `live`; `started_at` is untouched.
2. **Live↔replay cross-navigation.** Replay is now reachable from the three live surfaces (`/m`,
   `/p`, `/a`) and from every *started* row in the session list (live and ended alike); the replay
   surface offers an inverse "go live" link back to the audience panel while the session is live.
3. **The relaxed D6 invariant.** A live discovery row now shows *both* "join live" and "see replay",
   intentionally relaxing the `session_discovery` D6 "a row shows exactly one of them" invariant.

The task folds (1) and (2) into the living docs (DESIGN.md, `docs/architecture.md`,
`docs/moderator-ui.md`), and runs the immutable-record **amendment pass** the `.tji` note enumerates:
an `## Amendments` line on ADR 0021 (the new event kind) and ADR 0045 (the widened replay
entry-point set), and a dated addendum on the two `session_discovery` refinements that recorded D6.

## Why it needs to be done

It is the milestone's closing task — `sl_e2e` is its only dependency, so it runs after every feature
has landed and been e2e-verified. The repo's convention is that DESIGN.md and `docs/architecture.md`
are the canonical evolving design record (see the memory pointer to DESIGN.md and ADR README on
immutability). Leaving them describing a two-marker, end-only lifecycle while a `session-restarted`
event and four new replay entry points are live in production code is exactly the drift the
task-completion ritual (`tasks/refinements/README.md` lines 33–43) and the ADR amendment-pass rule
(`docs/adr/README.md` lines 14–22) exist to prevent. `sl_session_list_replay_always` deliberately
deferred its refinement/ADR amendments here rather than touching cross-area records mid-feature; this
task pays that down.

## Inputs / context

Real file paths with line numbers, verified against the working tree.

### Living docs to edit

- **DESIGN.md** — the product framing.
  - "Finding and entering sessions" ([`DESIGN.md`](../../../DESIGN.md) lines 34–43) describes
    lobby/live/ended discovery and role-aware routing, and line 41 already states "an ended session
    routes to its replay instead of a live join." This is where the *live*-session replay entry
    points and the end/restart product capability fold in (a live session can also be replayed; an
    ended session can be reopened).
  - "Document index" ([`DESIGN.md`](../../../DESIGN.md) lines 45–52, the architecture-doc line at
    49) — the cross-reference to the engineering shape; update its one-line summary if the
    architecture section names grow.

- **docs/architecture.md** — the engineering shape.
  - "Session lifecycle markers" ([`docs/architecture.md`](../../../docs/architecture.md) lines
    43–50): documents `started_at`/`ended_at` and the three states. Add the `session-restarted`
    transition (ended → live; `ended_at` reset to `NULL`, `started_at` untouched).
  - "State model: event-sourced" (lines 67–75): the event-flow narrative — record `session-restarted`
    as a lifecycle event alongside `session-created` / `session-ended`.
  - "Replay" (lines 93–99): replay is "render the graph at a position in the event log." Add that
    replay is now an entry point from the live surfaces and the live session list, and that a
    session's liveness during replay is derived from the log (latest lifecycle event by sequence is
    not `session-ended`) so the "go live" return link can appear — mirroring the projector rule.
  - "Frontend surfaces" / "Discovery surface" (lines 101–126): the `/m` `/p` `/a` surfaces and the
    `/a/replay/:id` route plus the discovery dispatch table — document the per-surface replay
    affordance and the both-affordances live row.

- **docs/moderator-ui.md** — the moderator console.
  - "Responsibilities recap" ([`docs/moderator-ui.md`](../../../docs/moderator-ui.md) lines 7–22):
    add ending and restarting the session to the moderator's responsibilities.
  - "Core flows" (lines 37–162, F1–F10 end at the Snapshot flow line 156–162): add an end-session and
    a restart-session flow in the established F-flow shape (confirm-before-action; restart shown only
    for an ended session; surfaces the 409 race).
  - "Modes" (lines 187–199) and "Visual state representation" (lines 164–186): note the lifecycle
    controls if they affect the mode/affordance inventory; keep the doc's "early design / sketch"
    register (line 1–5).

### Immutable records to amend

- **ADR 0021** ([`docs/adr/0021-event-envelope-discriminated-union-with-zod.md`](../../../docs/adr/0021-event-envelope-discriminated-union-with-zod.md)):
  the event envelope + per-kind payload registry. Its Context (line 12) enumerates the lifecycle
  kinds (`session-created`, `session-ended`, `participant-joined`, `participant-left`); its
  **`## Amendments`** section (lines 46–50) already records a precedent — the 2026-05-16 entry that
  added `entity-removed` as a new kind via forward-only migration without touching the Decision.
  `session-restarted` is the same shape of change and takes the same kind of one-line amendment.

- **ADR 0045** ([`docs/adr/0045-audience-replay-surface-visibility-gating.md`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)):
  replay visibility is enforced at the audience route / data layer by session privacy, independent of
  the caller's role or *entry point*. It already has an **`## Amendments`** section (line 65). The
  widened entry-point set (three live surfaces + always-on list link) is a scope clarification, not a
  decision change — the data-layer gate is precisely what lets entry points multiply without widening
  access.

- **sd_see_replay_link refinement**
  ([`tasks/refinements/session_discovery/sd_see_replay_link.md`](../session_discovery/sd_see_replay_link.md)):
  **D6** at lines 261–266 records "Because join-live (lobby/live) and see-replay (ended) are non-null
  for disjoint lifecycle states (D2), a row shows **exactly one of them**." (Also stated at line 155.)
- **sd_join_live_link refinement**
  ([`tasks/refinements/session_discovery/sd_join_live_link.md`](../session_discovery/sd_join_live_link.md)):
  the disjoint / "exactly one primary action" assertion at lines 224–237.

### Conventions that bound the amendment pass

- **Refinement README** ([`tasks/refinements/README.md`](../README.md) lines 36–43): the Status block
  is appended on completion; "Don't edit the prior sections — Decisions and Acceptance criteria are
  the historical record." This is why the D6 amendment is an *addendum*, not an edit to the original
  Decision text (Decisions D4).
- **ADR README amendment-pass rule** ([`docs/adr/README.md`](../../../docs/adr/README.md) lines
  14–22): "update operational text in place AND append a one-line `## Amendments` entry … Decision/
  Context stay untouched. Historical Amendment text is itself immutable."
- **Doc-only-commit gate** (memory: doc-only commits skip the global build/test gate; the pre-commit
  hook is the safety net): this commit touches only `*.md` under docs/ and tasks/refinements/, so the
  build+test gate does not apply (Decisions D7).

## Constraints / requirements

1. **Documentation only.** No source, schema, migration, config, or `.tji` edits. The architectural
   facts are already settled and shipped; this task records them, it does not relitigate them.
2. **Fold into existing sections — no new top-level doc file.** End/restart and live↔replay extend
   sections that already exist in DESIGN.md, `architecture.md`, and `moderator-ui.md` (Decisions D6).
3. **ADR/refinement amendments are append-only and leave prior decisions intact.** ADR Decision/
   Context sections and refinement Decisions/Acceptance sections are immutable; amendments are
   `## Amendments` lines (ADRs) or a clearly-dated addendum block (refinements), each backlinking the
   task that changed the operative reality (Decisions D2–D4).
4. **Internal consistency with the shipped facts.** The documented behavior must match what the
   sibling refinements' Status blocks and the production code actually do:
   `session-restarted` carries an empty payload and clears `ended_at`; restart applies only to an
   ended session (409 otherwise); end/restart are moderator-only sharing the end endpoint's
   authority/visibility contract (403 non-host, 404 invisible); replay visibility is unchanged by the
   new entry points.
5. **No new user-facing strings, no i18n impact, no a11y surface.** Docs/ADRs/refinements are not
   localized artifacts; the catalog-parity suite is untouched.
6. **Keep `moderator-ui.md`'s register.** That doc is explicitly "early design / flow-level sketch"
   (lines 1–5); the new flows match its sketch altitude, not implementation detail.

## Acceptance criteria

Documentation has no automated assertion, so per **ADR 0022** (no throwaway verifications) acceptance
is a set of concrete, reviewable, backlinked anchors — each verified by reading the committed doc, not
by a throwaway script. No new Vitest/Cucumber/Playwright is created or deferred (see the e2e note
below). The commit is doc-only and skips the global build/test gate per the doc-only-commit
convention.

1. **DESIGN.md** — "Finding and entering sessions" describes that a *live* session can also be
   replayed (the live↔replay round trip), and that an ended session can be **restarted** back to
   live; the lobby-secrecy and one-replay-per-ended-row prose is reconciled with the relaxed live-row
   behavior. The document index summary still accurately names the architecture-doc contents.
2. **docs/architecture.md** — the `session-restarted` event appears in the lifecycle-markers and
   event-sourced-state-model sections with its transition rule (ended → live, `ended_at` → `NULL`,
   `started_at` untouched); the Replay section documents the new live-surface + session-list entry
   points and the log-derived liveness rule behind "go live"; the Discovery surface section notes the
   both-affordances live row.
3. **docs/moderator-ui.md** — the moderator's responsibilities and core-flows include end-session and
   restart-session flows (confirm-before-action; restart gated to an ended session; 409 race
   surfaced), at the doc's sketch altitude.
4. **ADR 0021 `## Amendments`** — a dated one-line entry records `session-restarted` joining the
   lifecycle event union (fifth kind), backlinking `sl_restart_endpoint` and migration `0019`, and
   states the envelope shape / `validateEvent` entry point / discriminated-union decision are
   unchanged. Decision and Context are untouched. (Mirrors the existing 2026-05-16 `entity-removed`
   amendment precedent at lines 50.)
5. **ADR 0045 `## Amendments`** — a dated one-line entry records that replay is now additionally
   reachable from the three live surfaces and from started rows in the session list, and reaffirms
   that the data-layer visibility gate means these entry points do **not** widen who may replay.
   Decision/Context untouched.
6. **sd_see_replay_link.md and sd_join_live_link.md** — each gains a clearly-dated `## Amendment
   (sl_docs, 2026-06-13)` addendum noting that the D6 "exactly one of join-live / see-replay"
   invariant was relaxed by `sl_session_list_replay_always` (a *started* row may now show both), with
   a backlink to that refinement and to this one. The original D6 / disjoint Decision text is left
   intact as the historical record (per `tasks/refinements/README.md` lines 36–37).
7. **No new e2e / behavior debt.** The end/restart and live↔replay behaviors are already pinned by
   `sl_e2e` (`tests/e2e/session-lifecycle-journey.spec.ts`) and the backend behavior suite
   (`tests/behavior/backend/restart-session.feature`). This is a doc-only task outside the UI-stream
   namespaces; it scopes **no** Playwright spec and registers **no** deferred follow-up task.

## Decisions

**D1 — sl_docs writes no new ADR; it is a documentation + amendment pass only.** Every architectural
choice in the session-lifecycle work was already settled and explicitly judged not to warrant a new
ADR: `sl_restart_endpoint` D5 ("no new ADR — reuses end-endpoint pattern + event-kind recipe") and
`sl_session_list_replay_always` D4 ("No new ADR; this is an authorized scope relaxation"). There is no
new dependency, seam, or trade-off introduced *by documenting* — only the duty to record what shipped.
*Alternative rejected:* authoring a new "session lifecycle" ADR to consolidate the end/restart +
live↔replay decisions. It would manufacture a decision record for choices already made elsewhere,
duplicating the sibling refinements and the existing ADRs (0021, 0043, 0045) it would necessarily
cite — ceremony with no new decision content. The amendment-pass mechanism (append to the ADRs the
change actually touches) is the convention's prescribed tool for exactly this.

**D2 — ADR 0021 gets an `## Amendments` line for `session-restarted`, not a Decision edit.** Adding a
fifth lifecycle kind is the registry's anticipated extension path, not a change to the discriminated-
union decision; the ADR's Context already notes downstream tasks fill in per-kind schemas. The
established precedent is the 2026-05-16 `entity-removed` amendment (ADR 0021 line 50), which added a
new kind via forward-only migration and an Amendment line while leaving the Decision untouched.
`session-restarted` follows it verbatim. *Alternative rejected:* editing the 13/14-kind enumeration in
the Context paragraph in place — the README forbids editing Context, and the Amendments section is the
sanctioned home for "the kind list grew."

**D3 — ADR 0045 gets a scope-clarification `## Amendments` line, not a new visibility decision.** The
ADR's whole point is that visibility lives at the data layer regardless of entry point; the four new
entry points *exercise* that decision rather than challenge it. Recording the widened entry-point set
(and reaffirming "no widening") keeps future readers from assuming replay is still discovery-only.
*Alternative rejected:* a new ADR re-deciding replay visibility now that it is reachable from live
surfaces — there is nothing to re-decide; the gate is unchanged and the live surfaces' own refinements
(D3 in each of the three `sl_replay_link_*`) already showed no entry point reaches a session its viewer
could not already see.

**D4 — The two `session_discovery` refinements are amended by a dated addendum, never by editing D6.**
`tasks/refinements/README.md` (lines 36–37) makes Decisions sections the immutable historical record;
D6 is the record of *why the task existed* under the then-current ended-only gate. The relaxation is a
later fact, so it belongs in an appended, clearly-dated `## Amendment (sl_docs, 2026-06-13)` block that
backlinks `sl_session_list_replay_always`. *Alternative rejected:* rewriting D6 to say "shows one or
both" — it would erase the historical reason the invariant was originally chosen and break the
refinement's role as a point-in-time record, the same reason ADR Decision text is immutable.

**D5 — End/restart + live↔replay fold into the *living* docs by direct edit.** DESIGN.md,
`docs/architecture.md`, and `docs/moderator-ui.md` are explicitly the canonical *evolving* design
record (unlike ADRs/refinements, which are point-in-time). Direct in-section edits are correct for
them. *Alternative rejected:* treating the living docs as append-only too — they would accumulate
contradictory "old behavior / new behavior" prose and stop being a coherent current-state description.

**D6 — Fold into existing doc sections; do not create a new dedicated lifecycle doc.** End/restart and
live↔replay are extensions of sections that already exist (lifecycle markers, replay, discovery,
moderator responsibilities/flows). A standalone `docs/session-lifecycle.md` would fragment the
narrative and force readers to cross-reference for a feature that is conceptually part of the existing
session model. *Alternative rejected:* a new top-level doc — premature structure for ~half a day of
additions that sit naturally in the current outline.

**D7 — Doc-only commit; no build/test gate, no e2e, no behavior spec.** The commit touches only `*.md`
under `docs/` and `tasks/refinements/`, so the global build+test gate does not apply (doc-only-commit
convention; the pre-commit hook is the safety net). The behaviors are already pinned by `sl_e2e` and
`restart-session.feature`, and this task is outside the UI-stream namespaces (`moderator_ui.*`,
`participant_ui.*`, `audience.*`, `replay_test.*`), so the UI-stream e2e policy does not require a
Playwright spec here. *Alternative rejected:* re-asserting the lifecycle behavior with a fresh spec —
duplicate coverage of an already-e2e-verified flow, which ADR 0022 discourages.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- `DESIGN.md` — "Finding and entering sessions" updated: live↔replay round trip, both-affordances live row reconciled with lobby-secrecy, end/restart capability, lifecycle-marker cross-ref.
- `docs/architecture.md` — lifecycle-markers extended with `session-restarted` restart transition; event-sourced state model records `session-restarted` + log-derived liveness; Replay section documents live-surface + started-row entry points and the "go live" rule; Discovery surface section notes the both-affordances live row.
- `docs/moderator-ui.md` — responsibilities recap updated; new F11 (end) and F12 (restart) flows added at sketch altitude; Modes note covers confirm-before-action, restart gated to ended state, and 409 race.
- `docs/adr/0021-event-envelope-discriminated-union-with-zod.md` — `## Amendments` line: `session-restarted` registered as fifth lifecycle kind (backlinks `sl_restart_endpoint` and migration 0019); Decision/Context untouched.
- `docs/adr/0045-audience-replay-surface-visibility-gating.md` — `## Amendments` line: widened entry-point set documented; reaffirms no visibility widening.
- `tasks/refinements/session_discovery/sd_see_replay_link.md` — dated `## Amendment (sl_docs, 2026-06-13)` addendum relaxing D6; original Decision text intact.
- `tasks/refinements/session_discovery/sd_join_live_link.md` — dated `## Amendment (sl_docs, 2026-06-13)` addendum relaxing D6; original Decision text intact.
