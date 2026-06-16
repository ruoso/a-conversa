# sp_docs — DESIGN.md + docs + ADR/refinement amendment pass

## TaskJuggler entry

`task solo_prep.sp_docs` in [`tasks/78-solo-prep.tji`](../../78-solo-prep.tji)
(lines 86–91). Back-link note on the `.tji` task:

> Promote docs/solo-prep.md from planning to shipped and fold solo prep into
> DESIGN.md, docs/architecture.md, and docs/moderator-ui.md; amend the
> agreement-rule text in docs/methodology.md against the party-of-one case.
> Close the doc's remaining open questions as decided.

## Effort estimate

0.5d (from the `.tji` block).

## Inherited dependencies

`depends !sp_e2e` — which transitively gates the whole `solo_prep` group
(`sp_adr` → `sp_session_solo_flag` → `sp_agreement_satisfied`,
`sp_operator_position_acts`, `sp_create_toggle` → `sp_mod_solo_ui`,
`sp_discovery_badge` → `sp_e2e`). All are `complete 100` as of 2026-06-15;
this is the capstone documentation pass that records what shipped.

**Settled by predecessors (these are the facts this pass writes into the
docs):**

- **Solo flag shape = boolean column `solo`, not a `mode` enum**
  (`sp_session_solo_flag` D1). Immutable after creation; lives in the
  `session-created` event payload as well as the row; exposed on
  `SessionResponse`/`MySessionResponse` but deliberately *not* on
  `PublicSessionResponse`.
- **Agreement satisfied-by-construction = empty-non-moderator-set is
  vacuously satisfied**, gated on `projection.solo`, in both the server
  commit gate and the projection's unanimity derivation
  (`sp_agreement_satisfied` D1).
- **Operator holds the position**: moderator axiom-mark with
  `participant === self` is accepted under `projection.solo` (new rejection
  reason `'moderator-cannot-hold-position'` for the non-solo case); substance
  proposal stays ungated because moderators legitimately propose substance
  candidates in real debates (`sp_operator_position_acts` D1).
- **Entry point**: a native "Just me — solo prep" checkbox on the existing
  New Session form (`sp_create_toggle`). Canonical en-US label
  **"Just me — solo prep"**; description **"Map one side of a topic on your
  own — there's no second participant, and your decisions commit as you make
  them."** Localized en-US/pt-BR/es-419.
- **`/m` console solo treatment**: facets reach `'agreed'` via a
  `currentParticipantCount === 0 && solo` client `derive` branch, mounting
  the existing commit/substance affordances and rendering vote indicators as
  trivially green; axiom-mark targets the lone operator (self)
  (`sp_mod_solo_ui`).
- **Discovery**: a "Solo prep" badge on My Sessions rows, carried via a
  separate `id → solo` map (`sp_discovery_badge`).
- **e2e**: capstone Playwright flow (create via toggle → real server propose
  round-trips → vacuous-agreement commit → operator axiom-mark → make-public
  + cite into a fresh session → no-promotion assertion → per-locale axe)
  shipped in `sp_e2e`.
- **ADR / milestone numbers assigned**: ADR
  [`0049`](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)
  records the two semantic bends; the group gates milestone **M13**
  (`m_solo_prep`) in [`tasks/99-milestones.tji`](../../99-milestones.tji).

**Pending:** (none — every predecessor is complete; this task records, it
does not decide.)

## What this task is

A pure documentation pass. The solo-prep feature is fully implemented and
e2e-covered; the design notes that drove it still read as forward-looking
("Planning / design phase. Not yet implemented", "parked as out-of-scope for
v1"). This task reconciles the durable docs with shipped reality:

1. **Promote [`docs/solo-prep.md`](../../../docs/solo-prep.md) from planning
   to shipped** — flip the status banner, fix the body lines that still hedge
   on undecided shape, and close its three Open Questions as decided.
2. **Fold solo prep into the canonical design docs** —
   [`DESIGN.md`](../../../DESIGN.md) (where "map your own worldview" was parked
   out-of-scope for v1), [`docs/architecture.md`](../../../docs/architecture.md)
   (scope, the role-conflation note), and
   [`docs/moderator-ui.md`](../../../docs/moderator-ui.md) (the
   visible-but-pre-satisfied + operator-position console treatment).
3. **Amend the agreement-rule text in
   [`docs/methodology.md`](../../../docs/methodology.md)** so the foundational
   "all participants must agree" rule explicitly covers the party-of-one case:
   the rule is *evaluated for a party of one and trivially passes* — it is not
   bypassed or special-cased away.

No source, schema, config, or `.tji` changes. ADR 0049 is already accepted and
needs no amendment (its decision held as implemented).

## Why it needs to be done

`docs/solo-prep.md`, `DESIGN.md`, `architecture.md`, `moderator-ui.md`, and
`methodology.md` are the canonical human-readable record of the system. They
currently describe solo prep as unbuilt and the agreement rule as
unconditionally two-or-more-party. A future contributor reading
`methodology.md` would see "all participants must agree … no exceptions" and
reasonably conclude solo's auto-commit is a bug or an undocumented bypass —
exactly the misread ADR 0049 exists to prevent at the doc layer. Closing the
loop here keeps the design docs trustworthy as the source of truth the
refinement README promises (`tasks/refinements/README.md` lines 3, 45–52).

## Inputs / context

- **[`docs/solo-prep.md`](../../../docs/solo-prep.md)** — the doc to promote.
  - Status banner: lines 3–7 ("Planning / design phase. Not yet
    implemented.").
  - Body line still calling the flag a "`solo` (mode) flag": line 108.
  - Open Questions section: lines 141–153 (three bullets — flag shape +
    wording; audience/replay labeling; milestone/ADR numbers).
  - References that point *out* to the docs this pass updates: DESIGN.md
    (line 14), architecture.md (lines 15, 26, 36, 44, 56, 72),
    moderator-ui.md (line 37), methodology.md `#agreement-rule` (line 92).
- **[`docs/methodology.md`](../../../docs/methodology.md)** — the amendment
  target.
  - `## Agreement rule` heading + foundational statement: lines 7–9 (anchor
    `#agreement-rule`, which `solo-prep.md:92` already links to).
  - Per-facet/per-participant agreement: line 13 ("every *current*
    participant").
  - `## The change lifecycle` "no special cases that bypass the agreement
    rule": line 29 — the line most at risk of reading as contradicting solo,
    so the amendment should land a clarifying clause here too.
- **[`docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md`](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)**
  — the accepted decision record; the methodology amendment should cite it
  the way other invariant-bending sections cite their ADRs (e.g.
  `methodology.md:13` citing ADR 0030).
- **Sibling refinements** under
  [`tasks/refinements/solo_prep/`](.) — the Decisions blocks that this pass
  turns into prose (boolean flag, vacuous satisfaction, operator-holds-
  position, toggle/badge wording). See the Inherited-dependencies list above.
- **[`tasks/refinements/README.md`](../README.md)** lines 18–52 — refinement
  shape and the ADR-vs-refinement distinction; lines 33–43 — the
  task-completion ritual the closer follows.

## Constraints / requirements

- **Docs-only.** Touch only the five Markdown files named above (plus this
  refinement's own Status block, appended by the closer). No source, schema,
  migration, config, or `.tji` edits. Per the doc-only-commit convention the
  global build/test gate is skipped for the implementation commit; the
  pre-commit hook is the safety net.
- **Describe what shipped, not what was planned.** Every promoted statement
  must match the implemented behavior recorded in the predecessor refinements
  — e.g. say "boolean `solo` column", not "boolean vs. enum"; say the badge
  reads "Solo prep"; say the toggle is a checkbox on the existing form.
- **Do not re-open settled ADR decisions.** ADR 0049 is frozen-in-time per the
  ADR convention; the methodology amendment *references* it, it does not
  restate or revise it.
- **Preserve the historical framing of `docs/solo-prep.md`'s design
  sections.** Promote the status and close the open questions, but the
  "What stays the same / What changes / Out of scope" design narrative stays
  as the record of intent (it matched what shipped).
- **No new ADR.** This pass records decisions already made; it surfaces no new
  architectural choice. (The one genuinely undecided item — audience/replay
  "solo" labeling — is a human product judgment, recorded as deferred, not a
  WBS task; see Decisions D3.)
- **Keep cross-references valid.** Any anchor/link added or changed must
  resolve (e.g. the methodology amendment's back-link to ADR 0049; the
  solo-prep.md status banner's link to its milestone/ADR).

## Acceptance criteria

This is a documentation task: there is no new code path to pin, so per
**ADR 0022** (no throwaway verifications) the implementer adds *no* one-off
script or scratch test — the acceptance surface is the reviewable doc diff
plus the existing checks. Concretely:

1. **`docs/solo-prep.md` reads as shipped.** The status banner (lines 3–7) no
   longer says "Not yet implemented"; it states the feature shipped under
   milestone M13 with ADR 0049, and links both. The `(mode) flag` phrasing
   (line 108) reads "boolean `solo` flag".
2. **All three Open Questions are closed as decided** (not deleted — rewritten
   as resolved, so the record shows what was chosen): flag shape → boolean
   `solo` column with the shipped toggle/badge wording; audience/replay
   labeling → recorded decision (no labeling in v1; parked product question,
   per D3); milestone/ADR numbers → M13 / ADR 0049.
3. **DESIGN.md** no longer lists "map your own worldview" / solo prep as
   parked-out-of-scope-for-v1; it records solo prep as a shipped session mode
   (with a pointer to `docs/solo-prep.md`).
4. **`docs/architecture.md`** reflects solo prep in the scope section and the
   identity/role-conflation note (the `host == moderator == sole
   position-holder` extension), with a pointer to `docs/solo-prep.md`. The
   `#scope-v1` anchor that `solo-prep.md:15` links to still resolves.
5. **`docs/moderator-ui.md`** documents the solo console treatment:
   visible-but-pre-satisfied vote/commit affordances and the operator holding
   the position (axiom-mark + substance) in a solo session.
6. **`docs/methodology.md` agreement-rule amendment**: the `## Agreement
   rule` section (and the "no special cases that bypass" line at 29) state
   that for a party of one the rule is *evaluated and trivially satisfied* —
   auto-commit is the rule passing, not an exception to it — citing ADR 0049.
7. **Links/anchors resolve.** If the repo has a Markdown link-check in CI or a
   Make target, it passes; otherwise the reviewer confirms the added links by
   inspection. No broken anchors introduced.

No Playwright, Cucumber, or Vitest scope: this task changes no UI surface, no
wire/broadcast/projector behavior, and no helper code. The behavior these docs
describe is already pinned by the predecessor tasks' Cucumber scenarios
(`sp_agreement_satisfied`, `sp_operator_position_acts`) and the `sp_e2e`
Playwright capstone.

## Decisions

**D1 — Promote `docs/solo-prep.md` in place; do not split into a shipped-vs-
historical pair.** The doc's design narrative matched what shipped, so a
status flip + open-question closure keeps one canonical page. *Alternative:*
archive the planning doc and write a fresh "Solo prep (shipped)" page —
rejected as needless churn that would orphan the many inbound links
(`solo-prep.md` is referenced from ADR 0049, the `.tji` notes, and every
sibling refinement). Matches the predecessor pattern of treating
`docs/solo-prep.md` as the durable home for the feature.

**D2 — Amend `docs/methodology.md` rather than relegate the party-of-one case
to ADR 0049 alone.** The methodology doc is the first place a reader meets the
agreement rule; leaving the "no exceptions" text unqualified there invites the
"solo auto-commit is a bypass" misread. A short clarifying clause + ADR-0049
citation (the same pattern as the ADR-0030 citation already on
`methodology.md:13`) keeps the canonical rule statement honest. *Alternative:*
document the bend only in ADR 0049 and `solo-prep.md` — rejected because the
methodology doc would then actively contradict shipped behavior.

**D3 — Close the audience/replay "solo labeling" open question as a *recorded
deferral*, not a new task and not a silent deletion.** Whether a viewer of a
*shared* solo session needs a "solo" label (so they read it as one-person
worldview mapping, not a two-sided debate) is a human product-design judgment
about presentation, not agent-implementable work with a settled target. Per
the refinement README's tech-debt rule, "decide X later" work is never a WBS
task (it would be picked up, fail to resolve, and spawn a successor). So the
docs record the v1 decision plainly — **no solo labeling on the
audience/replay surfaces in v1; the question is parked as a future product
decision** — and it is surfaced for the parking lot, consistent with how
`sp_discovery_badge` and `sp_mod_solo_ui` already framed it
(`docs/solo-prep.md:149–151`). *Alternative:* register an
`sp_audience_solo_label` WBS task — rejected: the deliverable is a product
call, not a spec/seam/renderer an implementer can close.

**D4 — No new ADR; cite the existing one.** This pass surfaces no new
architectural choice — it transcribes decisions already made (ADR 0049 for the
semantic bends; the predecessor refinements for the implementation shapes).
Writing an ADR would violate the ADR convention's "one discrete decision"
purpose. The methodology amendment cites ADR 0049 instead.

**D5 — Docs-only, build/test gate skipped for the implementation commit.**
Consistent with the project's doc-only-commit convention: a commit touching
only `.md` files under `docs/` and this refinement carries no source/schema/
config change, so the global build+test gate is skipped and the pre-commit
hook guards the diff. (This refinement-writing step commits nothing — the
closer commits.)

## Open questions

(none — all decided.)

## Status

**Done** — 2026-06-16.

- `docs/solo-prep.md` — status banner promoted to Shipped (M13 + ADR 0049); intro updated from "once parked" to shipped; entry-point documented as boolean `solo` flag + "Just me — solo prep" checkbox + "Solo prep" badge; all three Open Questions closed as resolved (flag shape, audience/replay labeling parked per D3, milestone/ADR numbers M13/ADR 0049).
- `DESIGN.md` — doc-index entry and prep-workflow open-question both record solo prep as shipped (M13, ADR 0049).
- `docs/architecture.md` — `#scope-v1` now includes Solo Prep (anchor preserved); role-conflation note extended with the `host == moderator == sole position-holder` step.
- `docs/moderator-ui.md` — new "Solo prep console" section documenting visible-but-pre-satisfied vote/commit affordances and operator holding the position.
- `docs/methodology.md` — agreement-rule section and the "no special cases that bypass" line amended for the party-of-one case, citing ADR 0049.
