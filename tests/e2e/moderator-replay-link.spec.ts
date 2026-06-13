// E2E spec for the moderator "Replay" link on the operate route.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_moderator.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0022-no-throwaway-verifications.md
// TaskJuggler: session_lifecycle.sl_live_replay_link.sl_replay_link_moderator
//
// **What this spec pins (the reachable surface only).** The Replay link is
// unconditionally present on operate (Decision §D3): the moderator hosts the
// session, so it is always authorized. So this spec:
//
//   - reaches the operate route (login as alice, create-session,
//     seed-participants, enter session);
//   - asserts the Replay link is present with its localized label (resolved
//     from the per-locale catalog so a copy edit updates the assertion
//     automatically);
//   - asserts its `href` ends with `/a/replay/<sessionId>` and it carries
//     `target="_blank"` (the new-tab + does-not-replace-operate contract);
//   - runs an axe WCAG A/AA scan over the operate view with the link
//     present and reports zero violations (ADR 0040).
//
// It deliberately does NOT follow the link across the `/m`→`/a` bundle
// boundary — the cross-bundle "the link opens the replay and the replayed
// graph renders" assertion is owned by `sl_e2e` (`session_lifecycle.sl_e2e`,
// Decision §D6). This task only owns link presence + href + target + axe on
// the operate route.
//
// **Per-locale.** The spec runs under three projects
// (`chromium-replay-link-{en-US,pt-BR,es-419}`) so the localized link label
// is exercised in all three locales. Each project loads alice's
// authenticated storage jar (`setup-auth`) — which carries an en-US locale
// cookie — and this spec overrides the `aconversa_locale` cookie to the
// project's locale before the SPA boots so `negotiateAuthenticatedLocale()`
// paints in that locale.

import AxeBuilder from '@axe-core/playwright';

import { CATALOGS, LOCALE_COOKIE_NAME, type SupportedLocale } from '@a-conversa/i18n-catalogs';

import { expect, test } from './fixtures/no-scrollbars';
import { loginAs } from './fixtures/auth';
import { seedParticipants } from './fixtures/wsStoreSeed';
import { lookup } from './fixtures/locales';
import type { Page } from '@playwright/test';

const TEST_USERNAME = 'alice';
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

// mod_session_lobby strict-gates the invite Enter-session button until
// both debaters are filled. Seed both via the WS test seam so the gate
// opens (mirrors the helper in moderator-restart-session.spec.ts).
const GATE_DEBATER_A_USER_ID = '00000000-0000-4000-8000-0000000000a1';
const GATE_DEBATER_B_USER_ID = '00000000-0000-4000-8000-0000000000b1';

// The per-locale project name carries the locale tag; extract it so each
// run knows which catalog strings to assert.
function localeForProject(projectName: string): SupportedLocale {
  const prefix = 'chromium-replay-link-';
  if (!projectName.startsWith(prefix)) {
    throw new Error(
      `moderator-replay-link: spec ran outside a per-locale project ("${projectName}"). ` +
        `Configure it under projects named "chromium-replay-link-<locale>".`,
    );
  }
  return projectName.slice(prefix.length) as SupportedLocale;
}

async function seedInviteParticipantsForGate(page: Page): Promise<void> {
  const url = page.url();
  const match = url.match(/\/m\/sessions\/([0-9a-f-]+)\/invite$/);
  if (match === null) {
    throw new Error(`seedInviteParticipantsForGate: URL did not match the invite shape: ${url}`);
  }
  const sessionId = match[1] as string;
  await seedParticipants(page, {
    sessionId,
    participants: [
      { userId: GATE_DEBATER_A_USER_ID, role: 'debater-A', screenName: 'ben' },
      { userId: GATE_DEBATER_B_USER_ID, role: 'debater-B', screenName: 'maria' },
    ],
  });
}

async function reachOperate(page: Page, topic: string): Promise<string> {
  await loginAs(page, { username: TEST_USERNAME });
  await page.goto('/m/sessions/new');
  await expect(page.getByTestId('route-create-session')).toBeVisible();
  await page.getByTestId('create-session-topic-input').fill(topic);
  await page.getByTestId('create-session-submit').click();
  await page.waitForURL(/\/m\/sessions\/[0-9a-f-]+\/invite$/, { timeout: 10_000 });
  await seedInviteParticipantsForGate(page);
  await page.getByTestId('invite-enter-session').click();
  await page.waitForURL(/\/m\/sessions\/[0-9a-f-]+\/operate$/, { timeout: 10_000 });
  await expect(page.getByTestId('route-operate')).toBeVisible();
  const match = page.url().match(/\/m\/sessions\/([0-9a-f-]+)\/operate$/);
  if (match === null) {
    throw new Error(`reachOperate: operate URL did not match the expected shape: ${page.url()}`);
  }
  return match[1] as string;
}

test.describe('moderator replay link — presence + href + target + axe, per locale', () => {
  // Override the `aconversa_locale` cookie to the project's locale before
  // any SPA navigation (cookie is the dominant signal in
  // `negotiateAuthenticatedLocale`).
  test.beforeEach(async ({ page }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: BASE_URL }]);
  });

  test('the Replay link is present on operate with its localized label, /a/replay href, and target=_blank', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    const linkLabel = lookup(CATALOGS[locale], 'moderator.replayLinkAction.label');

    const sessionId = await reachOperate(page, `Replay-link presence check (${locale}).`);

    const link = page.getByTestId('replay-link-action');
    await expect(link, 'the replay link is present while the session is live').toBeVisible();
    await expect(link, 'the link carries the localized label').toContainText(linkLabel);

    const href = await link.getAttribute('href');
    expect(href, 'the replay link points at the audience replay surface').toMatch(
      new RegExp(`/a/replay/${sessionId}$`),
    );
    await expect(
      link,
      'the link opens in a new tab and does not replace the running operate view',
    ).toHaveAttribute('target', '_blank');

    // The operate route is unchanged — the link does not navigate away.
    await expect(page).toHaveURL(/\/m\/sessions\/[0-9a-f-]+\/operate$/);
  });

  test('axe WCAG A/AA scan over the operate view with the replay link present', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await reachOperate(page, `Replay-link axe check (${locale}).`);

    await expect(page.getByTestId('replay-link-action')).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, `axe violations with the replay link present (${locale})`).toEqual([]);
  });
});
