// E2E spec for the moderator "Restart session" lifecycle action on the
// operate route.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0022-no-throwaway-verifications.md
// TaskJuggler: session_lifecycle.sl_mod_lifecycle_actions.sl_mod_restart_action
//
// **What this spec pins (the reachable surface only).** The Restart-session
// button is visibility-gated (Decision §D3): it renders ONLY when the
// session is currently ended. So this spec:
//
//   - asserts the Restart button is ABSENT while the session is live (the
//     gate);
//   - ends the session via an authenticated `POST /api/sessions/:id/end`
//     issued through Playwright's request context (the storage-state
//     cookie authorizes it) — which broadcasts `session-ended` over the
//     operate WS and flips the gate (decoupled from the End UI on purpose);
//   - waits for the Restart button to appear with its localized label
//     (resolved from the per-locale catalog so a copy edit updates the
//     assertion automatically);
//   - clicks it to open the confirm-before-restart dialog (`role="dialog"`,
//     localized title);
//   - asserts Escape and Cancel both close the dialog;
//   - runs an axe WCAG A/AA scan over the operate view with the dialog
//     open and reports zero violations (ADR 0040).
//
// It deliberately does NOT confirm the restart — the cross-surface state
// flip (discovery row returns to live, both join-live and see-replay
// affordances appear) is owned by `sl_e2e` (`session_lifecycle.sl_e2e`).
// This task only owns the gate + button presence + confirm + axe.
//
// **Per-locale.** The spec runs under three projects
// (`chromium-restart-session-{en-US,pt-BR,es-419}`) so the localized
// button label and dialog title are exercised in all three locales. Each
// project loads alice's authenticated storage jar (`setup-auth`) — which
// carries an en-US locale cookie — and this spec overrides the
// `aconversa_locale` cookie to the project's locale before the SPA boots
// so `negotiateAuthenticatedLocale()` paints in that locale.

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
// opens (mirrors the helper in moderator-end-session.spec.ts).
const GATE_DEBATER_A_USER_ID = '00000000-0000-4000-8000-0000000000a1';
const GATE_DEBATER_B_USER_ID = '00000000-0000-4000-8000-0000000000b1';

// The per-locale project name carries the locale tag; extract it so each
// run knows which catalog strings to assert.
function localeForProject(projectName: string): SupportedLocale {
  const prefix = 'chromium-restart-session-';
  if (!projectName.startsWith(prefix)) {
    throw new Error(
      `moderator-restart-session: spec ran outside a per-locale project ("${projectName}"). ` +
        `Configure it under projects named "chromium-restart-session-<locale>".`,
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

// End the session out-of-band so the Restart gate flips. Authenticated by
// alice's storage-state cookie (the same jar the page uses). This keeps
// the spec decoupled from the End UI.
async function endSessionViaApi(page: Page, sessionId: string): Promise<void> {
  const response = await page.request.post(`/api/sessions/${sessionId}/end`, {
    headers: { Accept: 'application/json' },
  });
  expect(response.status(), 'POST /api/sessions/:id/end must succeed').toBe(200);
}

test.describe('moderator restart-session — gate + button + confirm dialog + axe, per locale', () => {
  // Override the `aconversa_locale` cookie to the project's locale before
  // any SPA navigation (cookie is the dominant signal in
  // `negotiateAuthenticatedLocale`).
  test.beforeEach(async ({ page }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: BASE_URL }]);
  });

  test('the Restart button is gated off while live, appears once ended, and opens / closes the confirm dialog', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    const buttonLabel = lookup(CATALOGS[locale], 'moderator.restartSessionAction.label');
    const dialogTitle = lookup(CATALOGS[locale], 'moderator.restartSessionConfirm.title');

    const sessionId = await reachOperate(
      page,
      `Restart-session button regression check (${locale}).`,
    );

    const button = page.getByTestId('restart-session-action-button');
    await expect(
      button,
      'the restart button is hidden while the session is live (the gate)',
    ).toHaveCount(0);

    // End the session out-of-band — the `session-ended` event flips the gate.
    await endSessionViaApi(page, sessionId);

    await expect(button, 'the restart button appears once the session is ended').toBeVisible();
    await expect(button, 'the button carries the localized label').toContainText(buttonLabel);

    const modal = page.getByTestId('restart-session-confirm-modal');
    await expect(modal, 'no dialog before the button is clicked').toHaveCount(0);

    // Open → localized title visible.
    await button.click();
    await expect(modal, 'dialog opens on the button click').toBeVisible();
    await expect(modal).toHaveAttribute('role', 'dialog');
    await expect(
      page.getByTestId('restart-session-confirm-modal').locator('#restart-session-confirm-title'),
      'dialog title is the localized string',
    ).toHaveText(dialogTitle);

    // Escape closes.
    await page.keyboard.press('Escape');
    await expect(modal, 'Escape closes the dialog').toHaveCount(0);

    // Re-open → Cancel closes.
    await button.click();
    await expect(modal).toBeVisible();
    await page.getByTestId('restart-session-confirm-cancel').click();
    await expect(modal, 'Cancel closes the dialog').toHaveCount(0);

    // The session was NOT restarted — we stay on the operate route.
    await expect(page).toHaveURL(/\/m\/sessions\/[0-9a-f-]+\/operate$/);
  });

  test('axe WCAG A/AA scan over the operate view with the restart-session dialog open', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    const sessionId = await reachOperate(page, `Restart-session axe check (${locale}).`);

    await endSessionViaApi(page, sessionId);

    const button = page.getByTestId('restart-session-action-button');
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.getByTestId('restart-session-confirm-modal')).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, `axe violations with the restart-session dialog open (${locale})`).toEqual([]);
  });
});
