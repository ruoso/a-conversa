// Playwright configuration for `a-conversa`.
//
// Refinement: tasks/refinements/frontend-i18n/i18n_testing.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md,
//              docs/adr/0022-no-throwaway-verifications.md,
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
// TaskJuggler: frontend_i18n.i18n_testing
//
// **Single-origin deployment.** The Fastify server serves the moderator's
// built `dist/` at `/` (see `apps/server/src/routes/static-frontends.ts`)
// alongside the JSON / WebSocket API. Playwright tests therefore drive
// a single URL (`http://localhost:3000` by default) — no separate Vite
// preview, no CORS shim. The compose stack (`make up`) brings up the
// app exactly the way a real client would meet it.
//
// **Why `webServer` is unset.** Auto-starting the compose stack from
// `webServer` is tempting but couples the test process to docker. We
// keep the responsibility separate: the dev brings up `make up` (or
// CI brings it up explicitly), and the runner just connects. This:
//
//   - Keeps `pnpm run test:e2e` fast on iteration (server is already up).
//   - Lets the CI job own teardown via `make down-v` so cleanup is
//     guaranteed even on Playwright failures.
//   - Avoids the "Playwright crashed; compose left running" footgun.
//
// **Per-locale projects.** One Chromium project per `SUPPORTED_LOCALES`
// entry pre-seeds the `aconversa_locale` cookie before the SPA loads. The cookie is the
// first signal `negotiateAuthenticatedLocale()` reads, so the SPA's
// initial paint already uses the project's locale — exactly the path a
// returning user would take.
//
// **Artifacts on failure.** Traces, screenshots, and videos are
// retained on failure only (no green-run cost). The HTML reporter
// writes to `playwright-report/` (already gitignored); test artifacts
// (traces, videos, screenshots) land under `test-results/`.

import { defineConfig, devices } from '@playwright/test';

import { LOCALE_COOKIE_NAME, SUPPORTED_LOCALES } from '@a-conversa/i18n-catalogs';

import { AUTH_STORAGE_STATE_PATH } from './tests/e2e/fixtures/auth-storage-path';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

// Derive the cookie's `domain` attribute from the base URL so the
// pre-seeded cookie matches the host the tests load. Localhost is the
// common case; CI overrides via PLAYWRIGHT_BASE_URL only if it points
// at a non-localhost ingress.
const cookieDomain = new URL(BASE_URL).hostname;

/**
 * Build a `storageState` object that pre-seeds the `aconversa_locale`
 * cookie for a given locale. Playwright treats `storageState` as either
 * a path to a JSON file or an inline object — we use the inline form
 * so the per-project setup stays declarative and reproducible without
 * touching the filesystem.
 *
 * The cookie attributes match what `persistLocale()` in
 * `packages/i18n-catalogs/src/negotiation.ts` writes from the SPA at
 * runtime: `Path=/`, `SameSite=Lax`, value is the canonical tag. We
 * do not set `Secure` because the dev compose stack is plain HTTP;
 * production deployments serve over HTTPS and the cookie value the
 * SPA itself sets will carry `Secure`. The pre-seeded cookie just
 * has to be readable by `document.cookie` before the SPA boots.
 */
function localeStorageState(locale: (typeof SUPPORTED_LOCALES)[number]): {
  cookies: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    expires: number;
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'Strict' | 'Lax' | 'None';
  }>;
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
} {
  return {
    cookies: [
      {
        name: LOCALE_COOKIE_NAME,
        value: locale,
        domain: cookieDomain,
        path: '/',
        // Far-future expiry; Playwright requires `expires` (-1 means
        // session cookie). Use one-year-from-now in epoch seconds.
        expires: Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60,
        httpOnly: false,
        secure: false,
        sameSite: 'Lax',
      },
    ],
    origins: [],
  };
}

export default defineConfig({
  testDir: 'tests/e2e',
  // Specs that don't need a browser (the legacy `hello.spec.ts`
  // arithmetic smoke) live next to specs that do. Each per-locale
  // project filters with a `testMatch` so cross-locale specs run
  // three times (once per project) while non-browser specs run once
  // under the default project.
  fullyParallel: true,
  // `forbidOnly: !!process.env.CI` — a `.only` left in a spec must
  // not pass CI silently.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Workers default to the runner's CPU count; cap on CI to avoid
  // contention with the compose stack on a small runner. When unset
  // Playwright picks half the available CPUs which is the right
  // default for local dev — so we only set `workers` under CI.
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  // No `webServer` block: tests run against whatever is at `baseURL`.
  // Locally: `make up` brings up postgres + authelia + app; then
  // `pnpm run test:e2e`. CI: the `e2e-playwright` job runs `make up`
  // explicitly and tears down via `make down-v` on success and failure.
  projects: [
    // Decision-only smoke (no browser). The legacy `hello.spec.ts`
    // proves the runner discovers TypeScript specs; per ADR 0008 it
    // does not use the `page` fixture and does not need a browser.
    // Kept under its own project so per-locale projects don't run it
    // three times.
    {
      name: 'smoke-node',
      testMatch: /hello\.spec\.ts$/,
    },
    // Per-locale Chromium projects. Each pre-seeds the
    // `aconversa_locale` cookie so the SPA's first paint uses the
    // project's locale. The same spec runs once per project; the
    // `locale` test annotation passes through via `process.env` so
    // assertions can look up the expected localized strings.
    ...SUPPORTED_LOCALES.map((locale) => ({
      name: `chromium-${locale}`,
      testMatch: /i18n-moderator-smoke\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        // The browser's own `Accept-Language` is a fallback signal
        // for `navigator.languages`; setting it here matches what a
        // user with that locale's browser would send. The cookie is
        // the dominant signal (cookie > navigator.languages in
        // `negotiateAuthenticatedLocale`), but matching both means
        // the spec exercises a self-consistent client profile.
        locale,
        storageState: localeStorageState(locale),
      },
      metadata: { locale },
    })),
    // Full OIDC handshake project. Drives `tests/e2e/auth-flow.spec.ts`
    // against the dev compose stack's Authelia binary. Refinement:
    // `tasks/refinements/backend/auth_flow_integration.md`.
    //
    // - `ignoreHTTPSErrors: true` scoped to this project ONLY. The
    //   OIDC redirect crosses `https://authelia.aconversa.local:9091`
    //   which uses a self-signed cert (`infra/authelia/tls/cert.pem`).
    //   The other projects (smoke-node, chromium-<locale>) keep their
    //   strict-cert posture so a future HTTPS regression in the
    //   moderator surface still surfaces.
    // - The spec uses `test.describe.serial(...)` to pin the
    //   scenario order (new-user must precede returning-user because
    //   the first run is what creates the users-table row). No
    //   per-project parallelism cap is needed — the serial wrapper
    //   guarantees the scenarios run on one worker.
    // - The auth flow is locale-agnostic (the OIDC handshake carries
    //   no locale signal). Running the spec three times under three
    //   locales would triple wall-clock cost for zero signal — see
    //   the refinement's Decisions block.
    {
      name: 'chromium-auth',
      testMatch: /auth-flow\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        ignoreHTTPSErrors: true,
      },
    },
    // One-time auth bootstrap. Drives a single OIDC dance for `alice`
    // and writes the resulting cookie jar to `AUTH_STORAGE_STATE_PATH`.
    // Every downstream project that needs an authed page declares this
    // as a `dependencies` entry; Playwright runs setup once per
    // dependency relationship, before the dependents start. Previously
    // each test ran its own `loginAs`, which fanned ~30 OIDC dances
    // through the dev Authelia container per suite and tripped the
    // per-IP rate limiter (the rate-limit rejection surfaces inside
    // `openid-client` as `OAUTH_RESPONSE_IS_NOT_CONFORM` → 500 on
    // `/api/auth/callback`, which in turn made `loginAs` fail with a
    // misleading `auth-pending-cookie-invalid` envelope from the
    // follow-up `POST /api/auth/screen-name` — the failure surface
    // that motivated the change). Sharing one cookie jar across the
    // suite drops the dance count back to one per consuming project.
    //
    // The setup uses `chromium-create-session`'s profile (single
    // locale en-US, ignoreHTTPSErrors for the Authelia self-signed
    // cert, pre-seeded en-US locale cookie) because every consuming
    // project happens to share that profile; if a future consumer
    // needs a different profile, add a second setup project rather
    // than parameterising this one.
    {
      name: 'setup-auth',
      testMatch: /global-auth\.setup\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: localeStorageState('en-US'),
      },
    },
    // Hover-details e2e (mod_hover_details). Drives the moderator's
    // operate route, seeds synthetic node + edge events into the
    // Zustand WS store via `window.__aConversaWsStore` (dev-only
    // attachment in `apps/moderator/src/main.tsx`), and asserts the
    // popover content + click-through / focus-visible behaviour.
    //
    // - Single locale (en-US) for deterministic content-text assertions.
    //   The cross-locale popover-content matrix is covered by the
    //   Vitest cases in `HoverPopover.test.tsx`.
    // - `ignoreHTTPSErrors: true` mirrors `chromium-auth` because the
    //   OIDC redirect crosses the self-signed cert on
    //   `authelia.aconversa.local`.
    // - `storageState` loads the bootstrap auth jar from
    //   `setup-auth`. `loginAs` short-circuits on the resulting
    //   `/api/auth/me === 200` probe so the per-test OIDC dance never
    //   runs.
    {
      name: 'chromium-moderator-hover',
      testMatch: /moderator-hover-details\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Annotation-endpoint canvas rendering e2e
    // (mod_render_annotation_endpoint_edges). Drives the moderator's
    // operate route, seeds a node + annotation + annotation-endpoint
    // edge into the Zustand WS store via `wsStoreSeed.ts`, and asserts
    // both the host statement node AND the promoted annotation node
    // surface alongside the host pseudo-edge. Same browser profile as
    // `chromium-moderator-hover` — the seeded text is locale-independent
    // (the spec asserts test-ids, not catalog content), so single-locale
    // is enough.
    {
      name: 'chromium-moderator-annotation-endpoint',
      testMatch: /annotation-endpoint-rendering\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Annotation-endpoint propose-gesture e2e
    // (mod_propose_annotation_endpoint_gestures). Drives the
    // moderator's operate route, seeds an annotation-endpoint edge
    // into the Zustand WS store via `wsStoreSeed.ts`, then exercises
    // two propose-side gestures: (1) drag from a promoted annotation
    // node onto a statement node to open `<DrawEdgeRolePicker>` with
    // the kind-discriminated data-attributes; (2) click an annotation
    // node during capture to stage it as the capture target on
    // `<CaptureTargetChip>`. Same browser profile as
    // `chromium-moderator-annotation-endpoint` — same seed seam, same
    // single-locale rationale (data-attribute / content assertions).
    {
      name: 'chromium-moderator-annotation-endpoint-gestures',
      testMatch: /annotation-endpoint-gestures\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Annotation context-menu e2e
    // (mod_annotation_context_menu). Drives the moderator's operate
    // route, seeds a host node + promoted annotation via `wsStoreSeed.ts`,
    // then right-clicks the annotation node and asserts the dedicated
    // annotation menu opens with `data-target-kind="annotation"` and the
    // two v1 items (`annotate`, `meta-disagree`). Picking each item
    // opens the `<AnnotateSubmenu>` with `data-target-kind="annotation"`.
    // Same browser profile and single-locale rationale as the rest of
    // the annotation-endpoint family.
    {
      name: 'chromium-moderator-annotation-context-menu',
      testMatch: /annotation-context-menu\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Graph layout e2e (mod_layout_engine_choice, ADR 0025). Drives the
    // moderator's operate route, seeds a 6-node / 5-edge claim+evidence
    // +rebut fixture into the Zustand WS store, and asserts: pairwise
    // non-overlap of rendered cards, source.y < target.y for every
    // edge under rankdir=TB, and ≤ 2 px drift of original cards when
    // one incremental node + edge is seeded (the position-cache
    // stability contract). Same locale / ignoreHTTPSErrors profile as
    // `chromium-moderator-hover` — the layout assertions are locale-
    // independent (positions, not text), so single-locale is enough.
    {
      name: 'chromium-moderator-layout',
      testMatch: /moderator-graph-layout\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Create-session whole-flow e2e (mod_create_session_form) and
    // moderator capture-pane e2e (mod_capture_text_input). Both specs
    // need the same browser profile (single locale en-US,
    // ignoreHTTPSErrors for the OIDC self-signed cert, pre-seeded
    // en-US locale cookie) and both reach the operate route via the
    // create-session login → POST /api/sessions → navigate chain.
    // Sharing the project keeps the per-locale-times-spec matrix
    // bounded; the capture-pane spec joins this project per the
    // `mod_capture_text_input` refinement Decision §8.
    //
    // - Single locale (en-US) for deterministic title/button assertions
    //   and label / helper text assertions on the capture pane.
    //   The cross-locale title / capture-text-input text is pinned at
    //   the catalog parity layer; the whole-flow chain is locale-
    //   independent.
    // - `ignoreHTTPSErrors: true` mirrors `chromium-auth` because the
    //   OIDC redirect crosses the self-signed cert on
    //   `authelia.aconversa.local`.
    {
      name: 'chromium-create-session',
      testMatch:
        /(create-session-flow|moderator-capture|moderator-real-capture-flow|invite-participants-flow|moderator-proposed-entity-canvas-visibility|moderator-warrant-elicitation-mode|moderator-snapshot|moderator-diagnostic-flag-pane)\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // End-session lifecycle action e2e
    // (session_lifecycle.sl_mod_lifecycle_actions.sl_mod_end_action,
    // refinement `tasks/refinements/session_lifecycle/sl_mod_end_action.md`).
    // Three per-locale projects so the localized End-session button label
    // and confirm-dialog title are exercised in en-US / pt-BR / es-419
    // (ADR 0024), plus the dialog-open axe gate (ADR 0040). Unlike the
    // unauthenticated `chromium-<locale>` smoke projects, this surface is
    // behind auth (the operate route), so each project loads alice's
    // bootstrap jar via `setup-auth` (which carries an en-US locale
    // cookie) — the spec overrides the `aconversa_locale` cookie to the
    // project's locale in a `beforeEach` so the SPA's first paint matches.
    // Same `ignoreHTTPSErrors` posture as the sibling authed projects for
    // the OIDC self-signed cert crossed during the setup dance.
    ...SUPPORTED_LOCALES.map((locale) => ({
      name: `chromium-end-session-${locale}`,
      testMatch: /moderator-end-session\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale,
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
      metadata: { locale },
    })),
    // Solo-prep capstone flow e2e (solo_prep.sp_e2e, refinement
    // `tasks/refinements/solo_prep/sp_e2e.md`). The terminal leaf of the
    // solo-prep group: one coherent journey on the operate console proving a
    // solo session creates-via-toggle, builds/classifies/decomposes a graph
    // through REAL `propose` round-trips, auto-commits with no second
    // participant (ADR 0049 vacuous party-of-one agreement), offers the lone
    // operator the axiom-mark self-target, and exposes no promotion-to-live
    // path — with a WCAG-AA axe scan over the committed console (ADR 0040).
    // Three per-locale projects so the localized operate surface + axe gate
    // run in en-US / pt-BR / es-419 (ADR 0024); the make-public + cite +
    // start-fresh assertions are API-driven (Decision D2/D3) and run once,
    // gated on the en-US project inside the spec. Same auth + locale-cookie
    // posture as the sibling lifecycle projects: each loads alice's bootstrap
    // jar via `setup-auth` and the spec overrides the `aconversa_locale`
    // cookie to the project's locale in a `beforeEach`.
    ...SUPPORTED_LOCALES.map((locale) => ({
      name: `chromium-solo-prep-${locale}`,
      testMatch: /solo-prep-flow\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale,
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
      metadata: { locale },
    })),
    // Restart-session lifecycle action e2e
    // (session_lifecycle.sl_mod_lifecycle_actions.sl_mod_restart_action,
    // refinement `tasks/refinements/session_lifecycle/sl_mod_restart_action.md`).
    // Three per-locale projects so the localized Restart-session button
    // label and confirm-dialog title are exercised in en-US / pt-BR /
    // es-419 (ADR 0024), plus the dialog-open axe gate (ADR 0040). Same
    // auth + locale-cookie posture as the sibling end-session projects:
    // each project loads alice's bootstrap jar via `setup-auth` and the
    // spec overrides the `aconversa_locale` cookie to the project's locale
    // in a `beforeEach`.
    ...SUPPORTED_LOCALES.map((locale) => ({
      name: `chromium-restart-session-${locale}`,
      testMatch: /moderator-restart-session\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale,
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
      metadata: { locale },
    })),
    // Replay-link live-surface affordance e2e
    // (session_lifecycle.sl_live_replay_link.sl_replay_link_moderator,
    // refinement `tasks/refinements/session_lifecycle/sl_replay_link_moderator.md`).
    // Three per-locale projects so the localized Replay link label is
    // exercised in en-US / pt-BR / es-419 (ADR 0024), plus an axe gate over
    // the operate view with the link present (ADR 0040). Same auth +
    // locale-cookie posture as the sibling lifecycle-action projects: each
    // project loads alice's bootstrap jar via `setup-auth` and the spec
    // overrides the `aconversa_locale` cookie to the project's locale in a
    // `beforeEach`.
    ...SUPPORTED_LOCALES.map((locale) => ({
      name: `chromium-replay-link-${locale}`,
      testMatch: /moderator-replay-link\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale,
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
      metadata: { locale },
    })),
    // Participant skeleton e2e (participant_ui.part_shell.part_app_skeleton,
    // refinement `tasks/refinements/participant-ui/part_app_skeleton.md`).
    // Drives a logged-in browser to a `/p/sessions/<uuid>/invite?role=...`
    // URL (the shape the moderator's `InviteParticipants.tsx` emits)
    // and asserts the participant surface's placeholder route renders.
    // Same browser profile as `chromium-create-session` — single locale
    // en-US (cross-locale text is covered at the catalog-parity layer),
    // `ignoreHTTPSErrors` for the OIDC redirect (irrelevant once the
    // shared `setup-auth` storage state hits, but kept for parity), and
    // the bootstrap auth jar via `setup-auth`.
    {
      name: 'chromium-participant-skeleton',
      // `part_invite_acceptance` widens the testMatch to also accept
      // `participant-invite-acceptance.spec.ts`; `part_lobby_view`
      // widens it again to accept `participant-lobby.spec.ts` (the
      // milestone-closing two-scenario spec for `m_manual_lobby_smoke`).
      // `part_graph_render` widens it again to accept
      // `participant-graph-render.spec.ts` (the read-mostly operate
      // route's behavioural pin per Decision §6 of that refinement).
      // `part_history_list` widens it again to accept
      // `participant-history.spec.ts` (the History tab + reverse-chrono
      // change-history list, reachable now this leaf wires the tab).
      // `sl_replay_link_participant` widens it again to accept
      // `participant-replay-link.spec.ts` (the operate-footer Replay link:
      // presence + /a/replay href + target=_blank + axe), single-locale
      // en-US per the participant e2e convention rather than per-locale
      // projects (Decision §D6).
      // Same browser profile (single locale en-US, ignoreHTTPSErrors
      // for the OIDC redirect, bootstrap auth jar from setup-auth);
      // no new project. Decisions §7 of both refinements.
      testMatch:
        /participant-(skeleton-smoke|invite-acceptance|lobby|graph-render|pending-proposals|history|replay-link)\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Audience skeleton e2e (audience.aud_shell.aud_app_skeleton, refinement
    // `tasks/refinements/audience/aud_app_skeleton.md`). Drives a logged-in
    // browser to `/a/sessions/<uuid>` and asserts the audience surface's
    // placeholder route renders. Mirrors the `chromium-participant-skeleton`
    // shape — single locale en-US (cross-locale text is covered at the
    // catalog-parity layer), `ignoreHTTPSErrors` for the OIDC redirect
    // (irrelevant once the shared `setup-auth` storage state hits, but
    // kept for parity), and the bootstrap auth jar via `setup-auth`.
    // Future audience leaves widen the `testMatch` (the way
    // `chromium-participant-skeleton` widened to accept
    // `participant-invite-acceptance` / `participant-lobby` /
    // `participant-graph-render` over successive refinements).
    {
      name: 'chromium-audience-skeleton',
      // `aud_session_url` widens the testMatch to also accept
      // `audience-live-session.spec.ts` (the graph-route's six-scenario
      // behavioural pin — pays down the inherited deferred-e2e debt
      // declared against `aud_session_url` by four upstream audience
      // refinements). Mirrors the `chromium-participant-skeleton` regex
      // widening pattern (`participant-(skeleton-smoke|invite-acceptance|lobby|graph-render|pending-proposals)`).
      // `sl_replay_link_audience` widens it again to accept
      // `audience-replay-link.spec.ts` (the live→replay link's
      // presence + href + target + axe pin — Decision §D6).
      testMatch: /audience-(skeleton-smoke|live-session|replay-link)\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Audience replay-surface e2e
    // (replay_test.replay_ui.replay_mode_audience_surface, refinement
    // `tasks/refinements/replay_test/replay_mode_audience_surface.md`).
    // Drives the `/a/{locale}/replay/<id>` route: an authenticated viewer
    // replays a synthetic session's persisted log into the shared
    // `@a-conversa/graph-view` renderer (ADR 0039), an anonymous viewer is
    // funnelled to the `PrivateSessionCta` sign-in wall (ADR 0045 — the
    // events endpoint is authenticated-only in v1), and a pt-BR URL prefix
    // proves URL-locale flows through the replay route. Lives in its own
    // project so its `testMatch` doesn't bleed into the live-audience
    // `chromium-audience-skeleton` project. Same browser profile as the
    // sibling audience project — single locale en-US (the pt-BR assertion
    // is driven by the URL prefix, not the browser locale),
    // `ignoreHTTPSErrors` for the OIDC redirect, the bootstrap auth jar via
    // `setup-auth`. The dev-gated synthetic generator the spec seeds with
    // is live because `make up` runs the app under `NODE_ENV=development`
    // (ADR 0041). The anonymous-public-replay-without-sign-in behavior is
    // deferred to `backend.replay_endpoints.anonymous_public_session_log`.
    {
      name: 'chromium-audience-replay',
      // `sl_replay_go_live` widens this to also accept the go-live link's
      // presence/absence + href + axe pin on the replay surface (Decision
      // §D6) — the inverse of the live-route replay link, hosted here where
      // the replay surface is already reached and seeded.
      testMatch: /audience-replay(-go-live)?\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Audience step-pill e2e
    // (post_implementation_audits.per_facet_step_pill, refinement
    // `tasks/refinements/post_implementation_audits/per_facet_step_pill.md`).
    // Pins the per-node HTML step pill on the live audience route — the
    // `cytoscape-node-html-label` migration (ADR 0004 2026-06-06
    // amendment) made graph-canvas content DOM-assertable for the first
    // time. Four scenarios: the wording-step pill with empty debater
    // boxes, the classification step with split ✓/✗ votes, the settled
    // summary chip, and the dense-graph OBS-1080p audit (the recorded
    // half of the ADR's performance gate). Lives in its own project so
    // the spec's seeded facet rounds don't bleed into the live-audience
    // `chromium-audience-skeleton` testMatch (the
    // `chromium-audience-replay` precedent). Same browser profile as the
    // sibling audience projects — locale en-US (the pill's labels are
    // catalog-resolved in the spec), `ignoreHTTPSErrors` for the OIDC
    // redirect, the bootstrap auth jar via `setup-auth`.
    {
      name: 'chromium-audience-step-pill',
      testMatch: /audience-step-pill\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Test-mode skeleton e2e (replay_test.test_mode.test_mode_app,
    // refinement `tasks/refinements/replay_test/test_mode_app.md`).
    // Drives a logged-in browser to `/t/sessions/<uuid>` and asserts
    // the test-mode surface's placeholder route renders, plus an
    // unauthenticated-deflection scenario proving the
    // `requiredAuthLevel: 'authenticated'` gate bounces an anonymous
    // visitor to the host login. Mirrors the
    // `chromium-participant-skeleton` shape — single locale en-US
    // (cross-locale text is covered at the catalog-parity layer),
    // `ignoreHTTPSErrors` for the OIDC redirect, and the bootstrap auth
    // jar via `setup-auth`. Future test-mode leaves widen the
    // `testMatch` the way `chromium-participant-skeleton` did.
    {
      name: 'chromium-test-mode-skeleton',
      testMatch: /test-mode-skeleton-smoke\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Test-mode load-session e2e (replay_test.test_mode.test_mode_load_session,
    // refinement `tasks/refinements/replay_test/test_mode_load_session.md`).
    // Drives a logged-in browser to `/t/sessions/<uuid>` and proves the
    // real `/sessions/:sessionId` route fetches the persisted event log
    // through the mounted surface: a freshly-minted session reaches the
    // ready / empty-log affordance, and an unused id reaches the
    // not-found affordance (the 404 path). Mirrors the
    // `chromium-test-mode-skeleton` shape — single locale en-US
    // (cross-locale text is covered at the catalog-parity layer; the rich
    // readout + paging are pinned by the Vitest hook + view tests),
    // `ignoreHTTPSErrors` for the OIDC redirect, and the bootstrap auth
    // jar via `setup-auth`.
    {
      name: 'chromium-test-mode-load-session',
      testMatch: /test-mode-load-session\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Test-mode synthetic-session generate→load e2e
    // (replay_test.test_mode.test_mode_synthetic_session, refinement
    // `tasks/refinements/replay_test/test_mode_synthetic_session.md`).
    // Drives a logged-in browser to `/t/`, clicks generate on the
    // structured scenario, and asserts it lands on `/t/sessions/<id>`
    // with the load readout showing the generated events — the whole
    // chain (real surface → real gated endpoint → real persisted log →
    // real read path) end to end. The gated generator is live because
    // `make up` runs the app under `NODE_ENV=development` (ADR 0041).
    // Mirrors the `chromium-test-mode-load-session` shape — single locale
    // en-US (cross-locale text is covered at the catalog-parity layer;
    // the gallery view + builders are pinned by the Vitest + Cucumber
    // layers), `ignoreHTTPSErrors` for the OIDC redirect, and the
    // bootstrap auth jar via `setup-auth`.
    {
      name: 'chromium-test-mode-synthetic-session',
      testMatch: /test-mode-synthetic-session\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Test-mode timeline-scrubber e2e
    // (replay_test.test_mode.test_mode_timeline_scrubber, refinement
    // `tasks/refinements/replay_test/test_mode_timeline_scrubber.md`).
    // Generates the walkthrough synthetic session (deep log + a
    // `snapshot-created` event at log_position 265), navigates to
    // `/t/sessions/<id>`, and drives the scrubber: stepping next/prev,
    // dragging the range, the prev@0 / next@head boundary affordances, and
    // the inherited snapshot-jump debt (click the snapshot row → the
    // position-status reflects 265). Mirrors the
    // `chromium-test-mode-synthetic-session` shape — single locale en-US,
    // `ignoreHTTPSErrors` for the OIDC redirect, the bootstrap auth jar via
    // `setup-auth`. The gated generator is live because `make up` runs the
    // app under `NODE_ENV=development` (ADR 0041).
    {
      name: 'chromium-test-mode-scrubber',
      testMatch: /test-mode-scrubber\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Cross-surface lobby + start-debate spec — three real browser
    // contexts (alice + ben + maria) prove the moderator-lobby's
    // Enter-session click after both debaters self-claim through
    // their own surfaces. The spec lives in its own project so its
    // testMatch doesn't bleed into either the moderator-side
    // `chromium-create-session` (which still drives the WS-store-seed
    // flavour for the gate-only contract) or the participant-side
    // `chromium-participant-skeleton`. Same browser profile as both:
    // single locale en-US (text assertions are role-labels +
    // localized strings already pinned by the catalog parity layer),
    // `ignoreHTTPSErrors` for the OIDC self-signed cert, and the
    // bootstrap `setup-auth` storage state (each scenario allocates
    // its own freshContext with an empty jar to drive per-user
    // dances; the project-level storageState is what `loginAs`'s
    // short-circuit probe reads on contexts that DON'T override it).
    {
      name: 'chromium-cross-surface',
      // `methodology-full-flow.spec.ts` shares the same three-context
      // shape as `cross-surface-lobby-start` (alice/ben/maria allocated
      // via `authedContext`) and the same browser profile (single
      // locale en-US, ignoreHTTPSErrors for the OIDC self-signed cert,
      // bootstrap auth jar). Widening the testMatch keeps both specs
      // co-located instead of cloning the project block.
      // `annotation-dispute-roundtrip.spec.ts` (mod_annotation_dispute_e2e)
      // joins the same project — it drives the identical three-context
      // shape to pin the post-commit annotation-dispute round-trip
      // (moderator commits a reframe meta-move → debater disputes the
      // resulting annotation → moderator badge gains
      // `data-facet-status="disputed"` live over WS).
      // `full-session-walkthrough.spec.ts` (mod_pw_full_session_run) joins
      // the same project — it drives the identical three-context shape
      // (maria mod + alice/ben debaters) to recreate the canonical
      // `docs/example-walkthrough.md` "Should zoos exist?" debate end-to-end
      // against the real backend (the M7 acceptance gate). Decision D5:
      // extend the existing cross-surface project rather than clone it.
      testMatch:
        /(cross-surface-lobby-start|methodology-full-flow|moderator-draw-edge|moderator-capture-targeted-by|annotation-dispute-roundtrip|full-session-walkthrough)\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Public landing-page e2e (`landing_page.*`). The anonymous `/` marketing
    // surface — the walkthrough demo, the narrative + chrome sections, the
    // locale switcher, and (per `landing_responsive_a11y`) the page-wide
    // accessibility / responsive pins (axe WCAG-AA scan, focus order + visible
    // focus, no-horizontal-overflow, reduced-motion). No auth: the surface
    // renders for anonymous visitors (and, since the former `/home` dashboard
    // folded back into `/`, for authenticated ones too), so this project
    // carries no `setup-auth` dependency. Single locale en-US seeds the English
    // baseline the specs assert before exercising the in-page locale switch; each spec
    // allocates its own `browser.newContext()` (some at phone viewports), so
    // the project-level profile is just the default. Future landing leaves
    // (the terminal `landing_e2e`) widen this `testMatch`.
    {
      name: 'chromium-landing',
      testMatch: /landing-demo\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: localeStorageState('en-US'),
      },
    },
    // Public Sessions page e2e
    // (session_discovery.sd_frontend.sd_public_sessions_page, refinement
    // `tasks/refinements/session_discovery/sd_public_sessions_page.md`).
    // Pays down the shared list component's deferred public-list axe +
    // Playwright debt (D8): page reachability from the landing CTA, the
    // started-only public list render, the load-bearing lobby-secrecy UI
    // pin, search/empty/pagination, and a WCAG-AA axe scan. The browse runs
    // anonymous (the route is auth-free, ADR 0029) — each spec allocates its
    // own `browser.newContext()` — but the SEEDING calls the same-origin API
    // as the host (alice) to create + start a public session, so the project
    // carries the `setup-auth` dependency to load alice's bootstrap jar via
    // `authedContext`. Single locale en-US (cross-locale catalog text is
    // pinned at the parity layer); `ignoreHTTPSErrors` for the OIDC
    // self-signed cert crossed during the setup dance.
    {
      name: 'chromium-public-sessions',
      testMatch: /public-sessions-page\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // My Sessions page e2e
    // (session_discovery.sd_frontend.sd_my_sessions_page, refinement
    // `tasks/refinements/session_discovery/sd_my_sessions_page.md`).
    // The authenticated mirror of `chromium-public-sessions` (D9): it pays the
    // page's own reachability + auth-bounce + host-badge + lobby-rows-appear
    // debt with a thin compose-stack spec, while the heavier multi-user role
    // matrix and the not-yet-built join-live routing stay in `sd_e2e`. The
    // project loads alice's bootstrap jar (`setup-auth`) as its storage state,
    // so the test page both seeds (same-origin API) and browses as alice; the
    // single auth-bounce case opens its own anonymous context. Single locale
    // en-US (cross-locale catalog text is pinned at the parity layer);
    // `ignoreHTTPSErrors` for the OIDC self-signed cert crossed during the
    // setup dance and the auth-bounce redirect.
    {
      name: 'chromium-my-sessions',
      testMatch: /my-sessions-page\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Discovery cross-surface flows e2e
    // (session_discovery.sd_e2e, refinement
    // `tasks/refinements/session_discovery/sd_e2e.md`). The terminal discovery
    // task: the assembled feature driven against the compose stack across
    // MULTIPLE authenticated contexts (`alice` + `ben`) plus anonymous ones —
    // the role matrix (host→`/m`, debater→`/p`), the anon join-live→`/a` and
    // see-replay→`/a/replay` legs, the private-session absence from the public
    // list, and the functional date-filter + pagination walk. Mirrors the
    // `chromium-cross-surface` profile (D1): single locale en-US (the routing
    // assertions key on locale-agnostic test ids; localized affordance strings
    // are pinned at the catalog-parity + RTL + page-axe layers),
    // `ignoreHTTPSErrors` for the OIDC self-signed cert, and the bootstrap
    // `alice` jar via `setup-auth` as the default `page`'s storage state (each
    // anonymous leg opens its own cookie-free context).
    {
      name: 'chromium-discovery-flows',
      testMatch: /discovery-flows\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
    // Session-lifecycle cross-surface journeys e2e
    // (session_lifecycle.sl_e2e, refinement
    // `tasks/refinements/session_lifecycle/sl_e2e.md`). The terminal functional
    // leaf of the session-lifecycle group: it drives the end/restart lifecycle
    // and the live↔replay round trip across THREE real browser contexts
    // (alice mod + ben/maria debaters) plus an anonymous audience context, paying
    // down the cross-bundle assertions six predecessor specs deferred here. Single
    // locale en-US per the established cross-surface/journey convention (Decision
    // D2): the subject is cross-bundle navigation + lifecycle state propagation,
    // not label text, which the predecessors already pinned ×3 at the per-locale
    // single-surface + catalog-parity layers. Mirrors `chromium-cross-surface`:
    // `ignoreHTTPSErrors` for the OIDC self-signed cert, and the bootstrap `alice`
    // jar via `setup-auth` as the default storage state (the anonymous audience
    // leg opens its own cookie-free context).
    {
      name: 'chromium-session-lifecycle',
      testMatch: /session-lifecycle-journey\.spec\.ts$/,
      dependencies: ['setup-auth'],
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        ignoreHTTPSErrors: true,
        storageState: AUTH_STORAGE_STATE_PATH,
      },
    },
  ],
});
