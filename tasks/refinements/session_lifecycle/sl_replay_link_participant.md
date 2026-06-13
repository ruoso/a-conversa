# sl_replay_link_participant — Replay link on the participant surface

## TaskJuggler entry

`session_lifecycle.sl_live_replay_link.sl_replay_link_participant` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
71–75, under the `sl_live_replay_link` group at line 63). Back-link note on the
task:

> Same replay affordance on the debater tablet surface; authenticated-debater
> visibility per ADR 0045. Opens the replay without leaving the live session.

This is the second of the three sibling live-surface replay links
(`sl_replay_link_moderator` / `sl_replay_link_participant` /
`sl_replay_link_audience`). The moderator sibling shipped on 2026-06-13
([`sl_replay_link_moderator.md`](./sl_replay_link_moderator.md), commit
04407367); this task mirrors its contract on the debater tablet. It feeds the
lifecycle Playwright suite (`sl_e2e`, which `depends !sl_live_replay_link`,
`tasks/77-session-lifecycle.tji:98–103`) and the replay→audience return link
(`sl_replay_go_live`, which `depends !!sl_live_replay_link`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task with a shipped twin: one footer
affordance (an anchor styled like the existing footer affordances), one
cross-bundle href, the localized label/aria strings in three locales, a
component test, and a thin reachable-surface Playwright assertion. No new
backend, no new transport, no modal, no state change — the affordance is
read-only navigation to an already-shipped surface.

## Inherited dependencies

**Settled:**

- **`replay_test.replay_ui.replay_mode_audience_surface`** (the group's
  `depends`, `tasks/77-session-lifecycle.tji:64`) — the replay-mode variant of
  the audience surface, the **destination** this link targets. Shipped;
  refinement
  [`tasks/refinements/replay_test/replay_mode_audience_surface.md`](../replay_test/replay_mode_audience_surface.md);
  ADR [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md).
  The contract this link consumes (identical to the moderator sibling):
  - **Route:** `GET /a/replay/:sessionId` (locale-unprefixed) and
    `/a/:locale/replay/:sessionId` — mounted in the public audience bundle
    (`apps/audience/src/App.tsx:195–196`), rendered by
    `apps/audience/src/routes/AudienceReplayRoute.tsx`, replaying the persisted
    log into the shared `@a-conversa/graph-view` renderer (ADR 0039).
  - **Data + visibility:** the surface loads the saved log via
    `GET /sessions/:id/events` (authenticated; gated server-side by
    `canSeeSession` — host, participant incl. historical, or any public
    session). The privacy boundary lives at the server's data layer; the UI
    never decides visibility (ADR 0045, Decision). For the debater this is the
    **participant** arm of `canSeeSession` — a claimed debater of the session
    always passes for their own session, public or private (D3).
  - **Render position:** the surface renders at the log **head** (the whole
    session-so-far); scrub/seek/chapter navigation is the destination
    surface's own job per ADR 0043 (D4).

- **The root-app micro-frontend router** (ADR
  [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md)) — `apps/root`
  dispatches `/a/*` to the audience `SurfaceHost`. A same-origin anchor to
  `/a/replay/:id` reaches the audience bundle; the participant surface is a
  sibling bundle under `/p/*`, so the cross-surface jump is a real navigation,
  not a React-Router in-app `<Link>` (D1, D2).

- **`sl_replay_link_moderator`** (the shipped twin,
  [`sl_replay_link_moderator.md`](./sl_replay_link_moderator.md)) — established
  the anchor shape this task mirrors:
  `apps/moderator/src/layout/ReplayLinkAction.tsx` (an `<a>` with
  `href={/a/replay/${sessionId}}`, `target="_blank"`, `rel="noopener"`,
  localized `label` + `ariaLabel`), its component test, and the
  `moderator.replayLinkAction` catalog block. This task is the participant
  analogue, adapted to the participant footer rather than the moderator
  right-sidebar (D5) and to the participant's single-locale e2e convention
  (D6).

**Pending:** none — the destination surface, the router dispatch, and the
moderator twin are all on `main`.

## What this task is

Add a **"Replay"** affordance to the live participant operate surface
(`/p/sessions/:id`) that opens the session's replay surface
(`/a/replay/:sessionId`) **in a separate tab**, leaving the running operate
view (and its live WS connection) untouched. The affordance is a plain link —
no confirm, no modal, no state change: replay is a read-only view of the log.
It is available **while the debater is in the live session** (the `.tji` note:
*"Opens the replay without leaving the live session"*) so the debater can open
the replay to review the log-so-far on a second tab. The link's label and
accessible name are localized in en-US / pt-BR / es-419 (ADR 0024).

The affordance mounts in the **operate-route footer**
(`ParticipantOperateFooter`,
`apps/participant/src/layout/ParticipantOperateFooter.tsx:23–34`), the
debater's operate-only affordance row — joining the existing footer cluster
(status indicator on the left, structural-diagnostics toggle on the right) as
a sibling of the diagnostics affordance. It is an `<a>` (cross-bundle
navigation), not a `<button>` (no in-app flow to open), styled to match the
compact footer affordances rather than the moderator's full-width sidebar
buttons (D5).

## Why it needs to be done

Today the replay surface is reached **only** from the discovery list's started
rows and (since the moderator sibling shipped) from the moderator operate
console. A debater in a live session has no in-surface way to open the replay
and review the log-so-far on a second screen without leaving the operate view
and hunting back through the session list. The operator registered the three
live-surface replay links on 2026-06-13 (`tasks/77-session-lifecycle.tji:15–17`)
to close that gap for every live role. Downstream:

- `sl_e2e` (`session_lifecycle.sl_e2e`, `depends !sl_live_replay_link`) drives
  the full cross-surface flow — *"the replay link on each live surface
  (moderator/participant/audience) opens the replay"*
  (`tasks/77-session-lifecycle.tji:102`) — across the compose stack with both
  bundles loaded.
- `sl_replay_go_live` (`depends !!sl_live_replay_link`) adds the inverse return
  link from the replay surface back to the audience panel, completing the
  live↔replay round trip.

## Inputs / context

Real file paths with line numbers (verified against the shipped participant
operate surface and the moderator twin):

- **Mount point — the participant operate footer:**
  `apps/participant/src/layout/ParticipantOperateFooter.tsx:23–34` — the
  operate-route footer composition, a flex row with
  `justify-between` (line 28): `<ParticipantStatusIndicator />` on the left
  (line 30) and `<ParticipantDiagnosticsList sessionId={sessionId} />` on the
  right (line 31). The replay link joins the right cluster, beside the
  diagnostics toggle (D5). `sessionId` is already a prop of this composition
  (lines 19–24), threaded from the operate route.
- **Route + sessionId source:**
  `apps/participant/src/routes/OperateRoute.tsx:143–205` — the operate route.
  `id` is read from `useParams<{ id: string }>()` (line 144) and passed to the
  footer as `<ParticipantOperateFooter sessionId={id} />` (line 203). The
  footer renders **only** on the operate route; the lobby/invite routes use
  `footer={<ParticipantStatusIndicator />}` directly, so the replay link is
  operate-only — correct, since the log it replays exists only once the session
  has started (D5).
- **Anchor template (the shipped twin):**
  `apps/moderator/src/layout/ReplayLinkAction.tsx:43–57` — the moderator's
  replay anchor: `useTranslation()`, a stable `data-testid`,
  `href={/a/replay/${props.sessionId}}`, `target="_blank"`, `rel="noopener"`,
  `aria-label={t('moderator.replayLinkAction.ariaLabel')}`, label span
  `{t('moderator.replayLinkAction.label')}`. The participant component reuses
  this exact anchor semantics (href, target, rel, localized label/aria) and
  swaps the moderator namespace for `participant.replayLink.*` and the sidebar
  `LINK_CLASSES` (lines 35–36) for the footer affordance palette (D5).
- **Footer affordance styling reference:**
  `apps/participant/src/layout/ParticipantDiagnosticsList.tsx:104` — the
  diagnostics toggle's compact footer palette:
  `flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700`,
  with a focus-visible outline for the focus ring. The replay anchor matches
  this compact footer look so the footer reads as one consistent affordance row
  — **not** the moderator's full-width `bg-slate-100` sidebar palette, which
  belongs to a vertical sidebar group, not a 48px footer (D5).
- **The href the link must produce:** `/a/replay/${sessionId}`,
  locale-unprefixed — the exact string the moderator twin builds
  (`ReplayLinkAction.tsx:48`) and the discovery helper builds for started rows
  (`apps/root/src/discovery/seeReplayHref.ts:41`). That helper is **not reused**
  here (D2): it lives in another bundle (`apps/root`), is coupled to the
  discovery-row shape, and (today) gates on status — wrong for this call site.
  The participant app constructs the href directly, matching the twin.
- **Replay destination route:** `apps/audience/src/App.tsx:195–196`
  (`/replay/:sessionId` + `/:locale/replay/:sessionId`) →
  `apps/audience/src/routes/AudienceReplayRoute.tsx`. Reached cross-bundle via
  the root `/a/*` → audience `SurfaceHost` dispatch (ADR 0026).
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — participant
  strings live under the `participant.*` namespace (e.g.
  `participant.diagnostics`, `participant.statusIndicator`,
  `participant.lobby`). Add a new `participant.replayLink` block
  (`{ label, ariaLabel }`) in all three locales, modeled structurally on the
  moderator's `moderator.replayLinkAction` block.
- **Component-test model:**
  `apps/moderator/src/layout/ReplayLinkAction.test.tsx` (render + localized
  label/aria + `href`/`target`/`rel` assertions + i18n parity across all three
  locales) — the direct template for the participant component test, adapted to
  the `participant.replayLink` namespace.
- **e2e model + project:**
  `tests/e2e/participant-diagnostics-list.spec.ts` (reach the participant
  operate footer via `loginAs` + `createSession` + `seedWsStore`; asserts a
  footer affordance's seams; **single locale en-US** by convention) and
  `playwright.config.ts:434–458` (the `chromium-participant-skeleton` project,
  whose `testMatch` regex at lines 449–450 the participant e2e leaves
  successively widen) — the model for the thin reachable-surface spec (D6).
- **ADRs:**
  - [`0043`](../../../docs/adr/0043-client-side-replay-position-navigation-in-shell.md)
    — replay position navigation (scrub/seek) lives in `@a-conversa/shell` /
    the replay surface, not in any entry-point caller (D4).
  - [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)
    — replay visibility is enforced at the server data layer
    (`GET /sessions/:id/events`, `canSeeSession`); the UI never decides
    visibility. The claimed debater always passes the participant arm of
    `canSeeSession` for their own session — the link is always authorized and
    needs no client-side gate (D3).
  - [`0024`](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md) —
    required locales en-US/pt-BR/es-419, catalog-per-locale.
  - [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md) — `/a/*` →
    audience SurfaceHost dispatch; surfaces are sibling leaf bundles.
  - [`0039`](../../../docs/adr/0039-shared-read-only-graph-view-package.md) — the
    destination replays the log into the shared `@a-conversa/graph-view`
    renderer.
  - [`0040`](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)
    — automated axe coverage; a static anchor adds no overlay, so existing
    operate-route accessibility holds.

## Constraints / requirements

1. **The affordance lives on the participant operate surface**
   (`/p/sessions/:id`), mounted in the operate footer
   (`ParticipantOperateFooter.tsx:23–34`) as a sibling of the existing footer
   affordances (status indicator + diagnostics toggle), styled to match the
   compact footer affordances (D5). It is **not** added to the lobby or invite
   footers (no log exists pre-start).
2. **It is a link, not a button** — read-only navigation, **no confirm dialog**
   (replay changes no state; nothing to confirm). An `<a>` element with the
   compact footer affordance palette and a visible focus ring.
3. **It opens the replay in a separate tab and does not replace the running
   operate view** (the `.tji` note: *"Opens the replay without leaving the live
   session"*). Concretely: `target="_blank"` with `rel="noopener"` (or
   `noopener noreferrer`). Opening in the same tab would tear down the live
   operate WS connection (the participant's `trackSession`/`untrackSession`
   subscription, `OperateRoute.tsx:153–159`) — explicitly disallowed by the
   note (D1).
4. **The href is `/a/replay/${sessionId}`, locale-unprefixed** — built directly
   in the participant app, not via the discovery `seeReplayHref` helper (D2).
   The audience surface negotiates its own locale from the URL.
5. **The link is always present on the operate footer** — it is **not** gated
   on a client-side visibility check. The claimed debater always passes the
   participant arm of `canSeeSession` for their own session (public or
   private), and replay visibility is re-enforced at the destination's server
   data load (ADR 0045). The UI never decides visibility (D3).
6. **Localized in all three locales** (ADR 0024): the link label and its
   aria-label are added to `en-US.json`, `pt-BR.json`, and `es-419.json` under
   `participant.replayLink`. The aria-label should make the new-tab behavior
   discoverable to assistive tech (e.g. "Open this session's replay in a new
   tab"). These are plain UI chrome, **not** methodology vocabulary, so this
   task does **not** inherit the `frontend_i18n.i18n_methodology_glossary`
   glossary-review dependency (ADR 0024 scopes that gate to the
   statement-kind / edge-role / diagnostic vocabulary — same reasoning as the
   moderator twin).
7. **Accessible (consistent with ADR
   [0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)):**
   a standard anchor with an accessible name and a visible focus ring. Adding a
   static link introduces no new overlay, so the existing operate-route axe
   coverage continues to hold; the thin Playwright spec (D6) includes an axe
   scan over the operate footer with the link present, at zero marginal
   complexity.

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component behavior is pinned with Vitest + Testing-Library role
queries per the established participant-UI convention; the user-visible
reachable surface and the axe gate are pinned with Playwright per **ADR 0008** /
**ADR 0040**.

1. **Component tests (Vitest + RTL)** for the replay link (a new
   `apps/participant/src/layout/ParticipantReplayLink.test.tsx`, modeled on
   `apps/moderator/src/layout/ReplayLinkAction.test.tsx`):
   - the link renders with its **localized label** and **localized aria-label**
     (resolved from the real catalogs), and is keyboard-focusable (it is a real
     `<a href>`, exposed with role `link`);
   - its `href` is exactly `/a/replay/${sessionId}` for the rendered
     `sessionId` (locale-unprefixed);
   - it carries `target="_blank"` and a `rel` containing `noopener` (the
     new-tab + does-not-replace-operate contract, requirement #3);
   - **i18n parity:** the `participant.replayLink` keys resolve in all three
     locales (focused key-presence/parity assertion mirroring the moderator
     twin's component test).
2. **Localization completeness:** the new `participant.replayLink.{label,
   ariaLabel}` keys exist in **all three** catalogs (`en-US`, `pt-BR`,
   `es-419`) with no missing keys.
3. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/participant-replay-link.spec.ts`, modeled on
   `participant-diagnostics-list.spec.ts`): log in, create a session, reach the
   participant operate route, and assert the **Replay link is present** in the
   operate footer with its localized label, its `href` ends with
   `/a/replay/<sessionId>`, and it carries `target="_blank"`. Run an **axe
   scan** (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040)
   over the operate view with the link present. **Single locale en-US** per the
   participant e2e convention (cross-locale text is pinned at the catalog-parity
   + component layers — the same rationale
   `participant-diagnostics-list.spec.ts:30–34` records); the spec is **added
   by widening the existing `chromium-participant-skeleton` `testMatch` regex**
   (`playwright.config.ts:449–450`) to accept
   `participant-replay-link.spec.ts`, **no new per-locale project** (D6 —
   deliberate divergence from the moderator twin, which used per-locale
   projects). The spec **asserts the link's presence and destination from the
   operate route**; it does **not** follow the link across the bundle boundary —
   the cross-bundle "the link opens the replay and the replayed graph renders"
   assertion is owned by `sl_e2e` (criterion 4). This spec is **not** deferred:
   the operate footer renders the link and the claimed debater always retains
   visibility, so the surface is reachable — per the UI-stream e2e policy a thin
   inline presence/affordance spec is the right call, not full deferral.
4. **The full cross-surface "opens the replay" flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_live_replay_link`). Its `.tji` note already enumerates *"the
   replay link on each live surface (moderator/participant/audience) opens the
   replay"* (`tasks/77-session-lifecycle.tji:102`) — the cross-bundle navigation
   that lands the replay surface and renders the replayed graph, which this
   single-bundle task cannot observe in isolation. **No new deferral debt to
   register** — `sl_e2e` already exists and already names this scenario; this
   refinement only narrows what stays local (link presence + href + target + axe
   on the operate route) versus what `sl_e2e` owns (the cross-bundle landing).
5. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the affordance is a link that opens a new tab, not a button with a
  modal.** Replay is read-only navigation to an already-shipped surface;
  nothing about it changes state, so (unlike the diagnostics focus actions or
  any state-changing affordance) there is nothing to confirm. The `.tji` note
  requires it open without leaving the live session — so it is an `<a>` with
  `target="_blank"` `rel="noopener"`. Opening in the same tab would unmount the
  operate route and drop its live WS subscription
  (`OperateRoute.tsx:153–159`), which the note forbids. **Alternative
  rejected:** a button that does in-app navigation (React-Router `<Link>` /
  `navigate`) — it cannot reach the audience bundle (a sibling leaf surface
  under `/a/*`, not in the participant app's router), and even a full same-tab
  navigation would tear down operate. A new tab is the only shape that
  satisfies "without leaving the live session." (Mirrors the moderator twin's
  D1.)

- **D2 — construct the href directly as `/a/replay/${sessionId}`; do not reuse
  `seeReplayHref`.** The discovery helper
  (`apps/root/src/discovery/seeReplayHref.ts`) lives in the `apps/root` bundle,
  is coupled to the discovery-row shape, and is gated by row status — none of
  which fits a live-surface link in the participant bundle (ADR 0026/0039). The
  href is a trivial same-origin string; building it inline in the participant
  app is correct and matches the moderator twin and the per-bundle "each surface
  owns its own cross-surface URLs" precedent. **Alternative rejected:** lifting a
  shared `replayHref(sessionId)` helper into `@a-conversa/shell` now — still
  premature (the moderator twin's D2 reached the same conclusion). If the three
  live-surface links plus discovery later converge on identical ungated
  construction, promoting a one-line shell helper is the natural follow-on, not
  required now.

- **D3 — no client-side visibility gate; the link is unconditionally present on
  the operate footer.** ADR 0045 puts the replay privacy boundary at the
  server's data layer (`GET /sessions/:id/events`, gated by `canSeeSession`)
  and is explicit that "the UI never decides visibility." A claimed debater is
  a participant of the session, so the participant arm of `canSeeSession` always
  passes for their own session — public or private — exactly as the `.tji` note
  states ("authenticated-debater visibility per ADR 0045"). Replicating any
  visibility predicate on the participant client would duplicate server logic
  the UI must not own and could only ever produce a false-negative that hides a
  link the debater is entitled to. **Alternative rejected:** gating the link on
  session privacy or a client-derived visibility check — the destination surface
  re-enforces visibility at its own server data load, so a client gate is both
  redundant and a regression risk.

- **D4 — the link only provides the entry point; scrubbing the log-so-far is the
  destination's job (ADR 0043).** The replay surface renders at the log head and
  owns scrub/seek/chapter navigation via `@a-conversa/shell`'s position-
  navigation primitives. This task adds the link; the destination already does
  the scrubbing. **Alternative rejected:** deep-linking to a specific position
  (`?position=N`) — the debater wants the whole log-so-far, the surface defaults
  to head, and per-position deep-linking is the downstream playback leaves'
  concern. (Mirrors the moderator twin's D4.)

- **D5 — mount the link in the operate footer (`ParticipantOperateFooter`),
  styled like the compact footer affordances — NOT the moderator's full-width
  sidebar palette.** The participant has no right-sidebar action group; its
  operate-only affordance zone is the footer
  (`ParticipantOperateFooter.tsx:23–34`), where the diagnostics toggle already
  lives. The replay link joins the footer's right cluster as a sibling of the
  diagnostics toggle, reusing the compact bordered palette
  (`ParticipantDiagnosticsList.tsx:104`: `rounded border border-slate-300
  bg-white px-2 py-1 text-sm` + focus-visible outline) so the footer reads as
  one consistent affordance row. The link is operate-only (the footer renders
  only on the operate route); the lobby/invite routes keep their plain
  status-indicator footer untouched, which is correct because no log exists
  pre-start. **Alternatives rejected:** (a) copying the moderator's full-width
  `bg-slate-100` sidebar `LINK_CLASSES` — that palette is sized for a vertical
  sidebar pane, not a 48px footer, and would look foreign in the footer row;
  (b) adding a participant right-sidebar to host action buttons — a large new
  layout surface for a single link, when the footer is the established operate
  affordance home; (c) putting the link in the shared `ParticipantChrome`
  header — the header is read-only identity chrome reused by every route, and a
  replay link there would wrongly appear on lobby/invite where no log exists.

- **D6 — thin inline Playwright spec (presence + href + target + axe) in a
  single en-US project via `testMatch` widen; the cross-bundle "opens the
  replay" flow is owned by the existing `sl_e2e`.** The operate footer renders
  the link and the claimed debater is always authorized, so the surface is
  reachable — full deferral is not the sanctioned path (UI-stream e2e policy).
  The anchor's full single-bundle contract (localized label, `/a/replay/:id`
  href, `target="_blank"`, focus, axe) is pinned here. **The participant e2e
  convention is single-locale en-US**, with cross-locale chrome pinned at the
  catalog-parity + component layers — the rationale
  `participant-diagnostics-list.spec.ts:30–34` records and the
  `chromium-participant-skeleton` project encodes (single `locale: 'en-US'`,
  `playwright.config.ts:452–457`). So this task **widens the existing
  `chromium-participant-skeleton` `testMatch` regex** to accept
  `participant-replay-link.spec.ts` rather than adding three per-locale
  projects. **This is a deliberate divergence from the moderator twin**
  (`sl_replay_link_moderator` added per-locale `chromium-replay-link-<locale>`
  projects): the moderator suite runs its UI specs per-locale, the participant
  suite does not, and each task follows its own surface's established e2e
  convention rather than importing the sibling's. The one thing a single-bundle
  test cannot do — follow the link across the `/p`→`/a` bundle boundary and
  assert the replayed graph renders — is owned by `sl_e2e`, the pre-planned,
  budgeted (1.5d) lifecycle e2e task whose `.tji` note **already enumerates**
  exactly that for all three live surfaces together
  (`tasks/77-session-lifecycle.tji:102`). **No new deferral debt is
  registered.**

- **D7 — no new ADR.** This task composes existing seams only: the moderator
  twin's anchor shape (`ReplayLinkAction`), the participant operate-footer
  affordance pattern and its compact Tailwind palette
  (`ParticipantDiagnosticsList`), the cross-bundle `/a/*` SurfaceHost dispatch
  (ADR 0026), the shipped replay surface + its server-side visibility gate
  (ADR 0045), the head-render + destination-owned scrubbing model (ADR 0043),
  and the i18n catalog recipe (ADR 0024). It introduces no new dependency, no
  new transport, and no new architectural seam — a single static, localized
  anchor. The amendment pass that folds the live↔replay cross-links into
  `DESIGN.md` / `docs/architecture.md` / `docs/participant-ui.md` is owned by
  `sl_docs` (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- Added `apps/participant/src/layout/ParticipantReplayLink.tsx` — the `<a>` replay affordance with `/a/replay/${sessionId}` href, `target="_blank"` `rel="noopener"`, compact footer palette matching `ParticipantDiagnosticsList`, and localized label/aria-label from `participant.replayLink.*`.
- Added `apps/participant/src/layout/ParticipantReplayLink.test.tsx` — Vitest/RTL tests covering render, href, target, rel, focus, aria-label, and i18n parity across all three locales.
- Added `tests/e2e/participant-replay-link.spec.ts` — thin Playwright spec (en-US) asserting link presence, href, target on the operate footer, plus axe WCAG A/AA scan.
- Edited `apps/participant/src/layout/ParticipantOperateFooter.tsx` — mounts `<ParticipantReplayLink>` in the right cluster beside the diagnostics toggle.
- Edited `packages/i18n-catalogs/src/catalogs/en-US.json`, `pt-BR.json`, `es-419.json` — added `participant.replayLink.{label,ariaLabel}` block in all three locales.
- Edited `playwright.config.ts` — widened `chromium-participant-skeleton` `testMatch` to accept `participant-replay-link.spec.ts` (no new per-locale project — single en-US convention per D6).
- No tech-debt registered: `sl_e2e` already exists in the WBS and already enumerates the cross-bundle "opens the replay" flow for all three live surfaces.
