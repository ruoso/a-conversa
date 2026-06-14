# sp_agreement_satisfied — Agreement satisfied-by-construction for solo sessions

## TaskJuggler entry

`solo_prep.sp_agreement_satisfied` — defined in
[`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) (lines 38–43). Back-link
note on the task:

> Make a solo session's facets reach `agreed` from the sole host/moderator's
> action alone — there are no debater votes to wait on, so the commit gate is
> trivially satisfied and never blocks. Server + projection; the live-debate
> agreement rule is unchanged for non-solo sessions.

This is the **first behavioral leaf of the M13 Solo Prep milestone**
(`m_solo_prep`, [`tasks/99-milestones.tji`](../../99-milestones.tji)). It
`depends !sp_session_solo_flag` — the `solo` flag now exists on the row, in the
`session-created` event payload, and on the session response. Two siblings
chain off this task: `sp_operator_position_acts` (the lone moderator may
axiom-mark + hold substance) `depends !sp_agreement_satisfied`, and
`sp_mod_solo_ui` (the `/m` console renders the gate as visible-but-pre-satisfied)
depends on it transitively.

## Effort estimate

**1.5d** (from the `.tji`). The behavior is small and localized — a solo branch
at three already-identified seams (the two write-side unanimity arms and the
read-side rule-7 derivation) plus making the projection carry the `solo` flag
it already receives in the `session-created` payload. The bulk is the durable
test surface: a Cucumber feature pinning solo auto-commit end-to-end over the
protocol/replay seam (facet-keyed *and* structural arms), the negative pin that
a non-solo zero-debater session still rejects, and Vitest unit coverage on both
the handler and the derivation.

## Inherited dependencies

**Settled:**

- **[`sp_session_solo_flag`](sp_session_solo_flag.md)** (its `!` dependency) —
  landed the `solo` flag end-to-end: `solo BOOLEAN NOT NULL DEFAULT false` on
  `sessions` (migration `0020`), `solo: z.boolean()` required in
  `sessionCreatedPayloadSchema`
  ([`packages/shared-types/src/events.ts:223-241`](../../../packages/shared-types/src/events.ts)),
  and `solo` on `SessionResponse` / `MySessionResponse`. **The flag is produced,
  persisted, replayed, and readable — but not yet *consumed* by any behavior.**
  This task is its first consumer.
- **[ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)**
  (via `!sp_adr`) — fixes the semantics this task implements. Decision §1
  ("Agreement is satisfied-by-construction, not bypassed"): for a party of one
  the unanimity predicate is vacuously true the moment the sole participant
  acts; net behavior is **auto-commit**, presented as **visible-but-pre-satisfied**;
  the invariant is *evaluated and passing*, not removed. The ADR names the exact
  implementing seam: "the empty-set arm at `commit.ts:225-237` (and its
  structural twin at `commit.ts:299`): for a solo session that arm returns
  'satisfied' instead of `unanimous-agree-required`. The non-solo arm is
  untouched — a degenerate live session with no debaters yet still rejects."
- **[ADR 0030](../../../docs/adr/0030-per-facet-vote-keying-and-sequential-capture.md)**
  — per-facet vote keying / sequential capture; the commit path this task
  branches inside is reused **unchanged** (ADR 0049 Consequences:
  "ADRs 0021/0027/0030 stand unamended").
- **The moderator-excluded-from-unanimity convention** — three call sites
  already filter the moderator out of the unanimity walk and stay in sync by
  construction: the write-side handler
  ([`commit.ts:224`](../../../apps/server/src/methodology/handlers/commit.ts)),
  the read-side derivation
  ([`facet-status.ts:170-175`](../../../apps/server/src/projection/facet-status.ts)),
  and the client mirror
  ([`packages/shell/src/facet-status/facet-status.ts:288-294`](../../../packages/shell/src/facet-status/facet-status.ts)).
  Solo's empty **non-moderator** participant set is exactly what those filters
  already produce for a one-person session.

**Pending:** none. `sp_session_solo_flag` is `complete 100`; the consumers
(`sp_operator_position_acts`, `sp_mod_solo_ui`) are downstream and out of scope
here (see Constraints).

## What this task is

Make a **solo** session's commit gate **satisfied-by-construction** so the lone
host/moderator's action alone drives a facet to `agreed` and lets the commit
land — there is no debater whose vote the gate could wait on. Concretely, at
the two layers that evaluate agreement:

1. **Write-side (the commit gate).** Today both unanimity arms in
   [`commit.ts`](../../../apps/server/src/methodology/handlers/commit.ts) — the
   facet-keyed `checkUnanimousAgreeFacet` (lines 225-237) and the structural
   `checkUnanimousAgreeStructural` (lines 299-307) — *reject* with
   `unanimous-agree-required` when the current non-moderator participant set is
   **empty** ("commit into a vacuum"). For a **solo** session that empty set is
   **vacuously satisfied**: each arm returns `null` (pass) instead of the
   rejection, so the moderator's commit lands.

2. **Read-side (the facet-status derivation).** Today
   [`deriveFacetStatusFromState`](../../../apps/server/src/projection/facet-status.ts)
   rule 7 (lines 234-241) requires `currentParticipantCount > 0` to return
   `'agreed'` — an empty-non-moderator-set facet stays `'proposed'`. For a
   **solo** session a facet with a candidate value derives `'agreed'` from the
   sole participant's proposal alone, so the broadcast/replay status reads
   "already agreed" and the `/m` commit affordance is enabled.

To do either, the **projection must carry the `solo` flag** it already receives
in the `session-created` payload — both the handler and the derivation are pure
over `projection`, so the flag is read from `projection.solo`, captured once in
the `handleSessionCreated` arm of the projector. This mirrors exactly how
`sessionState` and `currentMode` are captured from their events.

The **non-solo path is byte-for-byte unchanged**: a live session with no
debaters joined yet still rejects the commit and still derives `'proposed'` —
the vacuum-rejection stays a real safety signal (ADR 0049, Decision §1).

This task does **not** add the operator-position acts (axiom-mark / substance
for the lone moderator — `sp_operator_position_acts`) nor the `/m` console's
visible-but-pre-satisfied rendering (`sp_mod_solo_ui`). It makes the **engine
and projection** treat a party of one as agreement-satisfied; the UI treatment
and the position acts are separate leaves that build on it.

## Why it needs to be done

A solo session is mechanically a normal session with one participant who is the
host/moderator and is therefore filtered out of the unanimity walk. With the
gate as written, **every commit in a solo session is rejected** with
`unanimous-agree-required` and **every facet stays `proposed` forever** — the
mode is unusable until this gate is taught the party-of-one corollary. This is
the load-bearing behavioral change of the milestone: `sp_operator_position_acts`
lets the lone moderator *create* the positions (axioms, substance) and
`sp_mod_solo_ui` *renders* the pre-satisfied gate, but neither does anything if
the commit still can't land. ADR 0049 records the semantics; this task is where
the engine and projector start obeying them.

## Inputs / context

**The two write-side seams to branch (both in
[`apps/server/src/methodology/handlers/commit.ts`](../../../apps/server/src/methodology/handlers/commit.ts)):**

- `checkUnanimousAgreeFacet` empty-set arm:
  [`commit.ts:224-237`](../../../apps/server/src/methodology/handlers/commit.ts)
  — `const current = projection.currentParticipants().filter((p) => p.role !== 'moderator');`
  then `if (current.length === 0) return { ok: false, reason: 'unanimous-agree-required', … }`.
- `checkUnanimousAgreeStructural` empty-set arm:
  [`commit.ts:299-307`](../../../apps/server/src/methodology/handlers/commit.ts)
  — the identical empty-set rejection for the structural sub-kinds
  (`decompose`, `axiom-mark`, `meta-move`, etc.).
- Header comment documenting the moderator-exclusion rationale and the
  write-side/read-side "two layers compute the same predicate" contract:
  `commit.ts:60-87`.

**The read-side seam to branch:**

- `deriveFacetStatusFromState` rule 7:
  [`facet-status.ts:234-241`](../../../apps/server/src/projection/facet-status.ts)
  — `const currentParticipantCount = currentIds.size;` … `if (currentParticipantCount > 0 && agreeCount === currentParticipantCount) return 'agreed';`.
  `currentIds` is the non-moderator set built at
  [`facet-status.ts:170-175`](../../../apps/server/src/projection/facet-status.ts).
  Rule 2 (`candidateValue === null` → `'awaiting-proposal'`, line 147) still
  guards: a solo facet with no proposed candidate is not "agreed," it is
  awaiting a proposal.

**The projection seam to carry the flag:**

- Session-level state fields + getters/setters to mirror:
  [`projection.ts:198-235`](../../../apps/server/src/projection/projection.ts)
  (`#sessionState` / `get sessionState` / `setSessionState`, and `#currentMode`
  / `get currentMode` / `setCurrentMode`). Add a `#solo` field, `get solo`, and
  `setSolo` in the same style (default `false`).
- The projector arm that must capture it:
  [`replay.ts:117-125`](../../../apps/server/src/projection/replay.ts)
  (`handleSessionCreated`) — currently takes no payload and only re-affirms
  `'open'`. It must read `payload.solo` and call `projection.setSolo(...)`; the
  dispatcher call at
  [`replay.ts:1447-1449`](../../../apps/server/src/projection/replay.ts) passes
  `event.payload` through (the payload type is `SessionCreatedPayload`, which now
  carries `solo`).
- `currentParticipants()` shape (role source for the moderator filter):
  [`projection.ts:448-459`](../../../apps/server/src/projection/projection.ts).

**Read-side commit application (no agreement re-evaluation — confirm
unchanged):**

- `handleCommit` in
  [`apps/server/src/projection/replay.ts`](../../../apps/server/src/projection/replay.ts)
  applies the commit marker and pins the facet value; it does **not** re-walk
  unanimity (it trusts the write-side gate). No solo branch is needed there —
  once the write-side gate passes and the facet derives `'agreed'`, the existing
  apply path lands the commit normally.

**Test harness:**

- Facet-keyed commit Cucumber steps to model on:
  [`tests/behavior/steps/commit-facet-keyed.steps.ts:59-150`](../../../tests/behavior/steps/commit-facet-keyed.steps.ts)
  — inserts `session-created` (currently `solo: false`), seats host + debater-A
  + debater-B via `participant-joined`, creates a node, then propose → vote →
  commit. The solo scenario drops the two debaters and the votes.
- pglite world + lexicographic migration runner:
  [`tests/behavior/support/world.ts`](../../../tests/behavior/support/world.ts)
  and
  [`tests/behavior/support/migrate.ts:50-76`](../../../tests/behavior/support/migrate.ts)
  (applies every `apps/server/migrations/*.sql` including `0020_sessions_solo`).
- Existing commit/agreement features under `tests/behavior/backend/` to sit the
  new scenarios alongside (e.g. the facet-keyed commit feature the steps above
  back).
- Vitest unit homes: commit-handler tests under
  `apps/server/src/methodology/handlers/` and facet-status tests under
  `apps/server/src/projection/` (the existing suites for
  `commitHandler` and `deriveFacetStatusFromState`).

## Constraints / requirements

- **Flag-gated, never role-inferred.** Every solo branch keys off
  `projection.solo`, **never** off "the non-moderator set happens to be empty"
  (ADR 0049 Consequences: "A flag, not a role, drives behavior"). A non-solo
  session with zero debaters must keep rejecting — that is the degenerate live
  case and the vacuum-rejection is its correct safety signal.
- **Evaluate, don't bypass.** Do not fork the commit flow or add a third commit
  disposition. The solo branch makes the *same* unanimity predicate *pass* for
  a party of one; the single commit path, the event log, and the wire shape are
  unchanged (ADR 0049 Decision §1, "This is deliberately not 'remove the gate
  for solo.'"). No new event kind, no new facet status.
- **Both write-side arms.** Branch *both* `checkUnanimousAgreeFacet` and
  `checkUnanimousAgreeStructural` — a solo prep flow commits facet-keyed changes
  (classify, substance, wording) *and* structural ones (decompose, and — once
  `sp_operator_position_acts` lands — axiom-mark). Leaving the structural arm
  unbranched would block exactly the acts solo prep exists for.
- **Read-side and write-side stay in sync by construction.** The rule-7
  derivation and the handler must agree on the solo predicate (the header
  comment at `commit.ts:78-87` makes this a standing invariant). Apply the same
  `projection.solo`-gated empty-set rule in both so the broadcast status, the
  replay status, and the write-side gate never diverge for a solo session.
- **Projection carries `solo`; read it there, do not thread it through the
  action.** The read-side derivation has no action/request context — it is pure
  over `projection`. Capturing `solo` once on `session-created` (the first event
  of every log) makes it available identically on the live wire and under
  replay. Do not add a `solo` field to `CommitAction` or the action types.
- **Candidate-value guard intact.** Rule 2 still wins: a solo facet with no
  proposed candidate derives `'awaiting-proposal'`, not `'agreed'`. Solo
  satisfies *agreement*, it does not invent a candidate.
- **No UI, no position acts, no client mirror in this task.** Do not edit the
  `/m` console, `propose.ts`, or the client facet-status mirror
  (`packages/shell/src/facet-status/facet-status.ts`). The console's
  visible-but-pre-satisfied rendering and the mirror's matching solo branch are
  owned by `sp_mod_solo_ui` (which depends on this task and already reads the
  session's `solo` flag client-side via the session response); the position acts
  are `sp_operator_position_acts`. This task ends at "engine + projection treat a
  party of one as agreement-satisfied."
- **Backend build/test gate applies** (per the global rule — this task touches
  server source + a projector path, so it is **not** a doc-only commit): run the
  backend build and the relevant Vitest + Cucumber suites before the closer
  commits.
- **No migration, no schema change.** The flag and its payload field already
  exist (`sp_session_solo_flag`); this task only reads them. ADRs
  0021/0027/0030 stand unamended.

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md) (no
throwaway verifications), every check below is a **durable, committed** test or
artifact — no transient one-off scripts.

- **Projection carries `solo`.** `Projection` gains a `#solo` field (default
  `false`), `get solo`, and `setSolo`, mirroring `sessionState`/`currentMode`
  ([`projection.ts:198-235`](../../../apps/server/src/projection/projection.ts)).
  `handleSessionCreated`
  ([`replay.ts:117-125`](../../../apps/server/src/projection/replay.ts)) reads
  `payload.solo` and calls `projection.setSolo(payload.solo)`; the dispatcher
  passes `event.payload`. A projection rebuilt from a log whose `session-created`
  carried `solo: true` reports `projection.solo === true`.
- **Write-side facet-keyed arm.** In `checkUnanimousAgreeFacet`
  ([`commit.ts:224-237`](../../../apps/server/src/methodology/handlers/commit.ts)),
  when the non-moderator set is empty **and** `projection.solo`, the arm returns
  `null` (satisfied) and the commit lands. When the set is empty and **not**
  solo, it still returns `unanimous-agree-required`.
- **Write-side structural arm.** Same branch in `checkUnanimousAgreeStructural`
  ([`commit.ts:299-307`](../../../apps/server/src/methodology/handlers/commit.ts)):
  solo empty-set → satisfied; non-solo empty-set → `unanimous-agree-required`.
- **Read-side derivation.** `deriveFacetStatusFromState` rule 7
  ([`facet-status.ts:234-241`](../../../apps/server/src/projection/facet-status.ts))
  returns `'agreed'` when `projection.solo` and the non-moderator set is empty
  **and** a candidate value is present (rule 2 still returns
  `'awaiting-proposal'` when none is). A non-solo empty-set facet still derives
  `'proposed'`.
- **Cucumber (protocol/replay seam — the right pin per the backend rule).** New
  scenarios in a feature under `tests/behavior/backend/`, modeled on the
  facet-keyed commit steps
  ([`commit-facet-keyed.steps.ts:59-150`](../../../tests/behavior/steps/commit-facet-keyed.steps.ts)),
  over the pglite-backed real Postgres:
  - **Solo facet-keyed auto-commit.** A `solo: true` session with only the
    host/moderator joined (no debaters): propose a `classify-node` candidate →
    the facet's derived/broadcast status is `'agreed'` with no debater vote →
    the moderator's commit returns success and the facet status becomes
    `'committed'`.
  - **Solo structural auto-commit.** Same session shape: a structural proposal
    (`decompose`) commits from the moderator alone → success, no
    `unanimous-agree-required`.
  - **Non-solo zero-debater rejection (the safety pin).** A `solo: false`
    session with only the moderator joined: the same commit is **rejected** with
    `unanimous-agree-required` — proving the bend is flag-gated, not
    empty-set-inferred.
  - **Live unanimity unchanged (regression guard).** The existing
    multi-debater facet-keyed commit flow still requires every debater's agree
    vote before the commit lands (the pre-existing scenario continues to pass
    untouched).
- **Vitest.** Unit coverage on (a) `commitHandler` — solo empty-set passes on
  both the facet-keyed and proposal-keyed (structural) arms, and the non-solo
  empty-set still returns `unanimous-agree-required`; and (b)
  `deriveFacetStatusFromState` — solo empty-set with a candidate → `'agreed'`,
  solo empty-set with no candidate → `'awaiting-proposal'`, non-solo empty-set →
  `'proposed'`. A projector test asserts `handleSessionCreated` captures
  `solo` onto the projection.
- **Playwright e2e is *not* in scope here, and nothing new is deferred from
  it.** The solo agreement behavior is **not reachable from any UI flow**: no
  form yet creates a solo session (`sp_create_toggle`) and the `/m` console does
  not yet render solo facets as pre-satisfied (`sp_mod_solo_ui`). Per the
  deferred-e2e exception, the Cucumber + Vitest coverage above stands in for now,
  and the **existing** WBS leaves carry the user-visible Playwright coverage when
  the surface becomes reachable: `sp_mod_solo_ui` (the console shows the gate
  trivially green and the commit lands) and `sp_e2e` (the end-to-end solo flow:
  create-via-toggle → build/classify → auto-commit → share → cite). **No new WBS
  leaf is created** — those targets already exist in the M13 group, so there is
  no deferred-e2e debt to register.

## Decisions

- **Empty non-moderator set is vacuously satisfied for solo (vs. counting the
  lone holder).** ADR 0049 explicitly left the *exact walk* to this task
  ("the choice between 'empty set is vacuously satisfied' and 'the lone holder
  is counted and agrees by acting' is left to the implementing task"). Chosen:
  **empty-set-vacuously-satisfied**, gated on `projection.solo`.
  *Alternative rejected — count the lone host/moderator into the walk for solo:*
  the moderator is currently filtered out of the unanimity set at every call
  site (`commit.ts:224`, `facet-status.ts:170-175`); "counting the lone holder"
  would mean *un-excluding* the moderator only in solo — a role-conditional
  exception to a rule that three files keep in sync, and it would also demand the
  moderator cast a vote on their own change before committing (re-introducing the
  very blocking the format removed via the commit-is-the-moderator's-agreement
  rule). Vacuous-satisfaction is the minimal change at exactly the seam ADR 0049
  names, touches the predicate at the one empty-set branch each layer already
  has, and is mechanically equivalent in outcome (auto-commit).
- **Read `solo` from the projection (vs. threading it through the action).** The
  read-side derivation (`deriveFacetStatusFromState`) runs for broadcast and
  replay and has **no action context** — only `projection`. Capturing `solo`
  once on `session-created` and reading `projection.solo` makes the write-side
  gate and the read-side derivation compute the identical predicate by
  construction, on the live wire and under replay alike.
  *Alternative rejected — add `solo` to `CommitAction`/the action types:* it
  would solve only the write side, leave the read-side derivation unable to see
  solo, and reintroduce the write/read divergence the `commit.ts:78-87` contract
  exists to prevent.
- **Capture `solo` on the projection mirroring `sessionState`/`currentMode`
  (vs. a fresh accessor pattern).** A private field + getter + setter set on
  `session-created` is the established projection idiom for session-level
  metadata; reusing it keeps the projection's surface uniform and the projector
  arm a one-line `setSolo`.
- **Branch both unanimity arms, not just the facet-keyed one.** Solo prep
  commits structural changes (decompose now; axiom-mark once
  `sp_operator_position_acts` lands) as well as facet-keyed ones. ADR 0049 names
  *both* arms (`commit.ts:225-237` *and* `:299`) as the implementing seam.
- **No client-mirror change here; `sp_mod_solo_ui` owns it.** The client
  facet-status mirror (`packages/shell/src/facet-status/facet-status.ts:288-294`)
  is the moderator UI's optimistic pre-broadcast computation; broadcast-wins
  merge means the server-derived `'agreed'`/`'committed'` is authoritative for
  display regardless. The mirror's matching solo branch belongs to
  `sp_mod_solo_ui`, which renders the solo console, already depends on this task,
  and reads the session's `solo` flag client-side via the session response. No
  new WBS leaf — an existing dependent owns it.
- **Cucumber is the acceptance pin (not Vitest-only).** Per the backend rule,
  this change is observable at the protocol/replay seam (the commit lands on the
  wire and the facet status appears in the broadcast/replay), so a Cucumber
  scenario over pglite-backed real Postgres is the correct durable check; Vitest
  covers the handler and derivation internals alongside it.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- `apps/server/src/projection/projection.ts` — added `#solo` private field (default `false`), `get solo` getter, and `setSolo` setter, mirroring the `#sessionState`/`#currentMode` pattern.
- `apps/server/src/projection/replay.ts` — `handleSessionCreated` now reads `payload.solo` and calls `projection.setSolo(payload.solo)`; dispatcher passes `event.payload`; imports `SessionCreatedPayload`.
- `apps/server/src/methodology/handlers/commit.ts` — both unanimity arms (`checkUnanimousAgreeFacet` and `checkUnanimousAgreeStructural`) return `null` (satisfied) on empty non-moderator set when `projection.solo`; non-solo empty-set still rejects with `unanimous-agree-required`.
- `apps/server/src/projection/facet-status.ts` — rule 7 (`deriveFacetStatusFromState`) now derives `'agreed'` for solo empty-set when a candidate is present; rule 2 (no candidate → `'awaiting-proposal'`) and non-solo behavior unchanged.
- `apps/server/src/methodology/handlers/commit.test.ts` — Vitest unit tests: solo facet-keyed accept, non-solo facet-keyed reject, solo structural (decompose) accept, non-solo structural reject.
- `apps/server/src/projection/facet-status.test.ts` — Vitest unit tests: solo+candidate→`'agreed'`, solo+no-candidate→`'awaiting-proposal'`, non-solo+candidate→`'proposed'`.
- `apps/server/src/projection/replay.test.ts` — Vitest unit tests: `handleSessionCreated` captures `solo: false` and `solo: true` onto projection.
- `tests/behavior/methodology/commit-solo-agreement.feature` — Cucumber feature: solo facet-keyed auto-commit, solo structural auto-commit, non-solo zero-debater rejection (safety pin).
- `tests/behavior/steps/methodology-commit-solo.steps.ts` — Cucumber step definitions backing the above feature.
- No migration, no new event kinds, no new facet statuses; ADRs 0021/0027/0030 stand unamended. Playwright e2e deferred to existing `sp_mod_solo_ui`/`sp_e2e` leaves (surface not yet reachable).
