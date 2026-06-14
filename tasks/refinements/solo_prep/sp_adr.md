# sp_adr — ADR: solo-prep agreement-rule bend

## TaskJuggler entry

`solo_prep.sp_adr` — defined in
[`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) (lines 23–27). Back-link
note on the task:

> Record the two genuine semantic decisions in docs/solo-prep.md: the
> agreement rule is satisfied-by-construction for a party of one (auto-commit),
> and solo collapses the operator/debater capability split so the lone
> host/moderator may mark axioms and hold substance stances. Foundational —
> the other tasks implement it.

This is the **foundational leaf of the M13 Solo Prep milestone**
(`m_solo_prep`, [`tasks/99-milestones.tji`](../../99-milestones.tji) lines
140–143). Eight successor leaves in the group depend on it transitively —
`sp_session_solo_flag` (`depends !sp_adr`) is the first, and every other solo
task chains off that. The work is a documentation/decision task: it writes a
dedicated ADR and produces no source change.

## Effort estimate

**0.5d** (from the `.tji`). A focused decision-recording task: the design is
already settled in [`docs/solo-prep.md`](../../../docs/solo-prep.md), so the
work is to lift its two invariant-touching choices into a properly-structured
ADR (Status / Context / Decision / Consequences with alternatives), not to
re-derive the design. No code, no schema, no tests.

## Inherited dependencies

**Settled:**

- **`docs/solo-prep.md`** — the canonical settled design for the mode. Its
  "What changes" section (lines 64–111) states both decisions this ADR records,
  and its "Tracking" section (lines 128–139) explicitly calls for *a dedicated
  ADR* recording "that the agreement rule is satisfied-by-construction for a
  party of one (auto-commit), and that solo collapses the operator/debater
  capability split."
- **The methodology agreement rule** —
  [`docs/methodology.md`](../../../docs/methodology.md) "Agreement rule"
  (lines 7–26): *all participants must agree on every change before it lands*,
  evaluated per-facet and per-participant; the moderator commits once agreement
  is observed.
- **[ADR 0030](../../../docs/adr/0030-per-facet-vote-keying-and-sequential-capture.md)**
  — the wire-level shape of facet-keyed votes / commits, which the solo path
  reuses unchanged.
- **The v1 role conflation** —
  [`docs/architecture.md`](../../../docs/architecture.md) identity-and-auth
  (host == moderator), anticipated as splittable in
  [`tasks/refinements/backend-hardening/host_moderator_role_note.md`](../backend-hardening/host_moderator_role_note.md).

**Pending:** none. This is the first leaf of the group; nothing in the WBS
precedes it.

## What this task is

Write a dedicated ADR that records the two genuine semantic decisions Solo Prep
makes — the only two places where the mode touches a platform invariant rather
than simply reusing existing machinery:

1. **Agreement satisfied-by-construction for a party of one.** With one
   participant, the agreement rule is already satisfied: every facet's
   agreement needs only the sole participant's stance, which is present the
   moment they act. The rule is *evaluated for a party of one*, not removed —
   net behavior is auto-commit, presented in the UI as visible-but-pre-satisfied
   ("already agreed").

2. **The lone participant holds the position.** Solo collapses the
   operator/debater capability split: the single host/moderator performs both
   the operator acts and the acts normally reserved to a debater
   (axiom-marking, substance stances), gated on the `solo` flag so the
   neutral-moderator rule still holds for real debates.

## Why it needs to be done

These two choices bend invariants the rest of the platform treats as
load-bearing (the universal agreement rule; the neutral moderator who holds no
position). The Tracking section of `docs/solo-prep.md` flags exactly this as
"the kind of single, consequential choice the ADR convention exists to
capture." The ADR is the **gating dependency** for the whole milestone:
`sp_session_solo_flag` and its eight downstream siblings implement what this
ADR decides, so the decision must be recorded before any of them are picked up.
Recording it once, in one place, also keeps the implementer tasks from each
re-litigating the semantics.

## Inputs / context

- [`docs/solo-prep.md`](../../../docs/solo-prep.md) — settled design.
  "What changes" → "A single participant, seated as host/moderator" (lines
  68–88) and "Agreement is trivially satisfied for a party of one" (lines
  90–102); "Tracking" (lines 128–139); "Out of scope" (lines 113–127).
- [`docs/methodology.md`](../../../docs/methodology.md) lines 7–26 — the
  agreement rule and the commit step.
- [`docs/architecture.md`](../../../docs/architecture.md) — sessions/global
  graph (lines 11–41, fresh-start-on-citation), session-lifecycle markers
  (lines 43–52), frontend surfaces / role dispatch (lines 106–150),
  identity-and-auth / role conflation (lines 158–166).
- [ADR 0030](../../../docs/adr/0030-per-facet-vote-keying-and-sequential-capture.md)
  — facet-keyed votes/commits reused unchanged.
- [`docs/adr/README.md`](../../../docs/adr/README.md) — ADR convention
  (four-section format; sequential numbering; amendment-pass rule).
- Next free ADR number at authoring time: **0049** (last is
  `0048-production-oauth-dex-identity-broker.md`).

## Constraints / requirements

- Follow the ADR convention in [`docs/adr/README.md`](../../../docs/adr/README.md):
  `NNNN-short-slug.md`, sequentially numbered (never reused), four-section
  Status / Context / Decision / Consequences, a page or two, no fluff.
- Record **both** decisions in a single ADR — they share one cause (a party of
  one) and `docs/solo-prep.md` Tracking calls for one ADR, not two.
- Frame the agreement decision as *the same invariant evaluated for a party of
  one*, not as a removal or override — the live-debate rule must read as
  unchanged for non-solo sessions.
- Frame the position decision as *gated on the `solo` flag* so the
  neutral-moderator rule still binds real debates.
- State the rejected alternatives with rationale (bypass-the-machinery;
  hidden-second-seat / both-sides; dedicated solo session type).
- Do not pin the concrete `solo` column shape (boolean vs. mode-enum) — that is
  an open refinement question owned by `sp_session_solo_flag`, not this ADR.
- Amendment-pass: this ADR records design that `docs/solo-prep.md` already
  states and does not change any prior ADR's decision or resolve a prior ADR's
  open question, so no predecessor-ADR amendment sweep is required. (ADR 0030 is
  cited as reused-unchanged, not amended.)
- Scope is docs-only: write the ADR file under `docs/adr/`. No source, schema,
  or config change — the doc-only commit skips the global build/test gate
  (pre-commit hook is the safety net).

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md) (no
throwaway verifications), this is a documentation task with no runtime
behavior, so its acceptance is the **durable artifact**, not a transient check:

- A new ADR `docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md`
  exists, follows the four-section convention, and:
  - records the **agreement satisfied-by-construction** decision, framed as the
    same per-facet/per-participant invariant evaluated over a one-person set
    (auto-commit, visible-but-pre-satisfied), explicitly unchanged for non-solo
    sessions;
  - records the **operator-holds-position** decision (axiom-mark + substance
    for the lone host/moderator), gated on the `solo` flag so real debates keep
    the neutral-moderator rule;
  - lists the rejected alternatives with rationale;
  - notes the consequences (downstream `solo` flag, reuse of the ADR 0030
    commit path, solo-gated handlers, category-mismatch idling, citation stays
    open / promotion stays out of scope).
- The ADR is referenced from this refinement (above) and is the named
  dependency the M13 successor leaves build on.
- **No test or Cucumber/Playwright coverage is in scope.** This task changes no
  wire behavior, broadcast shape, or projector output — it only records a
  decision. The behavioral coverage that *implements* this decision lands with
  the successor tasks: `sp_agreement_satisfied` (Cucumber for the commit-gate
  behavior at the protocol/replay seam), `sp_operator_position_acts` (engine /
  handler coverage), and `sp_e2e` (the end-to-end solo flow). Those tasks own
  their own coverage; nothing is deferred *from* this task that needs a new WBS
  leaf — the milestone group already enumerates the implementing leaves.

## Decisions

- **One ADR, both decisions.** `docs/solo-prep.md` Tracking calls for a single
  dedicated ADR covering both the agreement bend and the operator-position
  collapse; they share one root cause (a party of one). Recording them
  together (vs. two ADRs) keeps the one-cause/one-record story intact and is
  what the design doc asks for.
- **Agreement is evaluated, not bypassed.** The chosen framing is "the same
  invariant evaluated for a party of one," so the commit path stays single and
  solo/live sessions do not diverge in the projector or on the wire.
  *Alternative rejected:* a separate auto-commit / skip-the-machinery path —
  it forks the commit flow and the mental model for no behavioral gain.
- **Single seat, flag-gated position acts.** The lone user occupies one seat as
  both operator and position-holder, gated on `solo`. *Alternative rejected:* a
  hidden second debater seat the same user also occupies — that is the larger
  "rehearse both sides" mode, explicitly out of scope for the first cut; the
  single seat is the minimal change and leaves room to add a debater-B seat
  later without a data migration.
- **Column shape left open.** The boolean-vs-mode-enum choice for the `solo`
  flag is deliberately *not* decided here; it belongs to `sp_session_solo_flag`'s
  refinement. The ADR speaks of "a `solo` mode flag" abstractly so it does not
  pre-empt that downstream call.
- **No predecessor amendment sweep.** The ADR introduces a new decision rather
  than changing or resolving an open question in any prior ADR, so the
  amendment-pass rule produces no edits to existing ADRs (ADR 0030 is cited as
  reused, not amended).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- `docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md` created — foundational M13 ADR recording both solo-prep invariant bends.
- Decision 1: agreement rule evaluated for a party of one (auto-commit, visible-but-pre-satisfied); explicitly unchanged for non-solo sessions.
- Decision 2: operator-holds-position gated on the `solo` flag; neutral-moderator rule preserved for real debates.
- Rejected alternatives documented: bypass-the-machinery, hidden-second-seat / both-sides, dedicated solo session type.
- Consequences documented: downstream `solo` flag, ADR 0030 commit path reused unchanged, solo-gated handlers, category-mismatch idling, citation/promotion out of scope.
- Code citations verified accurate: `commit.ts:224-237`, `commit.ts:299-307` (rejection arms), `propose.ts:548-552` (personal-axiom self-guard).
- Column shape (boolean vs. enum) intentionally deferred to `sp_session_solo_flag`.
- No source, schema, or test changes — docs-only task per acceptance criteria.
