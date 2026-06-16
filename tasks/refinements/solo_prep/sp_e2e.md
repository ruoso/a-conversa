# sp_e2e — Playwright e2e: solo prep flow

## TaskJuggler entry

`task sp_e2e "Playwright e2e: solo prep flow"` in
[`tasks/78-solo-prep.tji:78-83`](../../78-solo-prep.tji). Back-link note:

> Against the compose stack: create a solo session via the toggle,
> build/classify/decompose a graph and mark an axiom with everything
> committing without a second participant; make the session public and cite a
> node into a new session; confirm there is no promotion-to-live path. Per-locale
> projects + axe per the established e2e conventions.

Milestone: `m_solo_prep` (M13) in
[`tasks/99-milestones.tji`](../../99-milestones.tji). This is the **capstone**
of the solo-prep group — the last leaf before `sp_docs`.

## Effort estimate

1.5d (from the `.tji`).

## Inherited dependencies

`depends !sp_mod_solo_ui, !sp_discovery_badge`.

**Settled — and this task is the explicit owner of the deferred end-to-end
coverage.** Every predecessor in the solo-prep group landed thin, surface-local
e2e (or none) and named `sp_e2e` as the leaf that pins the *whole* prep
workflow. The inherited debt, collected:

- **`sp_session_solo_flag`** (transitive) — deferred its user-visible Playwright
  coverage here: "*existing WBS leaves carry the user-visible Playwright
  coverage when the surface becomes reachable: `sp_create_toggle` … and
  `sp_e2e` (the end-to-end solo flow: create-via-toggle → build/classify/
  mark-axiom → auto-commit → share → cite). No new WBS leaf is created.*"
  The `solo` boolean is on the `sessions` row, on the `session-created` event
  payload, and on `SessionResponse` / `MySessionResponse` (not on
  `PublicSessionResponse`). See
  [`sp_session_solo_flag.md`](sp_session_solo_flag.md).
- **`sp_agreement_satisfied`** — deferred its user-visible Playwright coverage
  here: "*`sp_e2e` (the end-to-end solo flow: create-via-toggle →
  build/classify → auto-commit → share → cite)*". The server commit gates are
  vacuously satisfied for a party of one
  ([`apps/server/src/methodology/handlers/commit.ts:224-237,299-307`](../../../apps/server/src/methodology/handlers/commit.ts))
  and the projection derives `'agreed'` for the lone proposal
  ([`apps/server/src/projection/facet-status.ts:248-256`](../../../apps/server/src/projection/facet-status.ts)).
  See [`sp_agreement_satisfied.md`](sp_agreement_satisfied.md).
- **`sp_operator_position_acts`** — the `moderator` requester may propose
  axiom-mark only when `projection.solo`
  ([`apps/server/src/methodology/handlers/propose.ts`](../../../apps/server/src/methodology/handlers/propose.ts),
  rejection reason `'moderator-cannot-hold-position'`). See
  [`sp_operator_position_acts.md`](sp_operator_position_acts.md).
- **`sp_create_toggle`** — landed the thin "*toggle is present and operable on
  `/m/sessions/new`*" spec + axe, and deferred the **deep solo behavior** here:
  "*that a solo-created session actually auto-commits, exposes operator position
  acts, and renders the pre-satisfied console … belongs to the existing `sp_e2e`
  leaf (full compose-stack solo flow: create-via-toggle → build/classify →
  mark axiom → auto-commit → share → cite)*". Toggle test-id
  `create-session-solo-toggle`. See [`sp_create_toggle.md`](sp_create_toggle.md).
- **`sp_mod_solo_ui`** — landed the thin
  [`tests/e2e/solo-moderator-console.spec.ts`](../../../tests/e2e/solo-moderator-console.spec.ts)
  (pre-satisfied commit affordance + axiom-mark self-target + axe, **seeded
  client-side, stopping at affordance-mounted**) and deferred the full flow
  here: "*Full end-to-end flow is owned by the existing `sp_e2e` leaf (build /
  classify / decompose a full graph, make the session public, cite a node into
  a new session, confirm no promotion-to-live path) — that task already
  `depends !sp_mod_solo_ui, !sp_discovery_badge` and is the dedicated capstone
  spec.*" Its spec explicitly **does not** drive the real server propose/commit
  round-trip (the seeded node is client-only); that is this task's job. See
  [`sp_mod_solo_ui.md`](sp_mod_solo_ui.md).
- **`sp_discovery_badge`** — landed a thin My Sessions badge spec
  (`solo-session-badge`); `sp_e2e` "*still owns the broader create-via-toggle →
  build → auto-commit → share → cite flow — it need not re-assert the badge, but
  may.*" See [`sp_discovery_badge.md`](sp_discovery_badge.md).

**Pending:** none. All five predecessors are `complete 100`; the server seams,
the toggle, the console treatment, and the badge all exist. This task adds no
new product code — it is a spec.

## What this task is

A single capstone Playwright spec, run against the compose stack, that drives
the entire solo-prep workflow through one coherent user journey and proves the
solo session behaves as designed *without a second participant*:

1. **Create via the toggle** — drive the New Session form at `/m/sessions/new`,
   tick "Just me — solo prep" (`create-session-solo-toggle`), submit.
2. **Build / classify / decompose a graph through real proposals** — capture a
   node on the operate canvas (`capture-text-input-textarea` →
   `propose-action-button`), classify it, decompose it — each gesture firing a
   real WS `propose` envelope that hits the server (the
   `moderator-real-capture-flow.spec.ts` pattern, **not** `seedWsStore`).
3. **Mark an axiom** via the node context menu → axiom-mark submenu → the lone
   operator as self-target (`axiom-mark-submenu-participant-<operatorUserId>`).
4. **Everything commits without a second participant** — the per-facet commit
   affordances are operable and committing succeeds with no votes from anyone
   else (the satisfied-by-construction agreement rule, surfaced end-to-end).
5. **Make the session public** via `PATCH /api/sessions/:id/privacy`.
6. **Cite a node into a new session** via `POST /api/sessions/:id/include`,
   asserting the cited node lands in the destination **starting fresh**.
7. **Confirm there is no promotion-to-live path** — assert the absence of any
   "promote / go live with debaters / convert" affordance in the solo console.

## Why it needs to be done

The solo-prep group reuses the whole session machinery behind a single `solo`
flag. Each behavioral change landed with surface-local coverage — server-suite
Cucumber/Vitest for the engine and projection, thin Playwright for the toggle,
console, and badge — but no spec yet exercises the *seam they all meet at*: a
real user creating a solo session and carrying a graph from capture to commit to
citation with nobody else in the room. The thin console spec
([`solo-moderator-console.spec.ts:40-45`](../../../tests/e2e/solo-moderator-console.spec.ts))
deliberately stops at "affordance mounted" because its seeded node never reaches
the server, so a regression in the *real* solo commit round-trip (propose →
server vacuous-agreement gate → commit → broadcast → render) would leave every
existing spec green while a solo user stares at a facet that never commits. This
spec closes that gap and discharges the deferred-e2e debt named by all five
predecessors. It also gates `sp_docs`, which promotes `docs/solo-prep.md` from
planning to shipped.

## Inputs / context

**Design (verbatim, the steps this spec must honor):**

- [`docs/solo-prep.md:38-41`](../../../docs/solo-prep.md) — "*A prep session is
  **private by default and sharable** … The owner may flip it public, at which
  point it appears on the public list once started.*"
- [`docs/solo-prep.md:42-48`](../../../docs/solo-prep.md) — "*A public prep
  session's nodes are citable into new sessions exactly like any public
  session's nodes. Citation binds no one — a referenced node **starts fresh** in
  the new session … so citing prep work does not smuggle prep stances into a
  real debate.*"
- [`docs/solo-prep.md:120-127`](../../../docs/solo-prep.md) — "*A prep session is
  not converted into a multi-participant live debate in v1 — there is no 'open
  this prep up to real debaters' path. Note this is promotion, not citation.*"

**Spec models (existing e2e to mirror):**

- [`tests/e2e/moderator-real-capture-flow.spec.ts`](../../../tests/e2e/moderator-real-capture-flow.spec.ts)
  — the canonical **real** wording → propose → server-broadcast → canvas-render
  chain with no `seedWsStore` short-circuit. `capture-text-input-textarea`
  (line 100), `propose-action-button` (line 109), assert by
  `[data-testid^="statement-node-wording-"]` with `hasText` (lines 118-121).
  Reaches `/operate` by same-origin `POST /api/sessions` + direct navigation
  (lines 71-89). Per ADR 0027/0030, `propose` emits `node-created` +
  `entity-included` + `proposal` events server-side at propose-time.
- [`tests/e2e/solo-moderator-console.spec.ts`](../../../tests/e2e/solo-moderator-console.spec.ts)
  — the solo console affordances: create via `POST /api/sessions` with
  `solo: true` (lines 80-90), the axiom-mark context-menu walk
  (`graph-context-menu` → `graph-context-menu-item-axiom-mark` →
  `axiom-mark-submenu` → `axiom-mark-submenu-participant-<userId>`, lines
  180-199), and the axe pattern (lines 216-218).
- [`tests/e2e/create-session-flow.spec.ts:54-143`](../../../tests/e2e/create-session-flow.spec.ts)
  — driving the New Session **form**: `route-create-session`,
  `create-session-topic-input`, `create-session-submit`, then
  `waitForURL(/\/m\/sessions\/[0-9a-f-]+\/invite$/)`. The solo toggle
  `create-session-solo-toggle` was added here by `sp_create_toggle`.

**Server seams the cross-session steps drive (no UI exists for these — see
Decision D2):**

- `PATCH /api/sessions/:id/privacy`
  ([`apps/server/src/sessions/routes.ts:3204-3369`](../../../apps/server/src/sessions/routes.ts))
  — host-only, `{ privacy: 'public' | 'private' }`, 409 if the session is ended,
  idempotent.
- `POST /api/sessions/:id/include`
  ([`apps/server/src/sessions/routes.ts:4448-4525`](../../../apps/server/src/sessions/routes.ts))
  — `{ entityKind: 'node' | 'edge' | 'annotation', entityId }`; emits an
  `entity-included` event to the destination session
  ([`docs/data-model.md:240`](../../../docs/data-model.md)). It **validates the
  cited entity exists and is referenceable server-side** via `canReference`
  ([`apps/server/src/sessions/references.ts:92-97`](../../../apps/server/src/sessions/references.ts);
  403 `entity-not-referenceable` otherwise) — which is *why* the graph must be
  built through real proposals, not `seedWsStore` (Decision D1).

**Conventions / fixtures:**

- [`playwright.config.ts`](../../../playwright.config.ts) — per-locale projects
  pre-seed the `aconversa_locale` cookie before the SPA loads (the
  `chromium-<locale>` / `chromium-end-session-<locale>` projects, e.g. lines
  142-157, 368-379). `SUPPORTED_LOCALES` = `en-US`, `pt-BR`, `es-419`.
- [`tests/e2e/fixtures/auth.ts`](../../../tests/e2e/fixtures/auth.ts) —
  `loginAs(page, { username })` returns the real `{ userId, screenName }`.
- [`tests/e2e/fixtures/no-scrollbars.ts`](../../../tests/e2e/fixtures/no-scrollbars.ts)
  — the `test` / `expect` wrapper every spec imports.
- `AxeBuilder({ page }).withTags(WCAG_AA_TAGS)` per ADR 0040 (tags
  `['wcag2a','wcag2aa','wcag21a','wcag21aa']`).
- Run targets: `make test:e2e` (against an up stack) / `make test:e2e:compose`
  (down-v → up → run → down-v) — [`Makefile:107-120`](../../../Makefile),
  [`docs/dev-environment.md:139-167`](../../../docs/dev-environment.md). Compose
  e2e needs `dangerouslyDisableSandbox`.

**ADRs:** 0008 (Playwright e2e), 0021 (event envelope), 0022 (no throwaway
verifications), 0024 (frontend i18n), 0027 (propose emits entity events), 0030
(capture wording-only), 0040 (axe), 0049 (solo-prep party-of-one agreement +
operator position).

## Constraints / requirements

- **Real server round-trip for the graph.** The build/classify/decompose/
  axiom-mark steps MUST fire real WS `propose` envelopes against the compose
  stack (the `moderator-real-capture-flow.spec.ts` pattern). `seedWsStore` is
  forbidden for these steps: it is client-only, so (a) it never exercises the
  solo commit gate server-side and (b) the cited node would not exist in
  `session_nodes`, failing `canReference`. The seeded-store path remains
  legitimate only for the *console-rendering* assertions already owned by
  `sp_mod_solo_ui`.
- **No second participant.** The spec MUST NOT seed or self-claim any debater.
  The whole point is that classification/wording/structural facets reach
  `'agreed'` and commit from the lone operator's action alone. Asserting a
  commit succeeds with exactly one participant in the room is the core proof.
- **Operator is the position-holder.** The axiom-mark target MUST be the lone
  operator themselves (`axiom-mark-submenu-participant-<operatorUserId>`); the
  empty-state (`axiom-mark-submenu-empty`) MUST NOT appear.
- **Citation starts fresh.** After `include`, the cited node MUST be observable
  in the destination session **without** carrying its prep classification /
  axiom / substance stances — the destination re-engages from scratch. This pins
  "citation binds no one."
- **No promotion affordance.** Assert the *absence* of any promote / go-live /
  convert-to-debate control in the solo operate console (a negative assertion is
  valid here — the design forbids the path and no code implements it).
- **Locale + axe per established conventions.** The user-visible UI portion runs
  under per-locale projects (`en-US`, `pt-BR`, `es-419`) with an axe WCAG
  2.0/2.1 A/AA scan reporting zero violations on the solo operate console with
  the committed graph rendered. See Decision D3 for the locale-scoping split.
- **No new i18n keys.** This task adds a spec only; every localized string it
  touches was added by `sp_create_toggle` / `sp_discovery_badge` /
  `sp_mod_solo_ui`. If the spec needs catalog strings it uses the
  [`tests/e2e/fixtures/locales.ts`](../../../tests/e2e/fixtures/locales.ts)
  lookup helper rather than hard-coding text.
- **File:** `tests/e2e/solo-prep-flow.spec.ts` (naming consistent with
  `create-session-flow.spec.ts` / `full-session-walkthrough.spec.ts`).
- **ADR 0022:** no mocks, no test-only branches — the spec pins real,
  user-observable behavior against the live stack.

## Acceptance criteria

**This is the deferred-e2e owner: the surface is reachable, so coverage is in
scope and is NOT deferred onward.** A new
[`tests/e2e/solo-prep-flow.spec.ts`](../../../tests/e2e/solo-prep-flow.spec.ts)
lands and is green under `make test:e2e:compose`, asserting, in one journey:

1. **Create via toggle.** Driving `/m/sessions/new`, ticking
   `create-session-solo-toggle`, and submitting creates a session whose
   `session-created` event carries `solo: true` (observable via the operate
   route loading the solo console treatment).
2. **Real graph build commits with one participant.** A captured node
   (`capture-text-input-textarea` → `propose-action-button`) renders on the
   canvas from the *server* round-trip (assert by
   `[data-testid^="statement-node-wording-"]` `hasText`), is classified, and the
   per-facet commit affordance
   (`node-classification-commit-affordance-button-<nodeId>`) is operable and,
   when committed, lands — with no second participant and no other votes. At
   least one decompose/structural facet is exercised the same way.
3. **Operator axiom-mark.** The node context menu →
   `graph-context-menu-item-axiom-mark` → `axiom-mark-submenu` offers the lone
   operator as self-target (`axiom-mark-submenu-participant-<operatorUserId>`,
   not `axiom-mark-submenu-empty`), and firing it commits the axiom facet.
4. **Make public.** `PATCH /api/sessions/:id/privacy { privacy: 'public' }`
   returns 200 and the session reads back public.
5. **Cite into a new session, fresh.** A second session is created; a real node
   from the (now public) solo session is cited via
   `POST /api/sessions/:id/include` (200, `entity-included` emitted); the cited
   node is observable in the destination **without** its prep facet stances.
6. **No promotion path.** No promote / go-live / convert affordance is present
   in the solo operate console (negative assertion).
7. **Axe + locale.** Per Decision D3: the UI journey (steps 1-3, no-promotion
   assertion) runs under per-locale projects (`en-US`, `pt-BR`, `es-419`) with a
   zero-violation WCAG 2.0/2.1 A/AA axe scan on the operate console; the
   API-driven make-public + cite + start-fresh assertions (steps 4-5) run once,
   locale-agnostic.

**Cucumber?** No new Cucumber scenario — the wire/projector behavior this spec
relies on (vacuous solo agreement gate, solo-gated moderator axiom-mark, the
`entity-included` round-trip, privacy toggle) is already pinned at the
system-seam by the predecessor refinements' Cucumber/Vitest coverage. This task
is purely the user-journey e2e the UI-stream policy assigns to it.

**No new WBS leaf is created.** This is the terminal e2e leaf of the solo-prep
group; it discharges debt rather than deferring it.

## Decisions

**D1 — Build the graph through real proposals, not `seedWsStore`.**
*Chosen:* drive the operate canvas's real capture/classify/decompose gestures so
each fires a server-bound WS `propose` envelope (the
`moderator-real-capture-flow.spec.ts` pattern). *Rejected:* the `seedWsStore`
client-only seam used by `solo-moderator-console.spec.ts`. *Rationale:* two hard
reasons, not preference. (a) The capstone's whole reason for existing is to
prove the solo commit gate fires *server-side* end-to-end — a client-only seed
bypasses the very gate under test. (b) `POST /api/sessions/:id/include`
validates the cited entity exists in `session_nodes` via `canReference`
([`references.ts:92-97`](../../../apps/server/src/sessions/references.ts)); a
client-only node would 403 with `entity-not-referenceable`. The thin console
spec was explicit that it stops short here precisely because "*the seeded node
does not exist server-side … the full prep workflow is `sp_e2e`*"
([`solo-moderator-console.spec.ts:40-45`](../../../tests/e2e/solo-moderator-console.spec.ts)).

**D2 — Make-public and cite are driven via their HTTP endpoints, not UI.**
*Chosen:* `page.request.patch('/api/sessions/:id/privacy', …)` and
`page.request.post('/api/sessions/:id/include', …)`, mirroring how
`solo-moderator-console.spec.ts` and `moderator-real-capture-flow.spec.ts`
already create sessions via `page.request.post('/api/sessions')`. *Rejected:*
driving a UI affordance. *Rationale:* **no moderator-UI affordance exists today
for either action** — privacy is read-only after creation
([`InviteParticipants.tsx`](../../../apps/moderator/src/routes/InviteParticipants.tsx)
shows it as a display-only span) and there is no cite/include control in the
console. Both backend endpoints are shipped and tested. These are *general,
non-solo-specific* moderator-UI gaps (a post-creation privacy toggle and a
citation UI), not solo-prep work, so creating solo-prep WBS leaves for them
would mis-scope the milestone. They are surfaced for the parking lot in the
return summary instead. Driving the endpoints directly fully exercises the
solo-prep *behavior* the capstone is responsible for (public prep stays citable;
cited nodes start fresh) at the system seam, which is what matters for M13.

**D3 — Per-locale projects wrap only the UI journey; the API steps run once.**
*Chosen:* register the spec under `chromium-<locale>` projects for the
create→build→axiom-mark→no-promotion→axe portion (the locale cookie seeded as in
`moderator-end-session.spec.ts`); run the make-public + cite + start-fresh
assertions in a single locale-agnostic pass. *Rejected:* triplicating the entire
heavy journey including the API-only cross-session steps. *Rationale:* the WBS
note asks for "per-locale projects + axe per the established e2e conventions,"
and the localized surface here is the operate console; running the axe scan and
the rendered-affordance assertions per locale matches the `end-session`
precedent. The make-public/cite steps assert *server behavior and entity
identity*, carry no localized strings, and triplicating them buys no i18n signal
while tripling wall-clock — the established convention itself scopes per-locale
projects narrowly to the specs whose strings vary
([`playwright.config.ts:142-157`](../../../playwright.config.ts)).

**D4 — Cite into a second session owned by the same operator.**
*Chosen:* the operator creates the destination session and cites the public solo
node into it. *Rejected:* citing as a different authenticated user to prove
"public makes it citable by strangers." *Rationale:* the include handler
requires the caller to be a participant of the destination and the source to be
*visible* to the caller; the operator (host of both) satisfies this, and the
make-public step still asserts the public flip succeeds. Whether an *arbitrary*
user can cite a public node is a generic cross-session-reference-permission
concern already covered by the reference/visibility tests
([`references.ts`](../../../apps/server/src/sessions/references.ts)), not a
solo-prep-specific behavior — so the simpler single-operator path is sufficient
for this capstone. The implementer may add a second-user citation if cheap, but
it is not required.

**D5 — No new ADR.** Every decision above reuses existing seams (the e2e
conventions, the shipped privacy/include endpoints, the established
real-capture and per-locale patterns) and the architectural choices are already
recorded — ADR 0049 (solo agreement + operator position), 0008/0040/0024 (e2e
stack), 0027/0030 (propose/capture). Nothing here introduces a new dependency,
seam, or security trade-off, so no ADR is warranted.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-15.

- `tests/e2e/solo-prep-flow.spec.ts` (new) — capstone Playwright spec: create via toggle → real server propose round-trips (capture/classify/decompose) → vacuous-agreement commit with zero votes → operator axiom-mark self-target → no-promotion assertion → per-locale axe scan; make-public + cite-into-new-session + start-fresh observed once on en-US.
- `playwright.config.ts` — added `chromium-solo-prep-en-US`, `chromium-solo-prep-pt-BR`, `chromium-solo-prep-es-419` per-locale projects for the UI portion of the spec.
- `apps/server/src/events/materialize.ts` (new) — `materializeEntityRow` helper materializes `nodes` + `session_nodes` join rows inside the propose transaction so natively-created nodes become cross-session-referenceable by `canReferenceNode` (closing the pre-existing write-path gap: propose had only appended events, never written those tables).
- `apps/server/src/ws/handlers/propose.ts` — calls `materializeEntityRow` after each `appendSessionEvent` inside the propose loop (same transaction), resolving the `entity-not-referenceable` 403 the cite step was hitting.
- `apps/moderator/src/graph/GraphCanvasPane.tsx` — added `nodesFocusable={false}` to `<ReactFlow>` to eliminate axe `nested-interactive` violations (React Flow's default `role="button"` wrapper conflicted with our inner focusable node cards and native buttons).
- Tech-debt registered: `xsession_inclusion_render_loader` (destination-side cross-session node rendering on the operate console — `replay.ts` projector has no loader to synthesize a borrowed `node-created` ahead of `entity-included`), `xsession_native_edge_annotation_materialization` (same materialization shape as the node fix, applied to `session_edges`/`session_annotations` and their parent tables); both wired to `m_solo_prep`.
