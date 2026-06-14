# sp_operator_position_acts — Operator holds the position: axiom-mark + substance in solo

## TaskJuggler entry

- **Task:** `solo_prep.sp_operator_position_acts` in [`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) lines 46–51.
- **One-line scope (from the `.tji` note):** "In a solo session let the lone
  host/moderator perform the acts normally reserved to a debater —
  axiom-marking and substance stances — since they are the sole
  position-holder. Engine + handlers; gated on the solo flag so the
  neutral-moderator rule still holds for real debates."

## Effort estimate

1.5d (from the `.tji` block).

## Inherited dependencies

- **`!sp_session_solo_flag`** — *settled.* The `solo` boolean exists end-to-end:
  `sessions.solo` column (migration `0020`), `sessionCreatedPayloadSchema.solo`
  ([`packages/shared-types/src/events.ts`](../../../packages/shared-types/src/events.ts)),
  threaded onto the projection as `projection.solo` (getter/setter in
  [`apps/server/src/projection/projection.ts`](../../../apps/server/src/projection/projection.ts)).
  Immutable after creation; this task reads it, never writes it. See
  [`sp_session_solo_flag.md`](sp_session_solo_flag.md).
- **`!sp_agreement_satisfied`** — *settled.* A solo session's facets already
  reach `agreed`/`committed` from the lone moderator's action alone. Both the
  facet-keyed commit gate
  ([`commit.ts:224–245`](../../../apps/server/src/methodology/handlers/commit.ts))
  and the structural commit gate
  ([`commit.ts:307–323`](../../../apps/server/src/methodology/handlers/commit.ts))
  branch on `projection.solo` to vacuously satisfy the empty non-moderator set,
  and the read-side `facet-status.ts` "rule 7" solo corollary
  ([`facet-status.ts:234–256`](../../../apps/server/src/projection/facet-status.ts))
  mirrors it. This covers **both** the substance facet (facet-keyed) and the
  axiom-mark structural op. See [`sp_agreement_satisfied.md`](sp_agreement_satisfied.md).
- **ADR 0049** (`sp_adr`) — *settled.* Records the two semantic decisions: (1)
  agreement satisfied-by-construction for a party of one, and (2) the operator
  holds the position — solo collapses the operator/debater capability split so
  the lone host/moderator may axiom-mark and hold substance stances, gated on
  the `solo` flag so the neutral-moderator rule still holds for real debates.
  This task implements decision (2). See
  [`docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md`](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).

## What this task is

A solo session has a lone user seated as `moderator` and no debaters. Per
ADR 0049 the operator holds the position: they perform both the operator acts
(capture, classify, decompose, draw edges) **and** the two acts the methodology
treats as a debater's — declaring a personal **axiom-mark** ("nothing could
change my mind") and holding a **substance** stance on a node/edge. This task
makes that capability explicit and tested at the engine seam, gated on
`projection.solo` so the neutral-moderator invariant is preserved for real
debates.

The investigation that produced this refinement found a surprise worth stating
plainly: **the engine never had a hard debater-only gate on these acts.** The
"acts normally reserved to a debater" framing in the `.tji` note describes a
*methodology convention*, not a code gate. Today:

- A moderator can already *propose* an axiom-mark (the propose dispatcher gates
  only on `requireParticipant`, [`propose.ts:1696`](../../../apps/server/src/methodology/handlers/propose.ts);
  `validateAxiomMarkProposal` has no role rule — its only personal-scope rule is
  `participant === requester`, [`propose.ts:546–554`](../../../apps/server/src/methodology/handlers/propose.ts)).
- A moderator can already *propose* substance candidates — and legitimately
  does so in real debates as part of driving the board (existing scenario
  [`tests/behavior/methodology/propose-set-edge-substance.feature:21`](../../../tests/behavior/methodology/propose-set-edge-substance.feature):
  "the moderator proposes a set-edge-substance").
- Substance values are carried in the proposal payload
  (`setNodeSubstanceProposalSchema.value: 'agreed' | 'disputed'`,
  [`packages/shared-types/src/events/proposals.ts`](../../../packages/shared-types/src/events/proposals.ts))
  and written straight to the facet on commit
  ([`replay.ts` set-node/edge-substance arms](../../../apps/server/src/projection/replay.ts)) —
  no per-participant reconciliation, so the operator's stance lands directly.
- Axiom-mark attribution on commit writes `node.axiomMarks.set(proposal.participant, …)`
  unconditionally ([`replay.ts` axiom-mark arm](../../../apps/server/src/projection/replay.ts)) —
  no role filter, so a moderator's mark on themselves records correctly.
- `sp_agreement_satisfied` already made the solo commit + facet-status pass for
  both ops.

So, **mechanically, a lone moderator's axiom-mark and substance acts already
commit end-to-end in a solo session.** What is missing is (a) an *enforced and
tested* version of the neutral-moderator invariant for the one act that is a
genuine personal-position declaration — axiom-mark — and (b) regression
coverage that pins the solo position-acts behavior, which today is emergent
across four seams and could silently regress.

Concretely this task:

1. Adds a `solo`-gated authorization to `validateAxiomMarkProposal`: a requester
   whose role is `moderator` may propose an axiom-mark **only when**
   `projection.solo` is true; otherwise reject. This makes "the neutral
   moderator holds no positions" an enforced invariant (today a moderator can
   propose a self-axiom-mark in a real debate that simply dangles awaiting
   debater ratification) while explicitly permitting it for the solo operator.
2. Does **not** gate substance — moderators legitimately put up substance
   candidates in real debates; the solo difference (those candidates
   auto-agree) is already delivered by `sp_agreement_satisfied`.
3. Pins both acts with Cucumber (engine/replay seam) + Vitest, including a guard
   scenario for the unchanged non-solo behavior.

## Why it needs to be done

Without an explicit, tested gate the neutral-moderator invariant for axiom-mark
is merely emergent — nothing in the engine refuses a moderator declaring
personal bedrock in a real debate, and no test asserts that a moderator *may* do
so in a solo session. The downstream `sp_mod_solo_ui` task (depends on this one)
exposes these acts on the `/m` console for solo sessions; it needs a settled
server contract for "the operator may axiom-mark / hold substance iff solo." The
`sp_e2e` task then exercises the full flow through the compose stack. This task
is the engine half of that contract.

## Inputs / context

Real seams (all paths relative to repo root):

- **Axiom-mark propose validator** —
  [`apps/server/src/methodology/handlers/propose.ts:516–566`](../../../apps/server/src/methodology/handlers/propose.ts).
  Rules 1–4 (node-exists, node-visible, participant-equals-requester at 546–554,
  no-duplicate). The new solo-gated role rule lands here.
- **Propose dispatcher** —
  [`propose.ts:1684–1764`](../../../apps/server/src/methodology/handlers/propose.ts).
  Universal `requireParticipant` gate at 1696–1697; axiom-mark dispatch case at
  1719–1723. `set-node-substance` falls through to the universal-pass
  placeholder (1759–1761) — left untouched.
- **Role predicate** —
  [`apps/server/src/methodology/primitives.ts:41–44`](../../../apps/server/src/methodology/primitives.ts)
  (`requesterIsModerator`) and `requireParticipant` at 102–117. The validator
  needs the requester's role; `requesterIsModerator(projection, action.requester)`
  is the existing predicate to reuse.
- **Solo flag** — `projection.solo` getter on
  [`apps/server/src/projection/projection.ts`](../../../apps/server/src/projection/projection.ts).
- **Commit gates (already solo-aware)** —
  [`commit.ts:224–245`](../../../apps/server/src/methodology/handlers/commit.ts)
  (facet-keyed / substance) and `commit.ts:307–329` (structural / axiom-mark,
  including the marked-participant exclusion at 326–329). No change here.
- **Facet-status read side (already solo-aware)** —
  [`facet-status.ts:234–256`](../../../apps/server/src/projection/facet-status.ts)
  rule 7 solo corollary; fires for every facet incl. substance. No change here.
- **Replay attribution** — axiom-mark + set-node/edge-substance arms in
  [`apps/server/src/projection/replay.ts`](../../../apps/server/src/projection/replay.ts);
  both write the proposal payload's participant/value unconditionally. No change.
- **`RejectionReason` union** —
  [`apps/server/src/methodology/types.ts:215–280`](../../../apps/server/src/methodology/types.ts);
  existing role-gated reasons `'not-a-moderator'` (221) and `'moderator-only'`,
  the personal-scope reason `'axiom-mark-not-self'` (258). The new gate needs its
  own reason (see Decisions D2). WS-layer auto-widens to new engine reasons per
  [`packages/shared-types/src/ws-envelope.ts:1427`](../../../packages/shared-types/src/ws-envelope.ts).
- **WS propose handler** —
  [`apps/server/src/ws/handlers/propose.ts`](../../../apps/server/src/ws/handlers/propose.ts)
  forwards to `validateAction` with no role gate; the engine is the
  authorization boundary. No change.
- **Existing tests** —
  [`apps/server/src/methodology/handlers/proposeAxiomMark.test.ts`](../../../apps/server/src/methodology/handlers/proposeAxiomMark.test.ts)
  (all use debaters), [`tests/behavior/methodology/propose-axiom-mark.feature`](../../../tests/behavior/methodology/propose-axiom-mark.feature),
  [`tests/behavior/methodology/commit-solo-agreement.feature`](../../../tests/behavior/methodology/commit-solo-agreement.feature)
  (solo classification + decompose, not axiom-mark/substance).

Design context: [`docs/solo-prep.md`](../../../docs/solo-prep.md) ("A single
participant, seated as host/moderator", on the operator performing both
operator acts and the debater-reserved axiom-marking + substance stances);
[`docs/methodology.md`](../../../docs/methodology.md) (the neutral-moderator rule
and "Agreement on an axiom mark is roughly: 'we all agree this participant holds
this node as bedrock'").

## Constraints / requirements

1. **Solo-gate axiom-mark, not substance.** A `moderator`-role requester may
   propose an axiom-mark only when `projection.solo`. Substance proposals
   (`set-node-substance`, `set-edge-substance`) keep their current behavior for
   all roles — no new role gate.
2. **Non-solo behavior is unchanged for debaters and for moderator substance.**
   The only non-solo behavior change is that a moderator's axiom-mark proposal,
   which today is permitted-but-dangling, becomes an explicit rejection. No
   existing test exercises a non-solo moderator axiom-mark (all use debaters), so
   nothing regresses; the change tightens a previously-loose validator.
3. **Gate on the flag, never on inferred role-shape.** The branch reads
   `projection.solo` (the flag), exactly as the predecessor commit/facet-status
   branches do — never "is the participant set a singleton."
4. **Debaters are never affected.** The new rule fires only for
   `requesterIsModerator(...) === true`. A debater's axiom-mark in any session is
   unchanged.
5. **No projection/replay change.** Attribution already lands correctly; this
   task touches only the propose-side validator + the rejection vocabulary.
6. **Reuse existing seams.** Use `requesterIsModerator` and `projection.solo`;
   do not introduce a `requireDebater` helper (there is no debater predicate
   today and this is the only call site that would want one).

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md), all
verification is committed regression coverage — no throwaway scripts.

- **Vitest — `proposeAxiomMark.test.ts` (extend):**
  - moderator requester + `solo: false` + `participant === requester` →
    rejected with the new reason (D2).
  - moderator requester + `solo: true` + `participant === requester` → accepted
    (passes the validator).
  - debater requester → accepted regardless of `solo` (existing behavior pinned;
    the new rule must not fire for non-moderators).
- **Cucumber — new feature `tests/behavior/methodology/solo-operator-position-acts.feature`**
  (engine/replay seam — this crosses the protocol + replay boundary, so Cucumber
  is the right pin per the backend test policy):
  - *Solo operator axiom-marks self:* given a solo session with a lone
    moderator and a visible node, the moderator proposes + commits an axiom-mark
    with `participant = self`; the committed projection records
    `node.axiomMarks` keyed by the moderator's id.
  - *Solo operator holds substance:* given a solo session with a node whose
    classification is agreed, the moderator proposes + commits a
    `set-node-substance`; the node's substance facet derives `agreed`/`committed`
    with the proposed `value`.
  - *Guard — non-solo moderator may not axiom-mark:* given a non-solo session
    with a moderator + debaters and a visible node, the moderator's axiom-mark
    proposal is rejected with the new reason; a debater's axiom-mark on the same
    node is accepted.
- **No new Playwright here.** The user-visible solo flow is exercised by
  `sp_e2e` (depends transitively on this task); the `/m` console surfacing of
  these acts is `sp_mod_solo_ui`. This is a backend/engine task with no reachable
  UI surface of its own, so Cucumber + Vitest is the complete pin.
- Build + lint + full test suite green before commit (per the global build/test
  gate).

## Decisions

- **D1 — Gate axiom-mark on `solo`; leave substance ungated. _(Chosen.)_**
  Axiom-mark with `participant === self` is a personal bedrock declaration — a
  position. A neutral moderator declaring bedrock is a category error in a real
  debate, so the moderator arm is gated to `solo`. Substance is different:
  moderators legitimately propose substance *candidates* in real debates as part
  of driving the board (pinned today by
  `propose-set-edge-substance.feature:21`), and what makes a substance value a
  *debater's* position is the agreement walk, not the proposal — `sp_agreement_satisfied`
  already handles the solo auto-agreement. Gating substance would break the
  existing real-debate flow, the opposite of ADR 0049's "neutral-moderator rule
  still holds for real debates."
  - *Rejected — gate substance too.* Breaks `propose-set-edge-substance.feature`
    and the board-driving model; substance-as-position is enforced at the
    agreement layer, not the propose layer.
  - *Rejected — no gate at all, tests only.* Leaves the neutral-moderator
    invariant for axiom-mark merely emergent: a moderator can propose a
    self-axiom-mark in a real debate that dangles awaiting debater ratification.
    ADR 0049 calls for solo-gating; making it explicit + tested is the concrete
    deliverable and closes the latent loophole.

- **D2 — Add a new `RejectionReason`: `'moderator-cannot-hold-position'`.
  _(Chosen.)_** The existing role-gated reasons say the opposite
  (`'not-a-moderator'` / `'moderator-only'` mean "this requires the moderator");
  `'axiom-mark-not-self'` is about the participant↔requester identity, not role.
  An honest kebab name for "you are the (neutral) moderator and may not declare a
  position outside solo" is a new additive enum value. Additive
  `RejectionReason`s are routine (the union documents siblings adding their own),
  and the WS error layer auto-widens to new engine reasons
  (`ws-envelope.ts:1427`) — no wire-contract break under ADR 0021. No new ADR is
  needed: ADR 0049 already records the semantic decision this implements.
  - *Rejected — reuse `'axiom-mark-not-self'`.* Wrong semantics; that reason is
    the personal-scope identity rule, and a client branching on it would
    mis-explain the failure.
  - *Rejected — `'illegal-state-transition'`.* Loses the typed signal; the
    project prefers honest, branchable reason words.

- **D3 — Reuse `requesterIsModerator` + `projection.solo`; no `requireDebater`
  helper. _(Chosen.)_** This is the only call site that would distinguish
  moderator-from-debater for a position act, and a positive moderator predicate
  already exists. A `requireDebater` abstraction over a single call site is
  premature; the predecessor solo branches established `projection.solo` as the
  gating idiom.

- **D4 — Touch only the propose-side validator + the reason union; no
  projection/replay/commit change. _(Chosen.)_** Investigation confirmed
  attribution (axiom-mark `participant`, substance `value`) and the solo
  commit/facet-status gates are already correct. Adding code to seams that
  already work would be redundant and risk the non-solo path.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- Added solo-gated rule to `validateAxiomMarkProposal` in `apps/server/src/methodology/handlers/propose.ts`: a `moderator`-role requester may propose an axiom-mark only when `projection.solo`; otherwise rejects with the new reason; rules renumbered to eliminate duplicate.
- Added `RejectionReason` value `'moderator-cannot-hold-position'` to `apps/server/src/methodology/types.ts` (D2 — honest kebab name for the neutral-moderator axiom-mark gate).
- Extended `apps/server/src/errors.ts` status-code switch to map `'moderator-cannot-hold-position'` → 403 (grouped with `axiom-mark-not-self`).
- Extended both exhaustive `Record<RejectionReason, true>` maps in `apps/server/src/errors.test.ts` and `apps/server/src/ws/protocol-docs.test.ts`; added key to the runtime equality array.
- Documented the new rejection reason's wire code in `docs/ws-protocol.md`.
- Extended `apps/server/src/methodology/handlers/proposeAxiomMark.test.ts` with `seedSoloSession` helper and Rule 4 block: non-solo moderator rejected, solo moderator accepted, debater accepted regardless of solo (3 new Vitest cases; 12 total pass).
- Created `tests/behavior/methodology/solo-operator-position-acts.feature` (3 Cucumber scenarios: solo axiom-mark self, solo set-node-substance, guard non-solo moderator rejected + debater accepted).
- Created `tests/behavior/steps/methodology-solo-operator-position.steps.ts` — step definitions for the new feature.
- All 12 Vitest cases pass; Cucumber feature passes under behavior chain; `pnpm run check` green; Playwright green.
