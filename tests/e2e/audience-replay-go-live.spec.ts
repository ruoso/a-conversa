// E2E spec for the audience "Go live" link — the top-left corner-overlay
// affordance on the audience *replay* surface at `/a/replay/:id` that returns
// the viewer to the live audience panel at `/a/sessions/:id`.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_go_live.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0041-synthetic-session-generation-dev-gated-seam.md
//              docs/adr/0022-no-throwaway-verifications.md
//              docs/adr/0045-audience-replay-surface-visibility-gating.md
// TaskJuggler: session_lifecycle.sl_replay_navigation.sl_replay_go_live
//
// **What this spec pins (the reachable surface only — Acceptance §5).** The
// go-live link is the inverse of the audience→replay link: it sits on the
// replay surface and is shown ONLY when the underlying session is still live
// (its `ended_at` is unset). So this spec:
//
//   - reaches the replay surface for a seeded LIVE synthetic session and
//     asserts the go-live link is present in the top-left corner overlay with
//     its localized label and an `href` ending `/a/sessions/<sessionId>`;
//   - reaches the replay surface for a seeded ENDED synthetic session (the
//     same generator log, then ended out-of-band via the moderator endpoint)
//     and asserts the go-live link is ABSENT — there is no live feed to
//     return to;
//   - runs an axe WCAG A/AA scan over the replay view with the link present
//     and reports zero violations (ADR 0040).
//
// It deliberately does NOT follow the link into the live feed — the "go-live
// returns to the audience panel and the live graph renders" assertion is
// owned by `sl_e2e` (`session_lifecycle.sl_e2e`, Decision §D6). This task
// only owns link presence/absence + href + axe on the replay route.
//
// **Single locale (en-US)** per the audience e2e convention: cross-locale
// chrome resolution is pinned at the catalog-parity + component layers
// (`AudienceGoLiveLink.test.tsx`). Added by widening the existing
// `chromium-audience-replay` `testMatch` regex — no new project (Decision
// §D6), the same widening pattern the audience projects use throughout.

import AxeBuilder from '@axe-core/playwright';

import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from './fixtures/no-scrollbars';

import { loginAs } from './fixtures/auth';

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

// The en-US `audience.goLiveLink.label` — asserted directly rather than
// looked up, since this spec runs single-locale (Decision §D6).
const GO_LIVE_LINK_LABEL = 'Go live';

/**
 * Allocate a fresh browser context that starts anonymous (the project-level
 * `setup-auth` jar is intentionally overridden) so each scenario owns its
 * cookies.
 */
async function freshContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [] },
  });
}

/**
 * Generate a synthetic session (rich persisted log, owned by the caller, live
 * by default) through the dev-gated generator — the real surface → real
 * endpoint → real persisted log path (ADR 0041). Returns the new session id.
 */
async function generateSyntheticSession(page: Page): Promise<string> {
  const response = await page.request.post('/api/test-mode/synthetic-sessions', {
    data: { scenario: 'structured' },
  });
  expect(
    response.status(),
    'generateSyntheticSession: POST /api/test-mode/synthetic-sessions must return 201',
  ).toBe(201);
  const body = (await response.json()) as { sessionId: string };
  expect(body.sessionId, 'response body must carry a string sessionId').toBeTruthy();
  return body.sessionId;
}

/**
 * End a session out-of-band via the moderator endpoint — appends a
 * `session-ended` event and sets `ended_at`, so the loaded replay log shows
 * the session is no longer live. Authenticated by the caller's session jar
 * (the host who owns the synthetic session).
 */
async function endSession(page: Page, sessionId: string): Promise<void> {
  const response = await page.request.post(`/api/sessions/${sessionId}/end`, {
    headers: { Accept: 'application/json' },
  });
  expect(response.status(), 'endSession: POST /api/sessions/:id/end must return 200').toBe(200);
}

test.describe('audience go-live link — presence/absence + href + axe (en-US)', () => {
  test('LIVE session: the go-live link is present on the replay surface with its label + /a/sessions href', async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    const page = await context.newPage();
    try {
      await loginAs(page, { username: 'alice' });
      const sessionId = await generateSyntheticSession(page);

      await page.goto(`/a/replay/${sessionId}`);
      // The replay playback surface mounts (the `ready` branch).
      await expect(page.getByTestId('audience-replay-playback')).toBeVisible({ timeout: 15_000 });

      const link = page.getByTestId('audience-go-live-link');
      await expect(link, 'the go-live link is present while the session is live').toBeVisible();
      await expect(link, 'the link carries the localized label').toContainText(GO_LIVE_LINK_LABEL);

      const href = await link.getAttribute('href');
      expect(href, 'the go-live link points at the live audience panel').toMatch(
        new RegExp(`/a/sessions/${sessionId}$`),
      );
      // It is a same-tab return — no new tab (Decision §D1).
      expect(
        await link.getAttribute('target'),
        'the go-live link returns in the same tab',
      ).toBeNull();

      // The replay route is unchanged — the link does not navigate away.
      await expect(page).toHaveURL(new RegExp(`/a/replay/${sessionId}$`));
    } finally {
      await context.close();
    }
  });

  test('ENDED session: the go-live link is absent — no live feed to return to', async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    const page = await context.newPage();
    try {
      await loginAs(page, { username: 'alice' });
      const sessionId = await generateSyntheticSession(page);
      await endSession(page, sessionId);

      await page.goto(`/a/replay/${sessionId}`);
      // The replay surface still mounts for an ended session — it is
      // replayable; only the go-live overlay is gated off.
      await expect(page.getByTestId('audience-replay-playback')).toBeVisible({ timeout: 15_000 });

      await expect(
        page.getByTestId('audience-go-live-link'),
        'the go-live link is absent once the session has ended',
      ).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('axe WCAG A/AA scan over the replay view with the go-live link present', async ({
    browser,
  }) => {
    const context = await freshContext(browser);
    const page = await context.newPage();
    try {
      await loginAs(page, { username: 'ben' });
      const sessionId = await generateSyntheticSession(page);

      await page.goto(`/a/replay/${sessionId}`);
      await expect(page.getByTestId('audience-go-live-link')).toBeVisible({ timeout: 15_000 });

      const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
      const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
      expect(summary, 'axe violations with the go-live link present (en-US)').toEqual([]);
    } finally {
      await context.close();
    }
  });
});
