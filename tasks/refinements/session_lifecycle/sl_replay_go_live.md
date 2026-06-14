# sl_replay_go_live — "Go live" from replay → audience when the session is live

## TaskJuggler entry

`session_lifecycle.sl_replay_navigation.sl_replay_go_live` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
93–98, under the `sl_replay_navigation` group at line 85). Back-link note on the
task:

> In the replay surface, when the underlying session is still live (its
> ended_at is unset), present a 'go live' link that returns the viewer to the
> audience panel (/a/sessions/:id) — the inverse of the audience→replay link.
> Hidden once the session has ended (there is no live feed to return to).
> Role-aware routing is out of scope: the return link lands the audience
> surface; moderators/debaters reach their own live surfaces from the session
> list.

This is the **inverse** of the audience→replay link
([`sl_replay_link_audience.md`](./sl_replay_link_audience.md), shipped
2026-06-13, commit ce289e9e). Where that task put a "Replay" affordance on the
live audience surface that opens the replay, this task puts a "Go live"
affordance on the **replay surface** that returns to the live audience panel —
closing the live↔replay round trip the `.tji` note pairs the two with. It is
the last leaf in the `sl_replay_navigation` group (its sibling
`sl_session_list_replay_always` shipped 2026-06-13, commit 025a2d25), and the
last functional leaf before the lifecycle Playwright suite (`sl_e2e`,
`depends … !sl_replay_navigation`, `tasks/77-session-lifecycle.tji:101–105`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task mirroring the shipped inverse
link: one corner-overlay affordance on the replay surface (an `<a>` in the
established compact palette), one inline href, the localized label/aria strings
in three locales, a component test, a tiny pure liveness helper (derives "is the
session still live?" from the already-loaded event log) with its own unit test,
and a thin reachable-surface Playwright assertion folded into the existing
audience-replay project. The one piece of genuinely new design work — how the
replay surface, which today loads only the event *log*, learns whether the
session is still live — is settled below in **D2** (derive it from the loaded
log; no new fetch, no protocol change).

## Inherited dependencies

**Settled:**

- **`session_lifecycle.sl_live_replay_link`** (the `.tji` `depends !!sl_live_replay_link`,
  `tasks/77-session-lifecycle.tji:96`) — the three live-surface replay links,
  all shipped 2026-06-13:
  - `sl_replay_link_moderator` (commit 04407367),
    `apps/moderator/src/layout/ReplayLinkAction.tsx`;
  - `sl_replay_link_participant` (commit 17932892),
    `apps/participant/src/layout/ParticipantReplayLink.tsx`;
  - `sl_replay_link_audience` (commit ce289e9e),
    `apps/audience/src/routes/AudienceReplayLink.tsx` — **the direct inverse of
    this task**. It established the anchor contract this task mirrors back: an
    `<a>` with a localized `label`+`ariaLabel`, a stable `data-testid`, the
    compact affordance palette, and an absolute corner-overlay placement on the
    audience surface. See [`sl_replay_link_audience.md`](./sl_replay_link_audience.md)
    D1–D7 for the shape; this task adapts it for the *replay* surface and the
    *opposite* direction.

- **`audience.aud_url_routing`** (the `.tji` `depends`,
  `tasks/77-session-lifecycle.tji:96`; specifically `aud_session_url`,
  `tasks/50-audience-and-broadcast.tji:506`) — the stable per-session audience
  URL. The **destination** this link targets is the live audience route
  `GET /a/sessions/:sessionId` (locale-unprefixed) /
  `/a/:locale/sessions/:sessionId`, mounted in the public audience bundle
  (`apps/audience/src/App.tsx:182–183`), rendered by
  `apps/audience/src/routes/AudienceLiveRoute.tsx`. Settled and on `main`.

- **`replay_test.replay_ui.replay_mode_audience_surface`** (transitively, via
  `sl_live_replay_link`'s `depends`) — the replay surface this task adds the
  link *to*. Shipped; refinement
  [`tasks/refinements/replay_test/replay_mode_audience_surface.md`](../replay_test/replay_mode_audience_surface.md);
  ADR [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md).
  The replay surface route is `apps/audience/src/routes/AudienceReplayRoute.tsx`
  (`/a/replay/:sessionId`, `apps/audience/src/App.tsx:195–196`); its `ready`
  branch renders `apps/audience/src/replay/ReplayPlaybackContainer.tsx`, which
  receives the full ascending event log as its `events` prop
  (`ReplayPlaybackContainer.tsx:69–84`).

**Pending:** none — the destination live route, the replay surface, and the
inverse link are all on `main`. `sl_e2e` *depends on* this task (it drives the
full round-trip flow), not the other way round.

## What this task is

Add a **"Go live"** affordance to the audience **replay surface**
(`/a/replay/:sessionId`) that returns the viewer to the **live audience panel**
(`/a/sessions/:sessionId`) — the inverse of the shipped audience→replay link.
The affordance is shown **only when the underlying session is still live** (its
`ended_at` is unset); once the session has ended there is no live feed to return
to, so the link is **absent**. The affordance is a plain link — no confirm, no
modal, no state change. Its label and accessible name are localized in
en-US / pt-BR / es-419 (ADR 0024).

The replay surface today loads only the saved event **log** (via
`useSessionEventLog`, `AudienceReplayRoute.tsx:44`); it does **not** fetch
session metadata, so it has no `ended_at` field in hand. This task derives the
live/ended state from the **already-loaded log** — the same source the server
projection uses — via a small pure helper, and renders the link only when the
log shows the session is still open (**D2**).

The link mounts as a **corner overlay** on the replay surface (top-left, clear
of the existing top-right chapter index and the bottom playback-controls bar of
`ReplayPlaybackContainer`), reusing the compact affordance palette the inverse
audience link uses. Unlike the inverse link it opens **in the same tab** (a
"return" navigation), because the replay surface holds **no** live WS
subscription to preserve (**D1**).

## Why it needs to be done

The audience→replay link (shipped) lets a viewer on the live feed flip to the
replay to review the log-so-far. Without this task that trip is one-way: a
viewer on the replay surface — whether they arrived via the live link's new tab,
the discovery list's "see replay", or a shared replay URL — has no in-surface
way back to the live feed while the session is still running. The operator
registered the live↔replay round trip on 2026-06-13
(`tasks/77-session-lifecycle.tji:18–21`); the `.tji` note for the inverse link
pairs the two explicitly ("Pairs with the 'go live' return link … for a round
trip"). Downstream:

- `sl_e2e` (`session_lifecycle.sl_e2e`, `depends !sl_replay_navigation`,
  `tasks/77-session-lifecycle.tji:101–105`) drives the full cross-surface flow —
  *"the 'go live' link returns from replay to the audience panel while live and
  is absent once ended"* (`tasks/77-session-lifecycle.tji:105`) — across the
  compose stack with both routes loaded.
- `sl_docs` (`session_lifecycle.sl_docs`,
  `tasks/77-session-lifecycle.tji:108–112`) folds the live↔replay cross-links
  (this link included) into `DESIGN.md` / `docs/architecture.md` /
  `docs/audience.md` and runs the ADR/refinement amendment pass.

## Inputs / context

Real file paths with line numbers (verified against the shipped replay surface
and the inverse link):

- **Mount point — the replay surface's `ready` render:**
  `apps/audience/src/replay/ReplayPlaybackContainer.tsx:217–342` — the return
  block: a `relative h-screen w-screen` wrapper (line 218) holding
  `<GraphView … />` (line 219), the **top-right** chapter index overlay
  (`absolute right-4 top-4 …`, lines 226–236), and the **bottom** controls bar
  (`absolute inset-x-0 bottom-0 …`, lines 238–340). The go-live link mounts here
  as a new sibling corner overlay in the **top-left** (clear of both existing
  overlays). The container already receives `sessionId` and the full `events`
  log as props (`ReplayPlaybackContainer.tsx:86–90`); the `relative` wrapper
  anchors `absolute`-positioned overlay children (the chapter index and controls
  are the precedent).
- **Liveness source — the loaded event log:**
  - `apps/audience/src/routes/AudienceReplayRoute.tsx:44` — `const { status,
    events, retry } = useSessionEventLog(sessionId ?? '')`. The `ready` branch
    (lines 113–119) passes `events` straight to `ReplayPlaybackContainer`. The
    route is the URL/decision layer that already derives `initialPosition`
    (line 49) and threads it down — the same layer that derives liveness here
    (**D2/D3**).
  - `packages/shared-types/src/events.ts:135,147` — the `session-ended` and
    `session-restarted` event kinds; `eventEnvelopeSchema`
    (`events.ts:904–918`) carries `kind` and `sequence`. The replay loader
    returns the **complete** log including these lifecycle events (the
    `sl_restart_endpoint` note required the replay loader to *tolerate* the
    `session-restarted` kind; both kinds are persisted events surfaced by
    `GET /sessions/:id/events`). `GraphView` ignores non-graph kinds, so they
    are present in `events` but render nothing — exactly the data this helper
    reads.
  - `apps/server/src/projection/replay.ts:117–147` — the **server** projection's
    `handleSessionEnded` / `handleSessionRestarted` set `sessionState` to
    `'ended'` / `'open'`. The client liveness helper (**D2**) mirrors this
    last-lifecycle-event rule, so its result equals the session's `ended_at IS
    NULL` (live) state without a metadata fetch.
- **Anchor template (the direct inverse, the closest match):**
  `apps/audience/src/routes/AudienceReplayLink.tsx:47–72` — `useTranslation()`,
  a stable `data-testid`, `href`, `aria-label={t('…ariaLabel')}`, label span
  `{t('…label')}`, and the **compact affordance palette** (the `LINK_CLASSES`
  const at line 50): `flex items-center gap-1.5 rounded border border-slate-300
  bg-white px-2 py-1 text-sm text-slate-700 focus-visible:outline
  focus-visible:outline-2 focus-visible:outline-offset-2
  focus-visible:outline-blue-700`. The go-live component reuses this exact anchor
  semantics, swapping the namespace to `audience.goLiveLink.*`, swapping the href
  to `/a/sessions/${sessionId}`, **dropping** `target="_blank"`/`rel`
  (same-tab return, **D1**), and using the top-left corner position
  (`absolute top-6 left-6 pointer-events-auto`).
- **The href the link must produce:** `/a/sessions/${sessionId}`,
  locale-unprefixed — the live audience route. Built **inline** in the audience
  app, not via the discovery `joinLiveHref` helper
  (`apps/root/src/discovery/joinLiveHref.ts:34–58`), which lives in `apps/root`,
  is coupled to the discovery-row shape, and takes a `role` to choose among
  surfaces — wrong for this call site (**D5**; same reasoning the inverse link's
  D2 gave for not reusing `seeReplayHref`).
- **OBS no-input audit (lives on the live route, not the replay surface):**
  `apps/audience/src/mount.test.tsx:243–288` — the OBS audit targets the
  broadcast-clean **live** route; the replay surface is an operator/viewer
  review surface (it already carries a full playback-controls bar with buttons,
  a range input, and a `<select>`), so this audit does not constrain the replay
  surface. No OBS constraint applies to this task.
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — the audience
  block already holds `audience.replayLink` (the live→replay link,
  `en-US.json:1121`) and `audience.replay` (the replay-playback controls,
  `en-US.json:1316`). Add a new `audience.goLiveLink` block (`{ label,
  ariaLabel }`) in all three locales, structurally modeled on
  `audience.replayLink`. **Name note:** `audience.goLiveLink` is deliberately
  distinct from `audience.replayLink` (the inverse direction) and from
  `audience.replay` (the playback controls).
- **Component-test model:**
  `apps/audience/src/routes/AudienceReplayLink.test.tsx` (render + localized
  label/aria + `href` assertion + i18n parity across all three locales) — the
  direct template, adapted to the `audience.goLiveLink` namespace and the
  same-tab (no `target`) contract.
- **e2e model + project:**
  - `tests/e2e/audience-replay.spec.ts` — reaches the replay surface for seeded
    synthetic sessions (authenticated, anonymous-public, locale-prefixed) and
    asserts the replayed graph renders; the seeding/reach model for the thin
    go-live presence spec (it already exercises both live and ended synthetic
    sessions on the replay surface).
  - `playwright.config.ts:515–520` — the `chromium-audience-replay` project
    (single `locale: 'en-US'`, `testMatch: /audience-replay\.spec\.ts$/`),
    whose `testMatch` this task widens to also accept
    `audience-replay-go-live.spec.ts` (**D6**) — the same widening pattern the
    audience projects use throughout (`chromium-audience-skeleton` already
    accepts `audience-replay-link`, line 487).
- **ADRs:**
  - [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)
    — replay visibility is enforced at the server data layer; the UI never
    decides visibility. The **destination** (the live route) re-enforces its own
    visibility at its WS/data load (**D4**).
  - [`0029`](../../../docs/adr/0029-anonymous-websocket-subscribe-for-public-sessions.md)
    — anonymous-WS subscribe for public **live** sessions
    (`canSeeSessionAnonymously`: `privacy='public' AND ended_at IS NULL`); the
    existence-non-leak `not-found`/`<PrivateSessionCta>` path on the live route
    (**D4**).
  - [`0043`](../../../docs/adr/0043-client-side-replay-position-navigation-in-shell.md)
    — replay position navigation lives in `@a-conversa/shell`; this task touches
    no position state (the link is navigation away from the surface), so it adds
    nothing there (**D3**).
  - [`0024`](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md) —
    required locales en-US/pt-BR/es-419, catalog-per-locale.
  - [`0026`](../../../docs/adr/0026-micro-frontend-root-app.md) — `/a/*` →
    audience SurfaceHost dispatch; the live and replay routes share the audience
    bundle.
  - [`0040`](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)
    — automated axe coverage; a static anchor adds no overlay-gate, so existing
    replay-surface accessibility holds and the thin spec adds an axe scan with
    the link present.
  - [`0022`](../../../docs/adr/0022-no-throwaway-verifications.md) — all tests
    durable and committed.

## Constraints / requirements

1. **The affordance lives on the replay surface** (`/a/replay/:sessionId`),
   mounted as a **new sibling corner overlay** inside
   `ReplayPlaybackContainer`'s return block
   (`ReplayPlaybackContainer.tsx:217–342`), positioned **top-left**
   (`absolute top-6 left-6 pointer-events-auto`) — clear of the top-right
   chapter index and the bottom controls bar. It is **not** added to the
   loading / unavailable / sign-in branches of `AudienceReplayRoute` (no log,
   so no liveness signal and nothing to return from).
2. **It is shown only when the underlying session is still live** — i.e. when
   the loaded event log shows the session is open (`ended_at` unset). When the
   session has ended the link is **absent** (not disabled): there is no live
   feed to return to (**D2**). The live/ended determination is derived from the
   loaded log (**D2**), not from a new fetch.
3. **It is a link, not a button** — read-only navigation, **no confirm dialog,
   no modal**. An `<a>` element with a visible focus ring.
4. **It opens in the same tab** (a "return" navigation): a plain `<a href>` with
   **no** `target="_blank"`. The replay surface holds **no** live WS
   subscription (it is fed from a static saved log via `useSessionEventLog`), so
   navigating away costs nothing to preserve — unlike the inverse link, which
   needed a new tab to keep the live feed's WS subscription alive (**D1**).
5. **The href is `/a/sessions/${sessionId}`, locale-unprefixed** — built
   directly in the audience app, not via the discovery `joinLiveHref` helper
   (**D5**). The live route negotiates its own locale from the URL.
6. **No client-side visibility gate beyond the liveness check.** The destination
   live route re-enforces visibility at its own WS/data load (ADR 0045/0029): a
   viewer who can see the replay and the session is live can see the live feed
   (an anonymous viewer only reaches a replay for a **public** session, and a
   public live session is anonymously viewable; an authenticated viewer who
   passes `canSeeSession` for the replay passes it for the live feed). If a
   viewer somehow cannot, the live route shows `<PrivateSessionCta>` /
   `not-found` — never a leak. The UI never decides visibility (**D4**).
7. **Role-aware routing is out of scope.** The link always lands the **audience**
   panel (`/a/sessions/:id`); moderators and debaters reach their own live
   surfaces from the session list (per the `.tji` note,
   `tasks/77-session-lifecycle.tji:97`).
8. **Localized in all three locales** (ADR 0024): the label and aria-label are
   added to `en-US.json`, `pt-BR.json`, `es-419.json` under
   `audience.goLiveLink`. These are plain UI chrome, **not** methodology
   vocabulary, so this task does **not** inherit the
   `frontend_i18n.i18n_methodology_glossary` glossary-review dependency (same
   reasoning as the three replay-link siblings).
9. **Accessible (ADR 0040):** a standard anchor with an accessible name, a
   visible focus ring, and dark text on a solid light chip (sufficient
   contrast). Adding a static link introduces no overlay-gate, so existing
   replay-surface axe coverage continues to hold; the thin Playwright spec
   (criterion 4) adds an axe scan with the link present.

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component and helper behavior are pinned with Vitest +
Testing-Library per the established audience-UI convention; the user-visible
reachable surface and the axe gate are pinned with Playwright per **ADR 0008** /
**ADR 0040**.

1. **Liveness-helper unit test (Vitest)** for the pure helper that derives
   live/ended from the loaded log (a new small module, e.g.
   `apps/audience/src/replay/sessionLiveness.ts`, with
   `sessionLiveness.test.ts`):
   - a log with **no** `session-ended` event → **live** (`true`);
   - a log ending in `session-ended` (no later `session-restarted`) → **ended**
     (`false`);
   - a log with `session-ended` **followed by** `session-restarted` at a higher
     sequence → **live** (`true`) — the reopen case the projection mirrors
     (`apps/server/src/projection/replay.ts:117–147`);
   - an empty log → **live** (`true`) — a started session with no lifecycle
     terminator is open;
   - the determination uses the **latest** lifecycle event by `sequence`, not
     array order (an explicit out-of-order fixture pins this).
2. **Component tests (Vitest + RTL)** for the go-live link (a new
   `apps/audience/src/routes/AudienceGoLiveLink.test.tsx`, modeled on
   `AudienceReplayLink.test.tsx`):
   - the link renders with its **localized label** and **localized aria-label**
     (resolved from the real catalogs), and is keyboard-focusable (a real
     `<a href>`, exposed with role `link`);
   - its `href` is exactly `/a/sessions/${sessionId}` for the rendered
     `sessionId` (locale-unprefixed);
   - it carries **no** `target="_blank"` (the same-tab return contract,
     requirement #4);
   - **i18n parity:** the `audience.goLiveLink` keys resolve in all three
     locales.
3. **Conditional-render test (Vitest + RTL)** at the surface seam — render the
   replay `ready` view (`ReplayPlaybackContainer`, or `AudienceReplayRoute`'s
   ready branch, whichever owns the liveness decision per **D3**) with:
   - a **live** event log → the `audience-go-live-link` testid is present;
   - an **ended** event log → the testid is **absent**.
   This pins requirement #2 at the integration boundary (not just the helper).
4. **Localization completeness:** the new `audience.goLiveLink.{label,
   ariaLabel}` keys exist in **all three** catalogs (`en-US`, `pt-BR`,
   `es-419`) with no missing keys, and do not collide with the existing
   `audience.replayLink.*` or `audience.replay.*` blocks.
5. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/audience-replay-go-live.spec.ts`, modeled on
   `audience-replay.spec.ts`): reach the replay surface for a seeded **live**
   synthetic session and assert the **Go-live link is present** in the top-left
   corner overlay with its localized label and an `href` ending
   `/a/sessions/<sessionId>`; reach the replay surface for a seeded **ended**
   synthetic session and assert the link is **absent**. Run an **axe scan**
   (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040) over the
   replay view with the link present. **Single locale en-US** per the audience
   e2e convention (cross-locale text is pinned at the catalog-parity + component
   layers); the spec is added by **widening the existing
   `chromium-audience-replay` `testMatch` regex** (`playwright.config.ts:516`)
   to accept `audience-replay-go-live.spec.ts` — **no new project** (**D6**).
   The spec **asserts presence/absence + destination from the replay route**; it
   does **not** follow the link into the live feed — the "go-live returns to the
   audience panel and the live graph renders" assertion is owned by `sl_e2e`
   (criterion 6). This spec is **not** deferred: the replay surface renders the
   link and is reachable today, so per the UI-stream e2e policy a thin inline
   presence/absence spec is the right call.
6. **The full cross-surface round-trip flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_replay_navigation`). Its `.tji` note already enumerates *"the
   'go live' link returns from replay to the audience panel while live and is
   absent once ended"* (`tasks/77-session-lifecycle.tji:105`) — the navigation
   that lands the live audience feed and renders the live graph, which this
   single-route presence/absence spec does not follow. **No new deferral debt to
   register** — `sl_e2e` already exists and already names this scenario; this
   refinement only narrows what stays local (link presence/absence + href + axe
   on the replay route) versus what `sl_e2e` owns (the navigation that lands the
   live feed).
7. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the affordance is a same-tab "return" link, not a new-tab link.** The
  inverse audience→replay link opens a **new tab** (`target="_blank"`) precisely
  to keep the live route's WS subscription alive behind the replay
  (`AudienceReplayLink.tsx:10–14`). That reason **does not apply in reverse**:
  the replay surface holds **no** live subscription — it is fed from a static
  saved log via `useSessionEventLog` (`AudienceReplayRoute.tsx:44`), so
  navigating away preserves nothing. "Return to the audience panel" (the `.tji`
  note's wording) is most faithfully a same-tab navigation that replaces the
  replay view. So this is a plain `<a href="/a/sessions/:id">` with **no**
  `target`/`rel`. **Alternative rejected:** mirroring the inverse link's
  `target="_blank"` for symmetry — it would accumulate tabs and contradicts
  "return"; the new-tab choice was a means to an end (subscription preservation)
  that is absent here, not a value in itself.

- **D2 — derive live/ended from the already-loaded event log; do NOT fetch
  session metadata.** The replay surface loads only the event log; it has no
  `ended_at` in hand. Rather than add a second network call, a small pure helper
  computes liveness from the loaded `events`: the session is **live** iff the
  **latest** session-lifecycle event by `sequence` is not `session-ended` (i.e.
  no `session-ended`, or a `session-restarted` follows the last `session-ended`).
  This is exactly the rule the server projection applies
  (`apps/server/src/projection/replay.ts:117–147`, `handleSessionEnded` /
  `handleSessionRestarted`), so the result equals the session's `ended_at IS
  NULL` state. The log is the complete head frame and is already in memory, so
  the derivation is zero-cost and authoritative-equivalent.
  **Alternatives rejected:** (a) fetch `GET /api/sessions/:id` for the
  authoritative `ended_at` — an extra round-trip, an extra loading/error branch
  in the route, and a second visibility surface, for data already derivable from
  the loaded log; (b) extend `useSessionEventLog` / the
  `GET /sessions/:id/events` response to carry session metadata — changes the
  loader contract and the events-endpoint response shape, crossing the
  HTTP/replay protocol seam (which would pull in Cucumber per the backend
  policy) for a navigation hint; out of scope and disproportionate.

- **D3 — the route (the decision layer) derives liveness; the container renders
  the overlay.** `AudienceReplayRoute` already reads `events` and derives
  `initialPosition` (`AudienceReplayRoute.tsx:44,49`), threading derived values
  into the presentational `ReplayPlaybackContainer`. Liveness follows the same
  seam: the route computes `isLive` from the loaded log via the **D2** helper and
  passes it as a new prop; the container renders the go-live overlay only when
  `isLive` is true. This keeps the container presentational over its props and
  the route as the single owner of log-derived decisions. The conditional-render
  test (criterion 3) pins the seam. **Alternative considered:** compute liveness
  inside the container from its `events` prop — also workable (the container has
  `events`), but it spreads log-derivation across two components; concentrating
  it at the route mirrors the existing `initialPosition` precedent. Touches no
  position state, so ADR 0043's `@a-conversa/shell` position primitives are
  unaffected.

- **D4 — no client-side visibility gate beyond the liveness check; the
  destination re-enforces visibility.** ADR 0045 puts the replay/live privacy
  boundary at the server data layer ("the UI never decides visibility"). The set
  of viewers who can see this replay **and** for whom the session is live is a
  subset of those who can see the live feed: an anonymous viewer only reaches a
  replay for a **public** session (`canReplaySessionAnonymously`), and a public
  **live** session is anonymously viewable (`canSeeSessionAnonymously`,
  ADR 0029); an authenticated viewer passing `canSeeSession` for the replay
  passes the same predicate at the live feed. If a viewer somehow cannot reach
  the live feed, the live route shows `<PrivateSessionCta>` / the existence-
  non-leak `not-found` — never a leak. So the link is never "dead" for a viewer
  who can act on it, and no client gate is needed beyond the liveness condition
  (which is a UX/relevance decision, not a privacy decision).
  **Alternative rejected:** replicating any visibility predicate client-side —
  duplicates server logic the UI must not own (mirrors the inverse link's D3).

- **D5 — construct the href directly as `/a/sessions/${sessionId}`; do not reuse
  `joinLiveHref`.** The discovery helper
  (`apps/root/src/discovery/joinLiveHref.ts:34–58`) lives in the `apps/root`
  bundle, is coupled to the discovery-row shape, and takes a `role` to choose
  among moderator/participant/audience surfaces — none of which fits a
  fixed-destination audience link in the audience bundle. The href is a trivial
  same-origin string; building it inline matches the inverse link's D2 and the
  per-bundle "each surface owns its own cross-surface URLs" precedent.
  **Alternative rejected:** lifting a shared `audienceSessionHref(sessionId)` (or
  the long-discussed `replayHref`) helper into `@a-conversa/shell` now — a pure
  refactor with no behavior change; if a second consumer appears it belongs to
  the `sl_docs` amendment pass / a future tidy-up, not this feature leaf
  (consistent with the inverse link's D2).

- **D6 — thin inline Playwright spec (presence/absence + href + axe) in the
  single en-US `chromium-audience-replay` project via `testMatch` widen; the
  cross-surface round-trip is owned by the existing `sl_e2e`.** The replay
  surface renders the link and is reachable today, so full deferral is not the
  sanctioned path (UI-stream e2e policy). The single-route contract (localized
  label, `/a/sessions/:id` href, no `target`, presence-when-live /
  absence-when-ended, axe) is pinned here, against the **replay** project (where
  the replay surface is already reached and seeded —
  `tests/e2e/audience-replay.spec.ts`), not the `chromium-audience-skeleton`
  live-route project that hosts the inverse link's spec. **The audience e2e
  convention is single-locale en-US** (every audience project runs at
  `locale: 'en-US'`), so this widens `chromium-audience-replay`'s `testMatch`
  (`playwright.config.ts:516`) rather than adding per-locale projects — the same
  widening pattern the audience projects already use. The one thing a
  single-route spec cannot do — follow the link to the live feed and assert the
  live graph renders — is owned by `sl_e2e`, the pre-planned, budgeted (1.5d)
  lifecycle e2e task whose `.tji` note **already enumerates** exactly that
  (`tasks/77-session-lifecycle.tji:105`). **No new deferral debt is
  registered.**

- **D7 — no new ADR.** This task composes existing seams only: the inverse
  link's anchor shape (`AudienceReplayLink`), the replay surface's corner-overlay
  layout (`ReplayPlaybackContainer`'s chapter index + controls overlays), the
  in-bundle live route (ADR 0026 / `aud_session_url`), the server-side
  visibility gate (ADR 0045 / ADR 0029), and the i18n catalog recipe
  (ADR 0024). The one genuinely new computation — deriving live/ended from the
  loaded log — is a small pure helper that mirrors the **existing** server
  projection rule (`projection/replay.ts:117–147`), not a new architectural
  seam, so it stays a refinement Decision (**D2**), not an ADR. The amendment
  pass that folds the live↔replay cross-links into `DESIGN.md` /
  `docs/architecture.md` / `docs/audience.md` and updates ADR 0045's scope note
  is owned by `sl_docs` (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- Added `apps/audience/src/replay/sessionLiveness.ts` — pure `isSessionLive(events)` helper mirroring the server projection liveness rule (D2).
- Added `apps/audience/src/replay/sessionLiveness.test.ts` — 5-case unit matrix (no `session-ended` → live; ends with `session-ended` → ended; `session-ended` then `session-restarted` → live; empty log → live; out-of-order fixture pins sequence-based resolution).
- Added `apps/audience/src/routes/AudienceGoLiveLink.tsx` — top-left corner overlay `<a href="/a/sessions/${sessionId}">` with localized `label`+`ariaLabel`, no `target="_blank"` (same-tab return, D1), compact affordance palette matching the inverse `AudienceReplayLink`.
- Added `apps/audience/src/routes/AudienceGoLiveLink.test.tsx` — component + i18n parity tests (localized label/aria, href correctness, no `target`, all three locales).
- Edited `apps/audience/src/routes/AudienceReplayRoute.tsx` — derives `isLive` via `isSessionLive(events)` and passes it as a prop (D3).
- Edited `apps/audience/src/replay/ReplayPlaybackContainer.tsx` — accepts `isLive` prop, renders the go-live overlay when `true`.
- Edited `apps/audience/src/routes/AudienceReplayRoute.test.tsx` — cases (i) live log → `audience-go-live-link` present, (j) ended log → testid absent (pins D3 seam).
- Edited `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — added `audience.goLiveLink.{label,ariaLabel}` in all three locales.
- Added `tests/e2e/audience-replay-go-live.spec.ts` — Playwright spec: live→link present (label + `/a/sessions/:id` href + no `target`), ended→absent, axe WCAG A/AA scan (D6, no new e2e project).
- Edited `playwright.config.ts` — widened `chromium-audience-replay` `testMatch` to accept `audience-replay-go-live.spec.ts` (D6).
