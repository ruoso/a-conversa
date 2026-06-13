// E2E spec for the audience "Replay" link — the bottom-right corner-overlay
// affordance on the live audience broadcast route at `/a/sessions/:id`.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_audience.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0022-no-throwaway-verifications.md
//              docs/adr/0045-audience-replay-surface-visibility-gating.md
// TaskJuggler: session_lifecycle.sl_live_replay_link.sl_replay_link_audience
//
// **What this spec pins (the reachable surface only).** The Replay link is
// unconditionally present on the live audience view (Decision §D3): the set
// of viewers who can see the live audience feed is a subset of those who can
// replay it, so it is always authorized for anyone who can see the graph.
// So this spec:
//
//   - reaches the live audience route for a seeded public session;
//   - asserts the Replay link is present in the bottom-right corner overlay
//     with its localized label;
//   - asserts its `href` ends with `/a/replay/<sessionId>` and it carries
//     `target="_blank"` (the new-tab + does-not-replace-live contract);
//   - runs an axe WCAG A/AA scan over the live view with the link present
//     and reports zero violations (ADR 0040).
//
// It deliberately does NOT follow the link into the replay surface — the
// "the link opens the replay and the replayed graph renders" assertion is
// owned by `sl_e2e` (`session_lifecycle.sl_e2e`, Decision §D6). This task
// only owns link presence + href + target + axe on the live route.
//
// **Single locale (en-US)** per the audience e2e convention: cross-locale
// chrome resolution is pinned at the catalog-parity + component layers
// (`AudienceReplayLink.test.tsx`). Added by widening the existing
// `chromium-audience-skeleton` `testMatch` regex — no new per-locale
// project (Decision §D6), the same widening pattern `aud_session_url` used
// for `audience-live-session.spec.ts`.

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

// The en-US `audience.replayLink.label` — asserted directly rather than
// looked up, since this spec runs single-locale (Decision §D6).
const REPLAY_LINK_LABEL = 'Replay';

async function createSession(page: Page, topic: string): Promise<string> {
  const response = await page.request.post('/api/sessions', {
    data: { topic, privacy: 'public' },
  });
  expect(response.status(), 'createSession: POST /api/sessions must return 201').toBe(201);
  const body = (await response.json()) as { id: string };
  expect(body.id, 'createSession: response body must carry a string id').toBeTruthy();
  return body.id;
}

async function freshAuthedContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [] },
  });
}

/**
 * Log in, create a public session, and land on its live audience route.
 * Returns the page on `/a/sessions/:id` and the sessionId.
 */
async function reachAudienceLive(
  browser: Browser,
  username: string,
  topic: string,
): Promise<{ context: BrowserContext; page: Page; sessionId: string }> {
  const context = await freshAuthedContext(browser);
  const page = await context.newPage();
  const user = await loginAs(page, { username });
  expect(user.screenName.toLowerCase()).toBe(username);
  const sessionId = await createSession(page, topic);

  await page.goto(`/a/sessions/${sessionId}`);
  await expect(page.getByTestId('audience-graph-root')).toBeVisible({ timeout: 15_000 });

  return { context, page, sessionId };
}

test.describe('audience replay link — presence + href + target + axe (en-US)', () => {
  test('the Replay link is present on the live view with its label, /a/replay href, and target=_blank', async ({
    browser,
  }) => {
    const { context, page, sessionId } = await reachAudienceLive(
      browser,
      'alice',
      'Audience replay-link presence check.',
    );
    try {
      const link = page.getByTestId('audience-replay-link');
      await expect(link, 'the replay link is present on the live audience view').toBeVisible();
      await expect(link, 'the link carries the localized label').toContainText(REPLAY_LINK_LABEL);

      const href = await link.getAttribute('href');
      expect(href, 'the replay link points at the audience replay surface').toMatch(
        new RegExp(`/a/replay/${sessionId}$`),
      );
      await expect(
        link,
        'the link opens in a new tab and does not replace the running live view',
      ).toHaveAttribute('target', '_blank');

      // The live route is unchanged — the link does not navigate away.
      await expect(page).toHaveURL(new RegExp(`/a/sessions/${sessionId}$`));
    } finally {
      await context.close();
    }
  });

  test('axe WCAG A/AA scan over the live view with the replay link present', async ({
    browser,
  }) => {
    const { context, page } = await reachAudienceLive(
      browser,
      'ben',
      'Audience replay-link axe check.',
    );
    try {
      await expect(page.getByTestId('audience-replay-link')).toBeVisible();

      const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
      const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
      expect(summary, 'axe violations with the replay link present (en-US)').toEqual([]);
    } finally {
      await context.close();
    }
  });
});
