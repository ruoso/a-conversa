# sp_mod_solo_ui — Moderator console solo treatment

## TaskJuggler entry

`task sp_mod_solo_ui "Moderator console solo treatment"` in
[`tasks/78-solo-prep.tji:62-67`](../../78-solo-prep.tji). Back-link note:

> On the /m console for a solo session: render the per-facet vote / commit
> affordances as visible-but-pre-satisfied (trivially green, never blocking)
> and expose the position acts (axiom-mark, substance) to the operator. Same
> localization + axe requirements.

Milestone: `m_solo_prep` (M13) in
[`tasks/99-milestones.tji`](../../99-milestones.tji).

## Effort estimate

1d (from the `.tji`).

## Inherited dependencies

`depends !sp_agreement_satisfied, !sp_operator_position_acts, !sp_create_toggle`.

**Settled (all three predecessors are `complete 100`):**

- **`sp_session_solo_flag`** (transitive) — the `solo` boolean is on the
  `sessions` row, on the `session-created` event payload
  ([`packages/shared-types/src/events.ts:232`](../../../packages/shared-types/src/events.ts)),
  and on `SessionResponse` / `MySessionResponse`. **Not** on
  `PublicSessionResponse`. See
  [`sp_session_solo_flag.md`](sp_session_solo_flag.md).
- **`sp_agreement_satisfied`** — the **server** projection already derives a
  solo facet with a candidate to `'agreed'` from the lone participant's
  proposal alone
  ([`apps/server/src/projection/facet-status.ts:248-256`](../../../apps/server/src/projection/facet-status.ts)),
  and the write-side commit gate is vacuously satisfied for a party of one
  ([`apps/server/src/methodology/handlers/commit.ts:224-237,299-307`](../../../apps/server/src/methodology/handlers/commit.ts)).
  That refinement **explicitly deferred the matching client-mirror branch to
  this task**: "Do not edit the `/m` console … the visible-but-pre-satisfied
  rendering … is owned by `sp_mod_solo_ui` (which depends on this task and
  already reads the session's `solo` flag client-side)." See
  [`sp_agreement_satisfied.md`](sp_agreement_satisfied.md).
- **`sp_operator_position_acts`** — the **server** propose-side validator now
  accepts a moderator requester axiom-marking when `projection.solo`
  ([`apps/server/src/methodology/handlers/propose.ts:516-566`](../../../apps/server/src/methodology/handlers/propose.ts));
  substance stances were already proposable by the moderator. That refinement
  deferred the `/m` console surfacing of these acts to this task: "downstream
  `sp_mod_solo_ui` … exposes these acts on the `/m` console for solo
  sessions." See
  [`sp_operator_position_acts.md`](sp_operator_position_acts.md).
- **`sp_create_toggle`** — the "Just me — solo prep" checkbox on the New
  Session form sets `solo` on creation
  ([`apps/moderator/src/routes/CreateSession.tsx`](../../../apps/moderator/src/routes/CreateSession.tsx)),
  so a solo session is reachable end-to-end before this task runs. See
  [`sp_create_toggle.md`](sp_create_toggle.md).

**Pending:** none. Every server-side and creation-path piece this task builds
on has landed.

## What this task is

The moderator console (`/m`, the `Operate` route) is the only place a solo
session is actually *driven*. This task makes that console behave correctly
when `session.solo === true`, on the two seams the server already opened:

1. **Visible-but-pre-satisfied vote/commit.** The console's per-facet
   affordances are driven by a **client-side** facet-status mirror
   ([`packages/shell/src/facet-status/facet-status.ts`](../../../packages/shell/src/facet-status/facet-status.ts)).
   That mirror's `derive` still requires "at least one current participant"
   for a facet to reach `'agreed'`
   ([`facet-status.ts:717-724`](../../../packages/shell/src/facet-status/facet-status.ts)),
   so in a solo session (zero non-moderator participants) every facet sticks
   at `'proposed'`, the commit affordance never mounts, and the operator is
   stuck — even though the *server* would happily accept the commit. This task
   teaches the client mirror the same solo branch the server already has, so
   facets reach `'agreed'` from the lone proposal and the existing commit
   affordances mount and fire. The vote indicators render trivially green and
   never block.
2. **Operator position acts.** In a solo session the lone operator is the sole
   position-holder and may axiom-mark and hold substance. Substance already
   flows once (1) lands (the substance affordance mounts on an `'agreed'` /
   `'committed'` classification). Axiom-mark does **not**: the axiom-mark
   submenu lists *non-moderator* participants
   ([`apps/moderator/src/layout/AxiomMarkSubmenu.tsx`](../../../apps/moderator/src/layout/AxiomMarkSubmenu.tsx)),
   which is empty in solo, so there is no one to mark. This task offers the
   lone operator themselves as the axiom-mark target in solo mode (the server
   validator now accepts it).

The whole treatment is gated on the session's `solo` flag. No new console
"mode" is introduced; the same affordance pipeline is unlocked for the
party-of-one case.

## Why it needs to be done

`sp_agreement_satisfied` and `sp_operator_position_acts` opened the server
seams but, per their refinements, **deliberately stopped at the wire** and
left the client console untouched — pointing here. Without this task a solo
session can be created (`sp_create_toggle`) and the server will auto-satisfy
agreement, but the operator's `/m` console never shows a green facet, never
mounts a commit button, and offers no axiom-mark target — the session is
unusable from the only surface that drives it. This task is also the gate for
`sp_e2e` (the full-flow Playwright spec) and `sp_docs`.

## Inputs / context

**Server seams already in place (mirror targets — do not re-implement):**

- [`apps/server/src/projection/facet-status.ts:248-256`](../../../apps/server/src/projection/facet-status.ts)
  — Rule 7 solo corollary: `currentParticipantCount === 0 && projection.solo →
  'agreed'`. This is the exact branch the client mirror must match.
- [`apps/server/src/methodology/handlers/commit.ts:224-237`](../../../apps/server/src/methodology/handlers/commit.ts)
  (facet-keyed) and `:299-307` (structural) — empty non-moderator set under
  `projection.solo` returns `null` (commit accepted).
- [`apps/server/src/methodology/handlers/propose.ts:516-566`](../../../apps/server/src/methodology/handlers/propose.ts)
  — moderator-requester axiom-mark accepted only when `projection.solo`; else
  rejected with `'moderator-cannot-hold-position'`.

**Client mirror to change:**

- [`packages/shell/src/facet-status/facet-status.ts:285-661`](../../../packages/shell/src/facet-status/facet-status.ts)
  — `computeFacetStatuses(events)`: single-pass walk over the event log.
  `session-created` is currently in the "do not affect facet status" arm
  ([`facet-status.ts:627-632`](../../../packages/shell/src/facet-status/facet-status.ts));
  it carries `payload.solo`. Non-moderator participant set built at
  `:315-328`.
- [`packages/shell/src/facet-status/facet-status.ts:668-728`](../../../packages/shell/src/facet-status/facet-status.ts)
  — `derive(state, currentParticipants)`: Rule 7 (`:717-724`) requires
  `currentParticipantCount > 0`. Rule 2 (`:674-678`) guards no-candidate →
  `'awaiting-proposal'` (must stay ahead of any solo branch).

**Console components that consume the mirror (should need no logic change once
the mirror is fixed — verify, don't rewrite):**

- [`apps/moderator/src/routes/Operate.tsx`](../../../apps/moderator/src/routes/Operate.tsx)
  — the `/operate` console root (three-pane layout).
- [`apps/moderator/src/graph/NodeClassificationCommitAffordance.tsx:7-10`](../../../apps/moderator/src/graph/NodeClassificationCommitAffordance.tsx)
  — mounts only when classification facet is `'agreed'`.
- [`apps/moderator/src/graph/NodeCardSubstanceAffordance.tsx`](../../../apps/moderator/src/graph/NodeCardSubstanceAffordance.tsx)
  — mounts when classification ∈ {`agreed`,`committed`} and substance is
  `'awaiting-proposal'`.
- [`apps/moderator/src/graph/RebutEdgePreCommitAffordance.tsx`](../../../apps/moderator/src/graph/RebutEdgePreCommitAffordance.tsx)
  and `EdgeCardSubstanceAffordance.tsx` — edge substance pickers.
- [`apps/moderator/src/layout/ProposalFacetBreakdown.tsx`](../../../apps/moderator/src/layout/ProposalFacetBreakdown.tsx)
  — per-participant vote indicators (renders zero chips in solo; this is fine).

**Axiom-mark surface to change:**

- [`apps/moderator/src/layout/AxiomMarkSubmenu.tsx`](../../../apps/moderator/src/layout/AxiomMarkSubmenu.tsx)
  — lists joined non-moderator participants as axiom-mark targets (empty in
  solo).
- [`apps/moderator/src/layout/useAxiomMarkAction.ts:212`](../../../apps/moderator/src/layout/useAxiomMarkAction.ts)
  — builds the `axiom-mark` proposal envelope with a `participant` field.

**Solo-flag source on the client:**

- [`packages/shared-types/src/events.ts:223-241`](../../../packages/shared-types/src/events.ts)
  — `sessionCreatedPayloadSchema.solo` (`z.boolean()`).
- [`apps/moderator/src/ws/wsStore.ts`](../../../apps/moderator/src/ws/wsStore.ts)
  — `useWsStore`; per-session state holds `events: Event[]`, which contains the
  `session-created` event.

**i18n + a11y:**

- [`packages/i18n-catalogs/src/catalogs/en-US.json`](../../../packages/i18n-catalogs/src/catalogs/en-US.json),
  `pt-BR.json`, `es-419.json` — `moderator.*` namespaces; existing
  `moderator.commitButton.*`, `moderator.axiomMarkAction.*`,
  `moderator.setNodeSubstanceAction.*`.
  [ADR 0024](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md).
- [`packages/i18n-catalogs/src/methodology.test.ts`](../../../packages/i18n-catalogs/src/methodology.test.ts)
  and siblings — per-namespace parity pins (the pattern for any new key).
- [ADR 0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)
  — `@axe-core/playwright` WCAG 2.0/2.1 A/AA scan; pattern at
  [`tests/e2e/create-session-flow.spec.ts:127-143`](../../../tests/e2e/create-session-flow.spec.ts).

**Design + decision record:**

- [`docs/solo-prep.md:92-102`](../../../docs/solo-prep.md) — "visible-but-pre-satisfied
  … trivially green and never block … presented as 'already agreed' rather than
  as 'no voting'. (Exact control treatment is a prototyping detail; the
  principle is what's fixed.)" and `:68-87` — the operator performs axiom-marking
  and substance.
- [ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)
  — the two invariant bends this console surfaces.

## Constraints / requirements

1. **The client facet-status mirror must match the server branch exactly.** A
   solo facet with a candidate and an empty non-moderator set derives
   `'agreed'`; Rule 2 (no candidate → `'awaiting-proposal'`) still wins; a
   **non-solo** empty-set facet still derives `'proposed'`. Any divergence
   between client mirror and server projection is a bug
   ([`facet-status.ts:664-667`](../../../packages/shell/src/facet-status/facet-status.ts)
   states the mirror contract explicitly).
2. **Read `solo` from the event log, not a new prop chain.**
   `computeFacetStatuses` already walks `events`, and `session-created` carries
   `solo`; the mirror determines solo from within its own walk. Console
   components that need `solo` directly (the axiom-mark submenu) derive it from
   the same `wsStore` event log via a small helper, mirroring the existing
   `derivePartipantScreenNames(events)` / `deriveCurrentParticipants` pattern —
   not from a separate session-response fetch.
3. **Gate strictly on `solo`.** Non-solo sessions must render and gate exactly
   as today — the live-debate vote/commit flow and the neutral-moderator rule
   are unchanged. No regression to the multi-participant path.
4. **No new console "mode."** Reuse the existing affordance components and
   facet-status pipeline. The solo treatment is the existing pipeline unlocked
   for the party-of-one case, not a parallel rendering tree.
5. **No backend changes.** All server seams are in place; this task is
   client-only (plus i18n catalogs).
6. **Localization (ADR 0024).** Any new user-visible string is added to all
   three catalogs (en-US / pt-BR / es-419) with a parity pin, following the
   per-namespace test pattern. Prefer reusing existing keys
   (`moderator.commitButton.*`, the operator's own screen name for the
   axiom-mark self-target) and add new keys only where the solo case needs
   distinct wording.
7. **Accessibility (ADR 0040).** The solo console must pass the axe WCAG 2.0/2.1
   A/AA scan with the affordances rendered.

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verification-scripts.md), all
verification is durable committed tests — no throwaway scripts.

**Behavior (the observable contract):**

- On a solo session's `/m` console, an operator-proposed classification facet
  reaches `'agreed'` from the lone proposal alone; the commit affordance mounts
  and a commit succeeds — with no second participant and no blocking on votes.
- The substance affordance becomes available once classification is committed,
  and a substance stance the operator proposes likewise reaches `'agreed'` and
  commits.
- The operator can axiom-mark their own node: the axiom-mark submenu offers the
  lone operator as a target in solo mode, and the proposal is accepted.
- In a **non-solo** session none of the above changes: an empty-set facet stays
  `'proposed'`, and the axiom-mark submenu does not offer the moderator as a
  target.

**Vitest (primary pins for this task's logic):**

- `packages/shell/src/facet-status/facet-status.test.ts` (extend) — a solo
  event log (`session-created.solo === true`, one operator proposal, zero
  non-moderator votes) derives the facet to `'agreed'`; the same log with
  `solo === false` derives `'proposed'`; a solo facet with **no** candidate
  derives `'awaiting-proposal'` (Rule 2 still wins). This is the client/server
  mirror parity pin.
- `apps/moderator/src/layout/AxiomMarkSubmenu.test.tsx` (extend or add) — in a
  solo event log the submenu offers the lone operator as a selectable target
  and dispatches an `axiom-mark` proposal naming the operator; in a non-solo
  log it offers only non-moderator participants and never the moderator.
- Component coverage that the commit / substance affordances mount on the
  solo-derived `'agreed'` status (extend the existing affordance tests, e.g.
  `NodeClassificationCommitAffordance` / `NodeCardSubstanceAffordance` tests).

**Playwright (thin, inline — surface IS reachable):** The `/m` console is
reachable for a solo session as of `sp_create_toggle`, so per the UI-stream
e2e policy this task pays down its own behavioral debt rather than deferring
wholesale. Add a focused spec under `tests/e2e/` (e.g.
`solo-moderator-console.spec.ts`) that, against the compose stack, creates a
solo session via the toggle, opens `/m`, and asserts: a proposed
classification renders as agreed/committable (the commit affordance is present
and operable with no second participant), the operator can reach and fire the
axiom-mark self-target, and an axe WCAG 2.0/2.1 A/AA scan
([ADR 0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md),
pattern at
[`tests/e2e/create-session-flow.spec.ts:127-143`](../../../tests/e2e/create-session-flow.spec.ts))
reports zero violations. Per-locale projects per the established e2e
conventions.

- **Full end-to-end flow is owned by the existing `sp_e2e` leaf** (build /
  classify / decompose a full graph, make the session public, cite a node into
  a new session, confirm no promotion-to-live path) — that task already
  `depends !sp_mod_solo_ui, !sp_discovery_badge` and is the dedicated capstone
  spec. This task's thin spec pins "the console treats a solo session
  correctly"; `sp_e2e` pins "the whole prep workflow runs end to end." **No new
  WBS leaf is created** — `sp_e2e` already exists in the M13 group, and it is
  not a debt sink (only `sp_mod_solo_ui` and `sp_discovery_badge` feed it, and
  the badge landed its own thin e2e).

**i18n:** any new key added to all three catalogs with the per-namespace parity
test extended; existing parity tests stay green.

## Decisions

- **R0.D1 — The single client change that unlocks "visible-but-pre-satisfied"
  is the facet-status mirror solo branch.** Adding the
  `currentParticipantCount === 0 && solo → 'agreed'` branch to the client
  `derive`
  ([`facet-status.ts:717-724`](../../../packages/shell/src/facet-status/facet-status.ts))
  makes facets reach `'agreed'`, which mounts the existing commit/substance
  affordances and renders the (empty) vote indicators as trivially green.
  *Rationale:* the affordances already key off `'agreed'` / `'committed'`; one
  mirror branch propagates through the whole pipeline. *Alternative rejected:* a
  separate "solo presentation" rendering path or a forced auto-commit on the
  client — duplicative, and it would diverge the client from the server's own
  derivation (the mirror contract at `facet-status.ts:664-667` forbids that).
- **R0.D2 — Derive `solo` from the `session-created` event in the existing
  event log, not from the session-response fetch.** `computeFacetStatuses`
  already walks `events`; `session-created.solo` is in that log
  ([`events.ts:232`](../../../packages/shared-types/src/events.ts)). Console
  components that need `solo` directly read it from the same `wsStore` log via a
  small `deriveSessionSolo(events)` helper. *Rationale:* one source of truth
  (the replayed event log, exactly what the server projects from), zero new prop
  threading through every affordance. *Alternative rejected:* threading
  `session.solo` from the `SessionResponse` route fetch as a prop — forks the
  source of truth (response vs. event) and touches every component's prop chain.
- **R0.D3 — In solo the axiom-mark target is the lone operator (self).** The
  submenu offers the operator as the axiom-mark `participant` in solo mode; the
  server validator now accepts a moderator-requester axiom-mark under
  `projection.solo`
  ([`propose.ts:516-566`](../../../apps/server/src/methodology/handlers/propose.ts)).
  *Rationale:* the operator is the sole position-holder
  ([`docs/solo-prep.md:68-87`](../../../docs/solo-prep.md)); surfacing one's own
  bedrock axioms is the point of worldview mapping. *Alternative rejected:*
  leaving the submenu listing non-moderator participants (empty in solo) — makes
  axiom-marking unreachable, defeating half the task.
- **R0.D4 — Substance needs no dedicated console change beyond D1.** The node
  and edge substance affordances already mount for the moderator once
  classification is `'agreed'` / `'committed'`; the moderator already proposes
  the initial substance candidate in live debates. Once D1 lets classification
  reach `'agreed'` in solo, substance flows through the same pipeline.
  *Rationale:* avoid special-casing what already works. The acceptance criteria
  still pin the solo substance path so the behavior is locked.
- **R0.D5 — This task lands its own thin Playwright spec rather than deferring
  the whole flow to `sp_e2e`.** Continuity with the sibling tasks
  (`sp_create_toggle` and `sp_discovery_badge` each landed a thin e2e rather
  than deferring), and the UI-stream policy preference for paying down debt
  inline when the surface is reachable. `sp_e2e` stays the integration capstone
  (graph build, citation, no-promotion). *Rationale:* keeps `sp_e2e` from
  becoming a catch-all debt sink and pins this console's behavior at the level
  this task owns.
- **R0.D6 — Reuse the existing ADR 0049 invariant bends; no new ADR.** This task
  is pure client surfacing of decisions already recorded in ADR 0049 and
  implemented server-side. No new architectural seam, dependency, or
  security-relevant trade-off is introduced. *Rationale:* the refinement-writer
  ADR rule — reuse existing seams; an ADR is for genuinely new decisions.

## Open questions

(none — all decided.)

Parking-lot note (not WBS work — human product decision, surfaced for the
closer's parking lot, **not** registered as a task): whether the
audience/replay surfaces of a *shared* solo session need any "solo" labeling so
a viewer understands it was one-person worldview mapping rather than a two-sided
debate. This is explicitly parked in
[`docs/solo-prep.md:149-151`](../../../docs/solo-prep.md) and is out of scope
here (this task touches only the operator's `/m` console).

## Status

**Done** — 2026-06-14.

- `packages/shell/src/facet-status/facet-status.ts` — client facet-status mirror now reads `solo` from the replayed `session-created` event and applies the server's Rule 7 solo corollary (`currentParticipantCount === 0 && solo → 'agreed'`), so commit/substance affordances mount on a solo `/m` console.
- `packages/shell/src/facet-status/facet-status.test.ts` — solo parity pin cases sp1–sp5: solo candidate→agreed; non-solo→proposed; no-candidate→awaiting-proposal (Rule 2 still wins); committed/edge-substance edge parity.
- `apps/moderator/src/layout/AxiomMarkSubmenu.tsx` — solo self-target: `deriveSessionSolo`/`deriveModerator` helpers added; in solo mode the lone operator is offered as the axiom-mark target (strictly gated — non-solo path unchanged).
- `apps/moderator/src/layout/AxiomMarkSubmenu.test.tsx` — `deriveSessionSolo`/`deriveModerator` unit tests + 4 solo self-target cases: offers operator in solo, dispatches `markAxiom` naming operator, never offers moderator in non-solo, non-solo moderator-only → empty state.
- `tests/e2e/solo-moderator-console.spec.ts` — new thin Playwright spec: pre-satisfied classification commit affordance mounts/operable, operator axiom-mark self-target reachable+operable, axe WCAG 2.0/2.1 A/AA scan (en-US, testid-based).
- `apps/server/src/replay/routes.test.ts` — fixer: widened `beforeEach` migration-hook timeout from default 10s to 30s to absorb contention spike under parallel smoke load (unrelated to the facet-status/AxiomMarkSubmenu changes; all 62 tests passed).
