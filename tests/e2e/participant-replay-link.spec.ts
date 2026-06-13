// E2E spec for the participant "Replay" link on the operate-route footer.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_participant.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0022-no-throwaway-verifications.md
// TaskJuggler: session_lifecycle.sl_live_replay_link.sl_replay_link_participant
//
// **What this spec pins (the reachable surface only).** The Replay link is
// unconditionally present on the participant operate footer (Decision §D3):
// a claimed debater always passes the participant arm of `canSeeSession`
// for their own session, so it is always authorized. So this spec:
//
//   - reaches the participant operate route (create as `nora`, join as
//     debater `oscar`, enter the operate view);
//   - asserts the Replay link is present with its localized label;
//   - asserts its `href` ends with `/a/replay/<sessionId>` and it carries
//     `target="_blank"` (the new-tab + does-not-replace-operate contract);
//   - runs an axe WCAG A/AA scan over the operate view with the link
//     present and reports zero violations (ADR 0040).
//
// It deliberately does NOT follow the link across the `/p`→`/a` bundle
// boundary — the cross-bundle "the link opens the replay and the replayed
// graph renders" assertion is owned by `sl_e2e` (`session_lifecycle.sl_e2e`,
// Decision §D6). This task only owns link presence + href + target + axe on
// the operate route.
//
// **Single locale (en-US)** per the participant e2e convention: cross-locale
// chrome resolution is pinned at the catalog-parity + component layers
// (`ParticipantReplayLink.test.tsx`), the same rationale
// `participant-diagnostics-list.spec.ts:30-34` records. Added by widening
// the existing `chromium-participant-skeleton` `testMatch` regex — no new
// per-locale project (Decision §D6).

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

// The en-US `participant.replayLink.label` — asserted directly rather than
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

async function logoutAndClearAllCookies(page: Page): Promise<void> {
  const response = await page.request.post('/api/auth/logout');
  expect([200, 204], 'logoutAndClearAllCookies: unexpected status').toContain(response.status());
  await page.context().clearCookies();
}

async function freshContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [] },
  });
}

/**
 * Drive the create-session (as `nora`) → join-as-debater (`oscar`) →
 * operate chain, returning the page on the live operate route and the
 * sessionId. Mirrors `participant-diagnostics-list.spec.ts`'s
 * `reachDebaterOperate`.
 */
async function reachDebaterOperate(
  browser: Browser,
  topic: string,
): Promise<{ page: Page; sessionId: string }> {
  const context = await freshContext(browser);
  const page = await context.newPage();

  const nora = await loginAs(page, { username: 'nora' });
  expect(nora.screenName.toLowerCase()).toBe('nora');
  const sessionId = await createSession(page, topic);

  await logoutAndClearAllCookies(page);

  const oscar = await loginAs(page, { username: 'oscar' });
  expect(oscar.screenName.toLowerCase()).toBe('oscar');
  await page.goto(`/p/sessions/${sessionId}/invite?role=debater-A`);
  await expect(page.getByTestId('route-invite-acceptance')).toBeVisible({ timeout: 15_000 });
  const joinButton = page.getByTestId('invite-acceptance-join-button');
  await expect(joinButton).toBeEnabled();
  await joinButton.click();
  await page.waitForURL((url) => url.pathname === `/p/sessions/${sessionId}/lobby`, {
    timeout: 15_000,
  });
  await expect(page.getByTestId('route-lobby')).toBeVisible({ timeout: 15_000 });

  await page.goto(`/p/sessions/${sessionId}`);
  await expect(page.getByTestId('route-operate')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('participant-graph-root')).toBeVisible({ timeout: 15_000 });

  return { page, sessionId };
}

test.describe('participant replay link — presence + href + target + axe (en-US)', () => {
  test('the Replay link is present on the operate footer with its label, /a/replay href, and target=_blank', async ({
    browser,
  }) => {
    const { page, sessionId } = await reachDebaterOperate(
      browser,
      'Participant replay-link presence check.',
    );

    const link = page.getByTestId('participant-replay-link');
    await expect(link, 'the replay link is present while the debater is live').toBeVisible();
    await expect(link, 'the link carries the localized label').toContainText(REPLAY_LINK_LABEL);

    const href = await link.getAttribute('href');
    expect(href, 'the replay link points at the audience replay surface').toMatch(
      new RegExp(`/a/replay/${sessionId}$`),
    );
    await expect(
      link,
      'the link opens in a new tab and does not replace the running operate view',
    ).toHaveAttribute('target', '_blank');

    // The operate route is unchanged — the link does not navigate away.
    await expect(page).toHaveURL(new RegExp(`/p/sessions/${sessionId}$`));

    await page.close();
  });

  test('axe WCAG A/AA scan over the operate view with the replay link present', async ({
    browser,
  }) => {
    const { page } = await reachDebaterOperate(browser, 'Participant replay-link axe check.');

    await expect(page.getByTestId('participant-replay-link')).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, 'axe violations with the replay link present (en-US)').toEqual([]);

    await page.close();
  });
});
