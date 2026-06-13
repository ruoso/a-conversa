# sl_replay_link_moderator — Replay link on the moderator surface

## TaskJuggler entry

`session_lifecycle.sl_live_replay_link.sl_replay_link_moderator` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
65–69, under the `sl_live_replay_link` group at line 63). Back-link note on
the task:

> Add a "replay" affordance to the live moderator surface that opens the
> session's replay (ADR 0043 client-side position navigation; ADR 0045
> visibility gating). Available while the session is live so the operator can
> scrub the log-so-far — opens the replay as a separate surface/tab, it does
> not replace the running operate view.

This is the first of the three sibling live-surface replay links
(`sl_replay_link_moderator` / `sl_replay_link_participant` /
`sl_replay_link_audience`). It feeds the lifecycle Playwright suite
(`sl_e2e`, which `depends !sl_live_replay_link`) and the replay→audience
return link (`sl_replay_go_live`, which `depends !!sl_live_replay_link`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task: one sidebar affordance (an
anchor styled like the existing action buttons), one cross-bundle href, the
localized label/aria strings in three locales, component tests, and a thin
reachable-surface Playwright assertion. No new backend, no new transport, no
modal, no state change — the affordance is read-only navigation to an
already-shipped surface.

## Inherited dependencies

**Settled:**

- **`replay_test.replay_ui.replay_mode_audience_surface`** (the group's
  `depends`, `tasks/77-session-lifecycle.tji:64`) — the replay-mode variant
  of the audience surface, the **destination** this link targets. Shipped;
  refinement
  [`tasks/refinements/replay_test/replay_mode_audience_surface.md`](../replay_test/replay_mode_audience_surface.md);
  ADR [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md).
  The contract this link consumes:
  - **Route:** `GET /a/replay/:sessionId` (locale-unprefixed) and
    `/a/:locale/replay/:sessionId` — mounted in the public audience bundle
    (`apps/audience/src/App.tsx:195–196`), rendered by
    `apps/audience/src/routes/AudienceReplayRoute.tsx`.
  - **Data + visibility:** the surface loads the saved log via
    `GET /sessions/:id/events` (authenticated; gated server-side by
    `canSeeSession` — host, participant incl. historical, or any public
    session). The privacy boundary lives at the server's data layer; the UI
    never decides visibility (ADR 0045, Decision). Anonymous public-session
    replay-without-sign-in is the separately-scoped follow-up
    `backend.replay_endpoints.anonymous_public_session_log` and is not in
    scope here.
  - **Render position:** the surface renders at the log **head** (the whole
    session-so-far); scrub/seek/chapter navigation is the destination
    surface's own job per ADR 0043 (client-side position navigation lives in
    `@a-conversa/shell` / the replay surface), not this task's (D4).

- **The root-app micro-frontend router** (ADR
  [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md)) — `apps/root`
  dispatches `/a/*` to the audience `SurfaceHost` (the same dispatch the
  discovery "see replay" link relies on, documented in
  `apps/root/src/discovery/seeReplayHref.ts:11`). A same-origin anchor to
  `/a/replay/:id` reaches the audience bundle; the moderator surface is a
  sibling bundle under `/m/*`, so the cross-surface jump is a real navigation,
  not a React-Router in-app `<Link>` (D1, D2).

**Pending:** none — the destination surface and the router dispatch are both
on `main`.

## What this task is

Add a **"Replay"** affordance to the live moderator operate console
(`/m/sessions/:id/operate`) that opens the session's replay surface
(`/a/replay/:sessionId`) **in a separate tab**, leaving the running operate
view (and its live WS connection) untouched. The affordance is a plain link —
no confirm, no modal, no state change: replay is a read-only view of the log.
It is **available while the session is live** (the `.tji` note) so the
operator can open the replay to scrub the log-so-far; it is equally available
once the session has ended. The link's label and accessible name are localized
in en-US / pt-BR / es-419 (ADR 0024).

The affordance mounts as a sibling of the existing operate action buttons
(Snapshot / End session / Restart session / Keymap-help) in the right-sidebar
slot, styled to match them, but it is an `<a>` (cross-bundle navigation),
not a `<button>` (no in-app flow to open).

## Why it needs to be done

Today the replay surface is reached **only** from the discovery list's ended
rows (`apps/root/src/discovery/seeReplayHref.ts`, which returns a href only
for `ended` sessions). The operator running a live debate has no in-surface
way to open the replay and review the log-so-far without leaving operate or
hunting back through the session list. The operator registered the three
live-surface replay links on 2026-06-13 (`tasks/77-session-lifecycle.tji:15–17`)
to close that gap. Downstream:

- `sl_e2e` (`session_lifecycle.sl_e2e`, `depends !sl_live_replay_link`) drives
  the full cross-surface flow — *"the replay link on each live surface
  (moderator/participant/audience) opens the replay"*
  (`tasks/77-session-lifecycle.tji:101`) — across the compose stack with both
  bundles loaded.
- `sl_replay_go_live` (`depends !!sl_live_replay_link`) adds the inverse
  return link from the replay surface back to the audience panel, completing
  the live↔replay round trip.

## Inputs / context

Real file paths with line numbers (verified against the shipped operate
surface and the discovery replay helper):

- **Mount point — the operate right-sidebar action group:**
  `apps/moderator/src/routes/Operate.tsx:372–384` — the `rightSidebar` slot
  of `<OperateLayout>`. The action affordances are siblings in a fragment
  *above* `<RightSidebar>`: `<SnapshotActionButton />` (374),
  `<EndSessionActionButton />` (375),
  `<RestartSessionActionButton sessionId={sessionId} />` (376),
  `<KeymapHelpButton />` (377). The new replay link mounts here, alongside
  them (D5). `sessionId` is already in scope in this component
  (`useParams`, used at line 376 and throughout). **No overlay mount is
  needed** — unlike End/Restart (which add `*ConfirmMount` siblings of
  `<OperateLayout>` at lines 391–413), the replay link has no modal.
- **Styling template (the action-button look):**
  `apps/moderator/src/layout/EndSessionActionButton.tsx:1–45` — the localized
  sidebar affordance shape: `useTranslation()`, a stable `data-testid`,
  `aria-label={t('moderator.…Action.ariaLabel')}`, label
  `{t('moderator.…Action.label')}`, and the shared
  `BUTTON_CLASSES` Tailwind palette (line 27–28:
  `bg-slate-100` + `hover:bg-slate-200` + the focus-visible outline). The
  replay affordance reuses this visual shape but renders an `<a href=…>` with
  `target`/`rel` (D1) instead of a `<button onClick=…>`.
- **The href the link must produce:** `/a/replay/${sessionId}`,
  locale-unprefixed — the exact string the discovery helper builds for ended
  rows (`apps/root/src/discovery/seeReplayHref.ts:41`). That helper is **not
  reused** here (D2): it lives in another bundle (`apps/root`), is coupled to
  the discovery-row shape (`SeeReplayRow`), and deliberately returns `null`
  for live sessions (lines 36–41) — both wrong for this call site. The
  moderator app constructs the href directly.
- **Replay destination route:** `apps/audience/src/App.tsx:195–196`
  (`/replay/:sessionId` + `/:locale/replay/:sessionId`) →
  `apps/audience/src/routes/AudienceReplayRoute.tsx`. Reached cross-bundle via
  the root `/a/*` → audience `SurfaceHost` dispatch (ADR 0026).
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — the
  `moderator.*Action` blocks (e.g. `moderator.endSessionAction` /
  `moderator.restartSessionAction`, each `{ label, ariaLabel }`) are the exact
  structural model for the new `moderator.replayLinkAction` block. Add it in
  all three locales.
- **Component-test model:**
  `apps/moderator/src/layout/EndSessionActionButton.test.tsx` (render +
  localized label/aria + keyboard focus + i18n parity) — the direct template
  for the replay-link component test, adapted to assert anchor semantics
  (`href`, `target`, `rel`) instead of a click-opens-flow.
- **e2e model + per-locale projects:**
  `tests/e2e/moderator-restart-session.spec.ts` (reach the operate route via
  `loginAs` alice + create-session + seed-participants; per-locale projects)
  and `playwright.config.ts` (the `chromium-restart-session-<locale>` project
  trio built from `SUPPORTED_LOCALES.map(...)`) — the model for the thin
  reachable-surface spec (D6).
- **ADRs:**
  - [`0043`](../../../docs/adr/0043-client-side-replay-position-navigation-in-shell.md)
    — replay position navigation (scrub/seek) lives in `@a-conversa/shell` /
    the replay surface, not in any entry-point caller. Confirms scrubbing the
    log-so-far is the destination's capability, not new work here (D4).
  - [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)
    — replay visibility is enforced at the server data layer
    (`GET /sessions/:id/events`); the UI never decides visibility. The
    moderator hosts the session, so `canSeeSession` always passes — the link
    is always authorized and needs no client-side gate (D3).
  - [`0024`](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md) —
    required locales en-US/pt-BR/es-419, catalog-per-locale.
  - [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md) — `/a/*` →
    audience SurfaceHost dispatch; surfaces are sibling leaf bundles.

## Constraints / requirements

1. **The affordance lives on the operate console** (`/sessions/:id/operate`),
   mounted as a sibling of the End/Restart/Snapshot action affordances in the
   right-sidebar slot (`Operate.tsx:372–384`), styled to match them.
2. **It is a link, not a button** — read-only navigation, **no confirm
   dialog** (replay changes no state; nothing to confirm). An `<a>` element
   with the operate action-button Tailwind palette.
3. **It opens the replay in a separate tab and does not replace the running
   operate view** (the `.tji` note: *"opens the replay as a separate
   surface/tab, it does not replace the running operate view"*). Concretely:
   `target="_blank"` with `rel="noopener"` (or `noopener noreferrer`). Opening
   in the same tab would tear down the live operate WS connection — explicitly
   disallowed by the note (D1).
4. **The href is `/a/replay/${sessionId}`, locale-unprefixed** — built
   directly in the moderator app, not via the discovery `seeReplayHref` helper
   (D2). The audience surface negotiates its own locale from the URL.
5. **The link is always present on operate** — it is **not** gated on
   live/ended status. The note makes it available *while live*; it is equally
   useful once ended. No client-side visibility gate (D3): the moderator hosts
   the session (always `canSeeSession`), and replay visibility is enforced at
   the destination's server data load (ADR 0045). The UI never decides
   visibility.
6. **Localized in all three locales** (ADR 0024): the link label and its
   aria-label are added to `en-US.json`, `pt-BR.json`, and `es-419.json` under
   `moderator.replayLinkAction`. The aria-label should make the new-tab
   behavior discoverable to assistive tech (e.g. "Open this session's replay
   in a new tab"). These are plain UI chrome, **not** methodology vocabulary,
   so this task does **not** inherit the
   `frontend_i18n.i18n_methodology_glossary` glossary-review dependency (ADR
   0024 scopes that gate to the statement-kind / edge-role / diagnostic
   vocabulary — same reasoning as the End/Restart action tasks).
7. **Accessible (consistent with ADR
   [0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)):**
   a standard anchor with an accessible name and a visible focus ring (the
   shared focus-visible outline from `BUTTON_CLASSES`). Adding a static link
   introduces no new overlay, so the existing operate-route axe coverage
   continues to hold; the thin Playwright spec (D6) includes an axe scan over
   the operate view with the link present, at zero marginal complexity.

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component behavior is pinned with Vitest + Testing-Library
role queries per the established moderator-UI convention; the user-visible
reachable surface and the axe gate are pinned with Playwright per **ADR
0008** / **ADR 0040**.

1. **Component tests (Vitest + RTL)** for the replay link (alongside the
   existing operate action-button tests):
   - the link renders on the operate surface with its **localized label** and
     **localized aria-label** (resolved from the real catalogs), and is
     keyboard-focusable (it is a real `<a href>`, exposed with role `link`);
   - its `href` is exactly `/a/replay/${sessionId}` for the rendered
     `sessionId` (locale-unprefixed);
   - it carries `target="_blank"` and a `rel` containing `noopener` (the
     new-tab + does-not-replace-operate contract, requirement #3);
   - **i18n parity:** the `moderator.replayLinkAction` keys resolve in all
     three locales (assert via the existing catalog-parity test if one exists,
     otherwise a focused key-presence test mirroring the End/Restart tasks).
2. **Localization completeness:** the new `moderator.replayLinkAction.{label,
   ariaLabel}` keys exist in **all three** catalogs (`en-US`, `pt-BR`,
   `es-419`) with no missing keys.
3. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/moderator-replay-link.spec.ts`, modeled on
   `moderator-restart-session.spec.ts`): log in as alice, create a session,
   seed participants and reach the operate route; assert the **Replay link is
   present** with its localized label, its `href` ends with
   `/a/replay/<sessionId>`, and it carries `target="_blank"`. Run under
   per-locale projects (three `chromium-replay-link-<locale>` entries in
   `playwright.config.ts`, mirroring the restart-session block) so the
   localized label is exercised in en-US/pt-BR/es-419, and run an **axe scan**
   (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040) over
   the operate view. The spec **asserts the link's presence and destination
   from the operate route**; it does **not** follow the link across the
   bundle boundary — the cross-bundle "the link opens the replay and the
   replayed graph renders" assertion is owned by `sl_e2e` (criterion 4). This
   spec is **not** deferred: the operate route renders the link and the
   moderator (host) always retains visibility, so the surface is reachable —
   per the UI-stream e2e policy a thin inline presence/affordance-state spec
   is the right call, not full deferral.
4. **The full cross-surface "opens the replay" flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_live_replay_link`). Its `.tji` note already enumerates *"the
   replay link on each live surface (moderator/participant/audience) opens the
   replay"* (`tasks/77-session-lifecycle.tji:101`) — the cross-bundle
   navigation that lands the replay surface and renders the replayed graph,
   which this single-bundle task cannot observe in isolation. **No new
   deferral debt to register** — `sl_e2e` already exists and already names
   this scenario; this refinement only narrows what stays local (link
   presence + href + target + axe on the operate route) versus what `sl_e2e`
   owns (the cross-bundle landing).
5. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the affordance is a link that opens a new tab, not a button with a
  modal.** Replay is read-only navigation to an already-shipped surface;
  nothing about it changes state, so (unlike End/Restart) there is nothing to
  confirm. The `.tji` note requires it open "as a separate surface/tab,
  [and] does not replace the running operate view" — so it is an `<a>` with
  `target="_blank"` `rel="noopener"`. Opening in the same tab would unmount
  operate and drop its live WS connection, which the note explicitly
  forbids. **Alternative rejected:** a button that does in-app navigation
  (React-Router `<Link>` / `navigate`) — it cannot reach the audience bundle
  (a sibling leaf surface under `/a/*`, not in the moderator app's router),
  and even a full same-tab navigation would tear down operate. A new tab is
  the only shape that satisfies "does not replace the running operate view."

- **D2 — construct the href directly as `/a/replay/${sessionId}`; do not
  reuse `seeReplayHref`.** The discovery helper
  (`apps/root/src/discovery/seeReplayHref.ts`) is wrong here on two counts:
  (a) it lives in the `apps/root` bundle and is coupled to the discovery-row
  shape (`SeeReplayRow`), not importable from the moderator app under the
  surface-bundle model (ADR 0026/0039); (b) it deliberately returns `null`
  for non-ended rows (lines 36–41), but this link must work **while live**.
  The href is a trivial same-origin string; building it inline in the
  moderator app is correct and matches the precedent that each surface bundle
  owns its own cross-surface URLs. **Alternative rejected:** lifting a shared
  `replayHref(sessionId)` helper into `@a-conversa/shell` now — premature for
  two unrelated call sites (discovery's gated row-helper vs. the live
  surfaces' ungated link); a shared helper would have to absorb the ended-only
  gate divergence immediately. If the three live-surface links plus discovery
  later converge on identical ungated construction, promoting a one-line
  shell helper is the natural follow-on, not required now.

- **D3 — no client-side visibility gate; the link is unconditionally present
  on operate.** ADR 0045 puts the replay privacy boundary at the server's
  data layer (`GET /sessions/:id/events`, gated by `canSeeSession`) and is
  explicit that "the UI never decides visibility." The moderator is the
  session **host**, so `canSeeSession` always passes — the link is always
  authorized, for both public and private sessions, live and ended.
  Replicating any visibility predicate on the moderator client would
  duplicate server logic the UI must not own and could only ever produce a
  false-negative that hides a link the host is entitled to. **Alternative
  rejected:** gating the link on live/ended or on a client-derived visibility
  check — the note makes it available while live, the host can always see, and
  the destination surface re-enforces visibility at its own data load.

- **D4 — the link only provides the entry point; scrubbing the log-so-far is
  the destination's job (ADR 0043).** The note's "so the operator can scrub
  the log-so-far" describes a capability of the replay surface, not new work
  here: the replay surface renders at the log head and owns scrub/seek/chapter
  navigation via `@a-conversa/shell`'s position-navigation primitives (ADR
  0043). This task adds the link; the destination already does the scrubbing.
  **Alternative rejected:** deep-linking to a specific position
  (`?position=N`) from the moderator surface — the operator wants the whole
  log-so-far, the surface defaults to head, and per-position deep-linking is
  the downstream playback leaves' concern, not this entry point's.

- **D5 — mount the link in the operate right-sidebar action group, styled
  like the existing action buttons.** `Operate.tsx:372–384` is the
  established home for operate affordances (Snapshot / End / Restart /
  Keymap-help); the replay link joins them as a sibling, reusing the shared
  `BUTTON_CLASSES` palette so the sidebar reads as one consistent action
  group. No overlay mount is added (no modal). **Alternative rejected:** a
  separate placement (e.g. a header link) — fragments the operate affordance
  set and the right-sidebar group is the convention the prior lifecycle tasks
  established.

- **D6 — thin inline Playwright spec (presence + href + target + axe) plus
  Vitest component tests; the cross-bundle "opens the replay" flow is owned by
  the existing `sl_e2e`.** The operate route renders the link and the host is
  always authorized, so the surface is reachable — full deferral is not the
  sanctioned path (UI-stream e2e policy). The anchor's full single-bundle
  contract (localized label, `/a/replay/:id` href, `target="_blank"`, focus,
  axe) is pinned here. The one thing a single-bundle test cannot do — follow
  the link across the `/m`→`/a` bundle boundary and assert the replayed graph
  renders — is inherently a compose-stack, two-bundle concern, and `sl_e2e` is
  the planned, budgeted (1.5d) lifecycle e2e task whose `.tji` note **already
  enumerates** exactly that for all three live surfaces together
  (`tasks/77-session-lifecycle.tji:101`). Routing the cross-bundle assertion
  through `sl_e2e` (rather than triplicating a cross-bundle navigation in each
  of the three live-surface link tasks) is correct because `sl_e2e` is not an
  under-scoped catch-all accumulating surprise debt — it is the pre-planned
  owner of these scenarios. **No new deferral debt is registered.**

- **D7 — no new ADR.** This task composes existing seams only: the
  operate action-affordance pattern and its Tailwind palette
  (`EndSessionActionButton`), the cross-bundle `/a/*` SurfaceHost dispatch
  (ADR 0026), the shipped replay surface + its server-side visibility gate
  (ADR 0045), the head-render + destination-owned scrubbing model (ADR 0043),
  and the i18n catalog recipe (ADR 0024). It introduces no new dependency, no
  new transport, and no new architectural seam — a single static, localized
  anchor. The amendment pass that folds the live↔replay cross-links into
  `DESIGN.md` / `docs/architecture.md` / `docs/moderator-ui.md` is owned by
  `sl_docs` (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- Added `apps/moderator/src/layout/ReplayLinkAction.tsx` — always-present localized `<a href="/a/replay/${sessionId}">` with `target="_blank"` and `rel="noopener noreferrer"`, styled with the shared `BUTTON_CLASSES` palette to match the existing operate action buttons.
- Added `apps/moderator/src/layout/ReplayLinkAction.test.tsx` — Vitest/RTL component tests: render, localized label/aria, `href=/a/replay/${sessionId}`, `target=_blank`, `rel` contains `noopener`, i18n parity across all three locales.
- Edited `apps/moderator/src/routes/Operate.tsx` — imported and mounted `<ReplayLinkAction sessionId={sessionId} />` as a sibling of the existing operate action buttons in the right-sidebar slot.
- Edited `packages/i18n-catalogs/src/catalogs/en-US.json`, `pt-BR.json`, `es-419.json` — added `moderator.replayLinkAction.{ label, ariaLabel }` keys in all three locales.
- Added `tests/e2e/moderator-replay-link.spec.ts` — thin reachable-surface Playwright spec: link presence, localized label, `href` ending `/a/replay/<sessionId>`, `target=_blank`, and axe scan on the operate route.
- Edited `playwright.config.ts` — added three `chromium-replay-link-<locale>` projects (en-US / pt-BR / es-419) mirroring the restart-session block.
- Cross-bundle "opens the replay" flow remains owned by the existing `sl_e2e` task (no new deferral debt).
