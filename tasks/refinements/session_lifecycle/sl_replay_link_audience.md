# sl_replay_link_audience — Replay link on the audience surface

## TaskJuggler entry

`session_lifecycle.sl_live_replay_link.sl_replay_link_audience` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
77–81, under the `sl_live_replay_link` group at line 63). Back-link note on the
task:

> Same replay affordance on the audience surface; anonymous on public sessions,
> auth-gated on private ones per ADR 0045. Pairs with the 'go live' return link
> (sl_replay_go_live) for a round trip between the live feed and its replay.

This is the **third and last** of the three sibling live-surface replay links
(`sl_replay_link_moderator` / `sl_replay_link_participant` /
`sl_replay_link_audience`). The moderator sibling shipped 2026-06-13
([`sl_replay_link_moderator.md`](./sl_replay_link_moderator.md), commit
04407367); the participant sibling shipped the same day
([`sl_replay_link_participant.md`](./sl_replay_link_participant.md), commit
17932892). This task mirrors their contract on the **audience broadcast
surface** — with the one structural twist that the audience surface has **no
operate footer**: it is intentionally *broadcast-clean* (the live route body is
the graph and a thin overlay layer, nothing else). Completing this leaf closes
the `sl_live_replay_link` group and unblocks the lifecycle Playwright suite
(`sl_e2e`, `depends !sl_live_replay_link`,
`tasks/77-session-lifecycle.tji:99–104`) and the inverse return link
(`sl_replay_go_live`, `depends !!sl_live_replay_link`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task with two shipped twins: one
corner-overlay affordance on the live audience route (an `<a>` styled with the
established compact affordance palette), one cross-bundle href, the localized
label/aria strings in three locales, a component test, and a thin
reachable-surface Playwright assertion folded into the existing audience
project. No new backend, no new transport, no modal, no state change — the
affordance is read-only navigation to an already-shipped surface. The one piece
of genuinely new design work (where a viewer affordance mounts on a surface
that has no operator chrome) is settled below in D5/D6.

## Inherited dependencies

**Settled:**

- **`replay_test.replay_ui.replay_mode_audience_surface`** (the group's
  `depends`, `tasks/77-session-lifecycle.tji:64`) — the replay-mode variant of
  the audience surface, the **destination** this link targets. Shipped;
  refinement
  [`tasks/refinements/replay_test/replay_mode_audience_surface.md`](../replay_test/replay_mode_audience_surface.md);
  ADR [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md).
  The contract this link consumes (identical to both shipped twins):
  - **Route:** `GET /a/replay/:sessionId` (locale-unprefixed) and
    `/a/:locale/replay/:sessionId` — mounted in the public audience bundle
    (`apps/audience/src/App.tsx:195–196`), rendered by
    `apps/audience/src/routes/AudienceReplayRoute.tsx`, replaying the persisted
    log into the shared `@a-conversa/graph-view` renderer (ADR 0039).
  - **Data + visibility:** the replay surface loads the saved log via the
    authenticated events endpoint, gated server-side. An **authenticated**
    viewer is gated by `canSeeSession` (host, participant incl. historical, or
    any public session — `apps/server/src/sessions/visibility.ts:167–178`); an
    **anonymous** replay viewer is gated by `canReplaySessionAnonymously`
    (public session, any end state —
    `apps/server/src/sessions/visibility.ts:266–275`). The privacy boundary
    lives at the server's data layer; the UI never decides visibility
    (ADR 0045, Decision). See D3 for why the *set of viewers who can already
    see the live audience feed is a subset of those who can replay it*, so no
    client gate is needed.
  - **Render position:** the surface renders at the log **head** (the whole
    session-so-far); scrub/seek/chapter navigation is the destination
    surface's own job per ADR 0043 (D4).

- **The root-app micro-frontend router** (ADR
  [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md)) — `apps/root`
  dispatches `/a/*` to the audience `SurfaceHost`. The audience **live** route
  (`/a/sessions/:id`) and the audience **replay** route (`/a/replay/:id`) are
  both in the *same* audience bundle, but the replay route is reached by a real
  navigation (it tears down the live WS subscription that `AudienceLiveRoute`
  holds), so a new tab is still the right shape (D1) — same conclusion the
  cross-bundle moderator/participant twins reached, for a same-bundle reason
  here.

- **`sl_replay_link_moderator`** and **`sl_replay_link_participant`** (the
  shipped twins) — established the anchor shape this task mirrors:
  `apps/moderator/src/layout/ReplayLinkAction.tsx:43–57` and
  `apps/participant/src/layout/ParticipantReplayLink.tsx` — an `<a>` with
  `href={/a/replay/${sessionId}}`, `target="_blank"`, `rel="noopener"`,
  localized `label` + `ariaLabel`, a stable `data-testid`, plus their component
  tests and catalog blocks. This task is the audience analogue, adapted to a
  **corner overlay on the broadcast-clean live route** (D5) rather than an
  operator sidebar (moderator) or operate footer (participant), and to the
  **audience surface's single-locale en-US e2e convention** (D6).

**Pending:** none — the destination surface, the router dispatch, and both
twins are all on `main`. The inverse link (`sl_replay_go_live`) *depends on*
this task, not the other way round.

## What this task is

Add a **"Replay"** affordance to the live audience surface
(`/a/sessions/:sessionId`,
[`apps/audience/src/routes/AudienceLiveRoute.tsx:97–103`](../../../apps/audience/src/routes/AudienceLiveRoute.tsx))
that opens the session's replay surface (`/a/replay/:sessionId`) **in a
separate tab**, leaving the running live broadcast view (and its live WS
subscription) untouched. The affordance is a plain link — no confirm, no modal,
no state change: replay is a read-only view of the log. The link's label and
accessible name are localized in en-US / pt-BR / es-419 (ADR 0024).

Unlike the moderator (right sidebar) and participant (operate footer), the
audience surface has **no operator-chrome zone**: the live route is
deliberately *broadcast-clean* — "the route body is the graph component,
nothing else. No roster overlay, no connection-status chip, no debug chrome"
(`AudienceLiveRoute.tsx:24–27`). The only existing overlays are the
`<ChapterMarker>` lower-third caption (bottom-left,
`apps/audience/src/routes/ChapterMarker.tsx`) and the `<PrivateSessionCta>`
sign-in wall (`apps/audience/src/routes/PrivateSessionCta.tsx`, whose
`<LoginButton>` is itself a real interactive `<a>` on the live route). So the
replay link mounts as a **new sibling corner overlay** in `<AudienceLiveRoute>`
— a small interactive chip in the **bottom-right** corner (opposite the
bottom-left chapter marker, clear of the top-anchored producer chrome OBS
scenes place up top, clear of graph-center content), styled with the compact
affordance palette the participant footer link uses (D5). The chip is
**OBS-safe**: a static `<a>` introduces none of the input-gating patterns the
OBS no-input audit forbids (`apps/audience/src/mount.test.tsx:243–288`), and it
uses a solid light chip for legibility on an arbitrary producer backdrop
(`aud_obs_transparency.md`).

## Why it needs to be done

Today the replay surface is reached from the discovery list's started rows and
(since the two twins shipped) from the live moderator and participant surfaces.
A viewer watching the **audience** live feed — the only public, broadcast-facing
window onto a session — has no in-surface way to flip to the replay to review
the log-so-far. The operator registered the three live-surface replay links on
2026-06-13 (`tasks/77-session-lifecycle.tji:15–17`) to close that gap for every
live role; the audience is the last one. Downstream:

- `sl_replay_go_live` (`session_lifecycle.sl_replay_navigation.sl_replay_go_live`,
  `depends !!sl_live_replay_link`, `tasks/77-session-lifecycle.tji:91–96`) adds
  the **inverse** return link from the replay surface back to the **audience**
  panel (`/a/sessions/:id`) while the session is live — completing the
  live↔replay round trip. The `.tji` note pairs this task explicitly with that
  one ("Pairs with the 'go live' return link … for a round trip").
- `sl_e2e` (`session_lifecycle.sl_e2e`, `depends !sl_live_replay_link`,
  `tasks/77-session-lifecycle.tji:99–104`) drives the full cross-surface flow —
  *"the replay link on each live surface (moderator/participant/audience) opens
  the replay"* (`tasks/77-session-lifecycle.tji:102`) — across the compose
  stack with both bundles loaded.

## Inputs / context

Real file paths with line numbers (verified against the shipped audience
surface and the two twins):

- **Mount point — the broadcast-clean live route:**
  `apps/audience/src/routes/AudienceLiveRoute.tsx:97–103` — the live-route
  return block: a `relative h-screen w-screen` wrapper (line 98) holding
  `<AudienceGraphView />` (line 99), `<ChapterMarker sessionId={…} />`
  (line 100), and the conditional `<PrivateSessionCta />` (line 101). The
  replay link mounts here as a new sibling overlay. `sessionId` is read from
  `useParams<{ sessionId: string }>()` (line 40) and is already in scope. The
  `relative` wrapper anchors `absolute`-positioned overlay children (the
  comment at lines 88–96 documents this for the existing CTA overlay).
- **Existing overlay siblings (the corner-overlay pattern + OBS palette):**
  - `apps/audience/src/routes/ChapterMarker.tsx:67–82` — the bottom-left
    lower-third caption: `pointer-events-none absolute bottom-6 left-6 …
    rounded bg-white/95 px-3 py-1.5 text-sm font-medium text-slate-900 shadow`.
    Its `aud_chapter_marker_render.md` Decision §6 documents the corner
    reasoning: corners avoid graph-center occlusion; **bottom-left echoes the
    broadcast lower-third convention without colliding with top-anchored
    producer chrome**. The replay chip takes the *opposite* bottom corner
    (bottom-right) and is **interactive** (`pointer-events-auto`, unlike the
    inert caption).
  - `apps/audience/src/routes/PrivateSessionCta.tsx:57–72` — an `inset-0`
    overlay whose `<LoginButton>` (line 68) is a live-route interactive `<a>`:
    the precedent that interactive navigation chrome is already present on the
    broadcast surface under specific conditions.
- **Anchor template (the participant twin, the closest palette match):**
  `apps/participant/src/layout/ParticipantReplayLink.tsx` — `useTranslation()`,
  a stable `data-testid`, `href={/a/replay/${props.sessionId}}`,
  `target="_blank"`, `rel="noopener"`, `aria-label={t('…ariaLabel')}`, label
  span `{t('…label')}`, and the **compact affordance palette** (line ~39):
  `flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1
  text-sm text-slate-700 focus-visible:outline focus-visible:outline-2
  focus-visible:outline-offset-2 focus-visible:outline-blue-700`. The audience
  component reuses this exact anchor semantics, swapping the namespace for
  `audience.replayLink.*` and adding the absolute-corner positioning classes
  (`absolute bottom-6 right-6 pointer-events-auto`) so it sits in the bottom-
  right of the broadcast frame (D5).
- **Moderator twin (the original anchor):**
  `apps/moderator/src/layout/ReplayLinkAction.tsx:43–57` — same anchor
  semantics under the `moderator.replayLinkAction` namespace and the moderator
  sidebar palette; the structural reference for the `<a target="_blank"
  rel="noopener">` contract.
- **The href the link must produce:** `/a/replay/${sessionId}`,
  locale-unprefixed — the exact string both twins build
  (`ReplayLinkAction.tsx:48`) and the discovery helper builds for started rows
  (`apps/root/src/discovery/seeReplayHref.ts:41`). That helper is **not reused**
  here (D2): it lives in another bundle (`apps/root`), is coupled to the
  discovery-row shape, and gates on status — wrong for this call site. The
  audience app constructs the href directly, matching both twins.
- **Replay destination route:** `apps/audience/src/App.tsx:195–196`
  (`/replay/:sessionId` + `/:locale/replay/:sessionId`) →
  `apps/audience/src/routes/AudienceReplayRoute.tsx`. Same audience bundle as
  the live route, reached via the root `/a/*` → audience `SurfaceHost` dispatch
  (ADR 0026).
- **OBS no-input audit (must keep passing):**
  `apps/audience/src/mount.test.tsx:243–288` — the Vitest audit for *"renders
  without any user-input-gating affordances for the OBS-typical
  anonymous-on-public path"*. It asserts zero `<dialog>`, `[aria-modal="true"]`,
  `<audio>`, `<video>`, `[data-requires-input="true"]` in the mounted live
  route. A static `<a target="_blank">` adds **none** of these, so the audit
  stays green with the link present (Constraint #7, D5). The companion OBS
  refinement `aud_obs_no_input_required.md` (Decision §2) is explicit that the
  audit *"correctly targets gating patterns, not all interactive elements"* —
  optional links/buttons are permitted; only required-input gates are
  prohibited.
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — audience
  strings live under the `audience.*` namespace (existing siblings:
  `audience.placeholder`, `audience.privateSession`, `audience.segmentMarker`,
  `audience.replay` — the latter being the **replay-playback controls**, a
  different block). Add a new `audience.replayLink` block (`{ label, ariaLabel }`)
  in all three locales, modeled structurally on `participant.replayLink` /
  `moderator.replayLinkAction`. **Name note:** `audience.replayLink` (the
  live→replay navigation link) is deliberately distinct from the existing
  `audience.replay` (the replay-surface playback controls) to avoid collision.
- **Component-test model:**
  `apps/participant/src/layout/ParticipantReplayLink.test.tsx` and
  `apps/moderator/src/layout/ReplayLinkAction.test.tsx` (render + localized
  label/aria + `href`/`target`/`rel` assertions + i18n parity across all three
  locales) — the direct template for the audience component test, adapted to
  the `audience.replayLink` namespace.
- **e2e model + project:**
  - `tests/e2e/audience-live-session.spec.ts` — reaches the live audience route
    and exercises the graph behaviour; the seeding/reach model for the thin
    replay-link presence spec.
  - `playwright.config.ts:476–492` — the `chromium-audience-skeleton` project
    (single `locale: 'en-US'`, `dependencies: ['setup-auth']`,
    `storageState: AUTH_STORAGE_STATE_PATH`), whose `testMatch` at line 484
    (`/audience-(skeleton-smoke|live-session)\.spec\.ts$/`) successive audience
    leaves widen — the model and target for the thin reachable-surface spec
    (D6). The project header comment (lines 472–475) explicitly anticipates
    this widening, mirroring `chromium-participant-skeleton`.
- **ADRs:**
  - [`0043`](../../../docs/adr/0043-client-side-replay-position-navigation-in-shell.md)
    — replay position navigation (scrub/seek) lives in `@a-conversa/shell` /
    the replay surface, not in any entry-point caller (D4).
  - [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)
    — replay visibility is enforced at the server data layer; the UI never
    decides visibility. Authenticated → `canSeeSession`; anonymous →
    `canReplaySessionAnonymously` (public, any end state) (D3).
  - [`0024`](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md) —
    required locales en-US/pt-BR/es-419, catalog-per-locale.
  - [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md) — `/a/*` →
    audience SurfaceHost dispatch.
  - [`0029`](../../../docs/adr/0029-anonymous-websocket-subscribe-for-public-sessions.md)
    — anonymous-WS subscribe for public live sessions; the existence-non-leak
    `not-found` code that drives `<PrivateSessionCta>` (D3).
  - [`0039`](../../../docs/adr/0039-shared-read-only-graph-view-package.md) — the
    destination replays the log into the shared `@a-conversa/graph-view`
    renderer.
  - [`0040`](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)
    — automated axe coverage; a static anchor adds no overlay-gate, so existing
    live-route accessibility holds and the thin spec adds an axe scan with the
    link present.

## Constraints / requirements

1. **The affordance lives on the audience live route** (`/a/sessions/:id`),
   mounted as a **new sibling corner overlay** inside `<AudienceLiveRoute>`'s
   return block (`AudienceLiveRoute.tsx:97–103`), positioned **bottom-right**
   (opposite the bottom-left `<ChapterMarker>`, clear of the top producer-chrome
   band), styled with the compact affordance palette plus
   `absolute bottom-6 right-6 pointer-events-auto` (D5). It is **not** added to
   the placeholder/sign-in routes (no live feed / no log there).
2. **It is a link, not a button** — read-only navigation, **no confirm dialog,
   no modal** (replay changes no state; nothing to confirm). An `<a>` element
   with a visible focus ring.
3. **It opens the replay in a separate tab and does not replace the running
   live view.** Concretely: `target="_blank"` with `rel="noopener"` (or
   `noopener noreferrer`). Opening in the same tab would unmount
   `<AudienceLiveRoute>` and drop its live WS subscription
   (`AudienceLiveRoute.tsx:51–86`, the `trackSession` effect) — exactly what
   "a round trip between the live feed and its replay" must avoid (D1).
4. **The href is `/a/replay/${sessionId}`, locale-unprefixed** — built directly
   in the audience app, not via the discovery `seeReplayHref` helper (D2). The
   replay route negotiates its own locale from the URL.
5. **The link is always present on the live view** — it is **not** gated on a
   client-side visibility check. Any viewer who can see the live audience feed
   can also see its replay (D3): an anonymous viewer only reaches the live graph
   for a **public** session (ADR 0029) and `canReplaySessionAnonymously` admits
   any public replay; an authenticated viewer passing `canSeeSession` for the
   live feed passes the same predicate at the replay load. So the link is never
   "dead" for a viewer who can actually see the graph, and the destination
   re-enforces visibility at its own server data load (ADR 0045). The UI never
   decides visibility.
6. **OBS-safe (the broadcast-clean invariant).** The chip must introduce **none**
   of the input-gating patterns the OBS no-input audit
   (`apps/audience/src/mount.test.tsx:243–288`) forbids — no `<dialog>`, no
   `[aria-modal]`, no `<audio>`/`<video>`, no `[data-requires-input]`. A static
   `<a target="_blank">` satisfies this by construction (an *optional* affordance,
   not a *required-input* gate — `aud_obs_no_input_required.md` Decision §2). For
   legibility on an arbitrary producer backdrop it uses a **solid** light chip
   (the participant palette's `bg-white`, matching `<ChapterMarker>`'s
   `bg-white/95` solid-chip choice — `aud_obs_transparency.md`), not
   light-on-transparent.
7. **Localized in all three locales** (ADR 0024): the link label and aria-label
   are added to `en-US.json`, `pt-BR.json`, and `es-419.json` under
   `audience.replayLink`. The aria-label should make the new-tab behavior
   discoverable to assistive tech (e.g. "Open this session's replay in a new
   tab"). These are plain UI chrome, **not** methodology vocabulary, so this
   task does **not** inherit the `frontend_i18n.i18n_methodology_glossary`
   glossary-review dependency (ADR 0024 scopes that gate to the
   statement-kind / edge-role / diagnostic vocabulary — same reasoning as both
   twins).
8. **Accessible (consistent with ADR
   [0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)):**
   a standard anchor with an accessible name, a visible focus ring, and dark
   text on a solid light chip (sufficient contrast). Adding a static link
   introduces no new overlay-gate, so existing live-route axe coverage continues
   to hold; the thin Playwright spec (D6) adds an axe scan over the live view
   with the link present, at zero marginal complexity.

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component behavior is pinned with Vitest + Testing-Library role
queries per the established audience-UI convention; the user-visible reachable
surface and the axe gate are pinned with Playwright per **ADR 0008** /
**ADR 0040**.

1. **Component tests (Vitest + RTL)** for the replay link (a new
   `apps/audience/src/routes/AudienceReplayLink.test.tsx`, modeled on
   `apps/participant/src/layout/ParticipantReplayLink.test.tsx`):
   - the link renders with its **localized label** and **localized aria-label**
     (resolved from the real catalogs), and is keyboard-focusable (it is a real
     `<a href>`, exposed with role `link`);
   - its `href` is exactly `/a/replay/${sessionId}` for the rendered
     `sessionId` (locale-unprefixed);
   - it carries `target="_blank"` and a `rel` containing `noopener` (the
     new-tab + does-not-replace-live contract, requirement #3);
   - **i18n parity:** the `audience.replayLink` keys resolve in all three
     locales (focused key-presence/parity assertion mirroring both twins'
     component tests).
2. **OBS no-input audit stays green:** the existing audit
   (`apps/audience/src/mount.test.tsx:243–288`) continues to assert zero
   gating patterns (`<dialog>` / `[aria-modal]` / `<audio>` / `<video>` /
   `[data-requires-input]`) with the replay link mounted in `<AudienceLiveRoute>`.
   No change to the audit is required — the static anchor adds none of those
   patterns — but the green run is part of "done" (the broadcast-clean
   guarantee, Constraint #6). If the implementer wishes, a one-line assertion
   that the live route renders the `audience-replay-link` testid may be added to
   `mount.test.tsx`'s existing live-route mount test, but the dedicated
   component test (criterion 1) is the canonical pin.
3. **Localization completeness:** the new `audience.replayLink.{label,
   ariaLabel}` keys exist in **all three** catalogs (`en-US`, `pt-BR`,
   `es-419`) with no missing keys, and do not collide with the existing
   `audience.replay.*` playback block.
4. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/audience-replay-link.spec.ts`, modeled on
   `audience-live-session.spec.ts`): reach the live audience route for a seeded
   session and assert the **Replay link is present** in the bottom-right corner
   overlay with its localized label, its `href` ends with
   `/a/replay/<sessionId>`, and it carries `target="_blank"`. Run an **axe scan**
   (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040) over the
   live view with the link present. **Single locale en-US** per the audience e2e
   convention (cross-locale text is pinned at the catalog-parity + component
   layers); the spec is **added by widening the existing
   `chromium-audience-skeleton` `testMatch` regex** (`playwright.config.ts:484`)
   to accept `audience-replay-link.spec.ts` — **no new per-locale project**
   (D6). The spec **asserts the link's presence and destination from the live
   route**; it does **not** follow the link into the replay surface — the
   "the link opens the replay and the replayed graph renders" assertion is owned
   by `sl_e2e` (criterion 5). This spec is **not** deferred: the live audience
   route renders the link and any viewer who sees the live feed can replay it,
   so the surface is reachable — per the UI-stream e2e policy a thin inline
   presence/affordance spec is the right call, not full deferral.
5. **The full cross-surface "opens the replay" flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_live_replay_link`). Its `.tji` note already enumerates *"the
   replay link on each live surface (moderator/participant/audience) opens the
   replay"* (`tasks/77-session-lifecycle.tji:102`) — the navigation that lands
   the replay surface and renders the replayed graph, which this single-route
   presence spec does not follow. **No new deferral debt to register** — `sl_e2e`
   already exists and already names this scenario for all three surfaces; this
   refinement only narrows what stays local (link presence + href + target + axe
   + OBS-audit on the live route) versus what `sl_e2e` owns (the navigation that
   lands replay).
6. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the affordance is a link that opens a new tab, not a button with a
  modal.** Replay is read-only navigation to an already-shipped surface;
  nothing about it changes state, so there is nothing to confirm. The `.tji`
  note requires a *round trip between the live feed and its replay* — so it is
  an `<a>` with `target="_blank"` `rel="noopener"`. Opening in the same tab
  would unmount `<AudienceLiveRoute>` and drop its live WS subscription (the
  `trackSession` effect, `AudienceLiveRoute.tsx:51–86`), defeating the
  round-trip. **Alternative rejected:** a React-Router `<Link>` / `navigate` to
  the in-bundle replay route — even though the replay route is in the *same*
  audience bundle (unlike the cross-bundle twins), an in-app navigation would
  still tear down the live route and its WS subscription; only a new tab keeps
  the live feed alive behind the replay. (Mirrors both twins' D1, for a
  same-bundle reason.)

- **D2 — construct the href directly as `/a/replay/${sessionId}`; do not reuse
  `seeReplayHref`.** The discovery helper
  (`apps/root/src/discovery/seeReplayHref.ts`) lives in the `apps/root` bundle,
  is coupled to the discovery-row shape, and is gated by row status — none of
  which fits a live-surface link in the audience bundle. The href is a trivial
  same-origin string; building it inline matches both twins and the per-bundle
  "each surface owns its own cross-surface URLs" precedent. **Alternative
  rejected:** lifting a shared `replayHref(sessionId)` helper into
  `@a-conversa/shell` now — still premature (both twins' D2 reached the same
  conclusion). Now that **all three** live-surface links plus discovery
  construct the identical ungated string, promoting a one-line shell helper is
  the natural follow-on cleanup — but it is a pure refactor with no behavior
  change, so it is **not** required by this task and **not** registered as WBS
  work; it belongs to the `sl_docs` amendment pass / a future tidy-up, not a
  feature leaf.

- **D3 — no client-side visibility gate; the link is unconditionally present on
  the live view.** ADR 0045 puts the replay privacy boundary at the server's
  data layer and is explicit that "the UI never decides visibility." The key
  observation for the audience surface: **the set of viewers who can already see
  the live audience feed is a subset of those who can replay it.** An *anonymous*
  viewer only ever sees the live graph for a **public** session (ADR 0029,
  `canSeeSessionAnonymously` requires `privacy='public' AND ended_at IS NULL`);
  for a *private* session the anonymous viewer hits the `not-found` existence-
  non-leak code and sees `<PrivateSessionCta>` instead of the graph. And
  `canReplaySessionAnonymously` admits **any public** replay (any end state). So
  every anonymous viewer who can see the live graph can replay it. An
  *authenticated* viewer who passes `canSeeSession` for the live feed passes the
  same predicate at the replay load. Therefore the link is never "dead" for a
  viewer who can actually see the graph, and no client gate is needed.
  **Alternative rejected:** gating the link on `subscribeRejection === null`
  (hiding it while the `<PrivateSessionCta>` overlay is up) — unnecessary: the
  CTA is an `inset-0` overlay that already visually supersedes and pointer-blocks
  the corner chip beneath it, so an anonymous-private viewer can neither see nor
  click a dead link; adding a render conditional would duplicate the CTA's
  view-state for no functional gain and drift from both twins' "always present,
  server enforces" rule. **Alternative also rejected:** replicating any
  visibility predicate client-side — duplicates server logic the UI must not own
  and could only ever produce a false-negative that hides a link the viewer is
  entitled to.

- **D4 — the link only provides the entry point; scrubbing the log-so-far is the
  destination's job (ADR 0043).** The replay surface renders at the log head and
  owns scrub/seek/chapter navigation via `@a-conversa/shell`'s position-
  navigation primitives. This task adds the link; the destination already does
  the scrubbing. **Alternative rejected:** deep-linking to a specific position
  (`?position=N`) — the audience viewer wants the whole log-so-far, the surface
  defaults to head, and per-position deep-linking is the downstream playback
  leaves' concern. (Mirrors both twins' D4.)

- **D5 — mount the link as a bottom-right corner overlay inside
  `<AudienceLiveRoute>`, styled with the compact affordance palette — because
  the audience surface has NO operator-chrome zone.** This is the one decision
  that genuinely diverges from the twins. The moderator put its link in the
  right sidebar; the participant put its link in the operate footer. The
  audience surface has **neither** — its live route is deliberately
  *broadcast-clean*: "the route body is the graph component, nothing else"
  (`AudienceLiveRoute.tsx:24–27`). The only chrome the live route already
  carries is overlays: the bottom-left `<ChapterMarker>` lower-third caption and
  the `<PrivateSessionCta>` sign-in wall (whose `<LoginButton>` is itself a live-
  route interactive `<a>`). So the replay link follows the **same corner-overlay
  pattern**: a new sibling in the return block, absolutely positioned in the
  **bottom-right** — the opposite bottom corner from the chapter marker, in the
  lower-third band (away from the top producer-chrome band that
  `aud_chapter_marker_render.md` Decision §6 documents OBS scenes reserve, and
  away from graph-center content). It reuses the **participant's compact
  affordance palette** (`rounded border border-slate-300 bg-white px-2 py-1
  text-sm` + focus-visible outline) per the orchestrator brief, plus
  `absolute bottom-6 right-6 pointer-events-auto` to position it and make it
  interactive (unlike the inert `pointer-events-none` chapter marker). It is
  **OBS-safe**: a static `<a>` is an *optional affordance*, not a *required-input
  gate*, so it passes the OBS no-input audit (`mount.test.tsx:243–288`) by
  construction — `aud_obs_no_input_required.md` Decision §2 is explicit that the
  audit targets gating patterns, not all interactive elements (the existing
  `<LoginButton>` link is the live precedent). The link is **live-route only**;
  the placeholder/sign-in routes keep their chrome untouched, correct because no
  live feed / no log exists there. **Alternatives rejected:** (a) introducing an
  `AudienceOperateFooter` (or any new persistent bottom bar) to host the link —
  a whole new layout surface for a single link, and a *full-width* bar would
  intrude on the broadcast frame far more than a small corner chip; the corner-
  overlay pattern is the established audience idiom (chapter marker, CTA);
  (b) putting the link inside the shared `@a-conversa/shell` chrome — there is no
  shared audience chrome; the live route is intentionally chrome-free, and a
  shell-level link would leak onto the placeholder/sign-in routes where no log
  exists; (c) a hover-only / focus-only reveal to keep the broadcast feed
  pristine — appealing for OBS cleanliness, but it adds real complexity and an
  accessibility footgun (a Tab-focusable element that is invisible until focused)
  for a 0.5d task, and the OBS rule already permits a small static affordance;
  producers who want a truly pristine capture crop/overlay chrome exactly as
  `aud_chapter_marker_render.md` already documents. (See Open questions / the
  return summary: a future `?chrome=none`-style "pristine OBS capture" mode, if
  ever wanted, is a separate surface-wide concern, not this link's job and not a
  WBS leaf today.)

- **D6 — thin inline Playwright spec (presence + href + target + axe) in the
  single en-US `chromium-audience-skeleton` project via `testMatch` widen; the
  cross-surface "opens the replay" flow is owned by the existing `sl_e2e`.** The
  live audience route renders the link and any viewer who can see the live feed
  can replay it, so the surface is reachable — full deferral is not the
  sanctioned path (UI-stream e2e policy). The anchor's full single-route
  contract (localized label, `/a/replay/:id` href, `target="_blank"`, focus,
  axe, OBS-audit) is pinned here. **The audience e2e convention is single-locale
  en-US** — every audience Playwright project (`chromium-audience-skeleton`,
  `chromium-audience-replay`, `chromium-audience-step-pill`) runs at
  `locale: 'en-US'` (`playwright.config.ts:488/517/545`), with cross-locale
  chrome pinned at the catalog-parity + component layers. So this task **widens
  the existing `chromium-audience-skeleton` `testMatch` regex**
  (`playwright.config.ts:484`) to accept `audience-replay-link.spec.ts` rather
  than adding per-locale projects — the same widening pattern the project header
  comment (lines 472–475) anticipates and that `aud_session_url` already used
  for `audience-live-session.spec.ts`. **This deliberately follows the audience
  surface's own e2e convention, not the moderator twin's** (which added
  per-locale `chromium-replay-link-<locale>` projects): each task follows its
  own surface's established e2e convention rather than importing a sibling's —
  the same reasoning the participant twin's D6 recorded. The one thing a
  single-route spec cannot do — follow the link to the replay surface and assert
  the replayed graph renders — is owned by `sl_e2e`, the pre-planned, budgeted
  (1.5d) lifecycle e2e task whose `.tji` note **already enumerates** exactly that
  for all three live surfaces together (`tasks/77-session-lifecycle.tji:102`).
  **No new deferral debt is registered.**

- **D7 — no new ADR.** This task composes existing seams only: the twins' anchor
  shape (`ReplayLinkAction` / `ParticipantReplayLink`), the audience corner-
  overlay pattern and its OBS-legible palette (`ChapterMarker` /
  `PrivateSessionCta`), the OBS no-input constraint family
  (`aud_obs_no_input_required` / `aud_obs_transparency`, which already adjudicate
  "optional affordances allowed, required-input gates forbidden"), the
  in-bundle replay route (ADR 0026/0039), the server-side visibility gate
  (ADR 0045 / ADR 0029), the head-render + destination-owned scrubbing model
  (ADR 0043), and the i18n catalog recipe (ADR 0024). It introduces no new
  dependency, no new transport, and no new architectural seam — a single static,
  localized anchor. The most novel call (placing a viewer affordance on a
  surface with no operator chrome) is settled by an *existing* documented rule
  (`aud_obs_no_input_required` Decision §2 permits non-gating affordances) plus
  an *existing* precedent (the live-route `<LoginButton>`), so it stays a
  refinement Decision (D5), not a new ADR. The amendment pass that folds the
  live↔replay cross-links into `DESIGN.md` / `docs/architecture.md` /
  `docs/audience.md` is owned by `sl_docs` (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

A future "pristine OBS capture" mode (a surface-wide `?chrome=none`-style toggle
that hides *all* live-route overlays — the replay chip, the chapter marker, the
CTA — for producers who want a perfectly clean feed) is **not** a question this
task must answer and **not** a WBS leaf: it is a separate, speculative,
surface-wide concern that no current requirement asks for. It is surfaced in the
return summary for the parking lot rather than encoded as a task. This task's
small static corner chip is OBS-*safe* (passes the no-input audit) by the
existing documented rule; OBS-*invisibility* is a different, unrequested goal.

## Status

**Done** — 2026-06-13.

- Added `apps/audience/src/routes/AudienceReplayLink.tsx` — bottom-right corner-overlay replay anchor (participant compact palette + `absolute bottom-6 right-6 pointer-events-auto`).
- Added `apps/audience/src/routes/AudienceReplayLink.test.tsx` — Vitest component tests: render/label/aria/href/target/rel/focus + 3-locale i18n parity (en-US, pt-BR, es-419).
- Added `tests/e2e/audience-replay-link.spec.ts` — Playwright thin presence+href+target+axe (WCAG A/AA) spec, folded into the `chromium-audience-skeleton` project.
- Edited `apps/audience/src/routes/AudienceLiveRoute.tsx` — mounted `<AudienceReplayLink>` as a sibling overlay, gated on present `sessionId`.
- Edited `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — added `audience.replayLink.{label,ariaLabel}` in all three locales.
- Edited `playwright.config.ts:484` — widened `chromium-audience-skeleton` `testMatch` to accept `audience-replay-link`.
- Third and last live-surface replay link — closes the `sl_live_replay_link` group; unblocks `sl_replay_go_live` and `sl_e2e`.
