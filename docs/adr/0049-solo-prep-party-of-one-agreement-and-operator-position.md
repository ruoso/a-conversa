# 0049 — Solo prep: agreement satisfied-by-construction for a party of one, and operator-holds-position

- **Date**: 2026-06-14
- **Status**: Accepted

## Context

Solo Prep ([`docs/solo-prep.md`](../solo-prep.md)) adds a single-participant
session mode: one person maps **their own side** of a topic — building,
classifying, and stress-testing their argument graph alone — as preparation
before a live debate. The design intent is to **reuse the whole session
machinery wholesale** (the `/m` console, discovery, audience, replay,
lifecycle); a solo session is mechanically a normal session with exactly one
participant. Almost nothing is special-cased. What little changes follows
directly from there being one person in the room — and two of those changes
bend foundational invariants, which is what this ADR records.

Two invariants are in tension with a party of one:

1. **The agreement rule.** The foundational rule of the format is that
   *all participants must agree on every change to the graph before it lands*
   ([`docs/methodology.md`](../methodology.md) § "Agreement rule", L7–11). The
   moderator's commit is the structural enactment of observed agreement
   (§ "The commit step", L15–25). Today the engine evaluates this as a
   per-participant unanimity walk over the **non-moderator** participants — the
   moderator is filtered out because *commit is the moderator's act of
   agreement*
   ([`apps/server/src/methodology/handlers/commit.ts:224`](../../apps/server/src/methodology/handlers/commit.ts)).
   Critically, when that set is **empty** the gate today *rejects* the commit
   with `unanimous-agree-required` — "no current non-moderator participants to
   evaluate agreement against … commit into a vacuum"
   ([`commit.ts:225-237`](../../apps/server/src/methodology/handlers/commit.ts)).
   A solo session is exactly that shape: one host/moderator, zero debaters.

2. **The neutral-moderator rule.** The live format keeps an
   operator/debater **capability** split: the moderator is the neutral
   operator of the tool and does not hold positions; the acts of
   **axiom-marking** ("nothing could change my mind") and **substance
   stances** belong to debaters
   ([`docs/methodology.md`](../methodology.md) L11, L96–99, L199–207). This
   protects the other party from a moderator who quietly argues a side. With
   one person there is no party to protect.

Solo extends the existing **v1 role conflation `host == moderator`**
([`docs/architecture.md:164`](../architecture.md)) by one further step: in
solo, the same person is also the sole **position-holder**. The design doc
calls explicitly for a dedicated ADR to record this bend — "exactly the kind
of single, consequential choice the ADR convention exists to capture"
([`docs/solo-prep.md`](../solo-prep.md) § Tracking) — unlike the restart
endpoint, which declined an ADR precisely because it bent no invariant.

No prior ADR records the agreement rule or the commit gate itself
(ADRs [0021](0021-event-envelope-typescript-discriminated-union-zod.md),
[0027](0027-entity-and-facet-layers-strict-separation.md),
[0030](0030-per-facet-vote-keying-and-sequential-capture.md) record the event
envelope, the entity/facet layer split, and per-facet vote keying respectively,
but none records the universal-agreement gate). So there is no predecessor ADR
to amend; the methodology-doc amendment is owned by `solo_prep.sp_docs`.

## Decision

A session carries a **`solo` mode flag** (concrete column shape — boolean vs.
`mode` enum — deferred to `solo_prep.sp_session_solo_flag`; not an
ADR-level choice). When the flag is set, two semantic departures apply, both
gated on the flag so the live-debate path is byte-for-byte unchanged.

### 1. Agreement is satisfied-by-construction, not bypassed

The agreement rule is **evaluated, not removed or overridden**. For a party of
one, the unanimity predicate — *every current participant agrees* — is
vacuously true the moment the sole participant acts, because there is no other
stance to wait on. So in a solo session the commit gate **treats the empty
non-moderator participant set as satisfied** rather than rejecting it as a
vacuum. The net behavior is **auto-commit**, and it is presented in the UI as
**visible-but-pre-satisfied**: the per-facet vote indicators and the commit
gate still render on `/m`, but they are trivially green and never block. It is
"already agreed," not "no voting."

This is deliberately *not* "remove the gate for solo." Preserving the
invariant — evaluated and passing — keeps the event log, replay, and audience
surfaces coherent: a shared solo session replays as a sequence of agreed
commits exactly like any session, with no special facet states to render.

The implementing seam is the empty-set arm at
[`commit.ts:225-237`](../../apps/server/src/methodology/handlers/commit.ts)
(and its structural twin at `commit.ts:299`): for a solo session that arm
returns "satisfied" instead of `unanimous-agree-required`. The non-solo arm is
untouched — a degenerate live session with no debaters yet still rejects, which
is the correct safety signal. Implementation is owned by
`solo_prep.sp_agreement_satisfied`.

### 2. Solo collapses the operator/debater capability split

In a solo session the lone host/moderator may perform the acts normally
reserved to a debater — **axiom-marking** and **substance stances** — because
they are the sole position-holder. Surfacing your own bedrock axioms is the
whole point of worldview mapping; the neutral-moderator-doesn't-hold-positions
rule is a live-debate constraint with no party to protect when there is one
person.

This capability is **gated on the `solo` flag**: in a non-solo session the
neutral-moderator rule still holds and the moderator may not hold positions.
The existing personal-axiom guard is unchanged — an axiom mark must still be
the proposer's own (`requester` must match the marked participant,
[`apps/server/src/methodology/handlers/propose.ts:552`](../../apps/server/src/methodology/handlers/propose.ts));
in solo the host/moderator simply becomes an eligible marker of their *own*
bedrock. Implementation is owned by `solo_prep.sp_operator_position_acts`.

## Consequences

- **The agreement invariant survives intact.** Solo does not introduce a
  third commit disposition or a "skip agreement" path. The methodology stays a
  single rule, evaluated for whatever party size is present; "party of one ⇒
  always passes" is a corollary, not an exception. The methodology-doc text is
  amended to state this corollary explicitly under `solo_prep.sp_docs`.
- **The live-debate path is unchanged.** Both departures are flag-gated, so a
  non-solo session's commit gate, neutral-moderator rule, and wire shape are
  bit-for-bit identical to today. There is no migration and no change to the
  event envelope or per-facet keying (ADRs 0021/0027/0030 stand unamended).
- **Replay and audience need no new facet states.** A shared solo session is a
  real event log of agreed commits; the `/a` and replay surfaces render it with
  existing machinery. Whether those surfaces add a cosmetic "solo" label so a
  viewer understands it was one-person mapping is a separate product question,
  not gated by this ADR (deferred — see `docs/solo-prep.md` Open questions).
- **Category-mismatch diagnostics idle rather than special-case.** They by
  definition compare two debaters classifying the same content; with one
  perspective they simply never fire. No code path is removed.
- **The single-seat model leaves room to grow.** Because solo is "one
  host/moderator who also holds the position" rather than a new participant
  kind, a future both-sides / debater-B mode can add a second seat without a
  data migration. Promotion of a prep session into a live debate stays out of
  scope.
- **A flag, not a role, drives behavior.** Every solo-specific branch keys off
  the session's `solo` flag, never off "the moderator happens to be the only
  participant." This keeps the degenerate live case (debaters not yet joined)
  on the strict path.

## Alternatives considered and rejected

- **Per-action override with no flag** — auto-commit and operator-position acts
  whenever a session has zero debaters, regardless of any mode flag. Rejected:
  a live session whose debaters simply haven't joined yet would silently
  auto-commit and let the moderator hold positions. The explicit `solo` flag
  scopes the bend to sessions created as solo and preserves the vacuum-rejection
  at `commit.ts:225-237` as a real safety signal for the live path.
- **Remove / hide the agreement machinery for solo** — don't render vote or
  commit affordances at all; just write changes straight to the graph.
  Rejected: the design wants the invariant *preserved and evaluated*
  (visible-but-pre-satisfied), so replay, audience, and the event log stay
  coherent. Auto-commit is "already agreed," not "no voting" — a hidden gate
  would diverge the solo event log from every other session's.
- **A synthetic second participant / puppet debater seat** — seat a second
  position-holder so unanimity has someone to walk. Rejected: it adds a
  participant-model wrinkle for no gain, and "rehearsing both sides /
  steelmanning the opponent" is explicitly out of scope for the first cut. The
  host-is-position-holder single-seat model is simpler and still extensible.
- **Counting the moderator into the unanimity walk for solo** (instead of
  treating the empty non-moderator set as satisfied) — Rejected as an
  ADR-level commitment: it is a mechanically-equivalent way to reach the same
  auto-commit result, so the choice between "empty set is vacuously satisfied"
  and "the lone holder is counted and agrees by acting" is left to the
  implementing task `solo_prep.sp_agreement_satisfied`. This ADR fixes the
  *semantics* (party of one ⇒ satisfied ⇒ auto-commit), not the exact walk.
