// E2E spec for the moderator "End session" lifecycle action on the
// operate route.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md
//              docs/adr/0024-frontend-i18n-react-i18next-with-icu.md
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md
//              docs/adr/0022-no-throwaway-verifications.md
// TaskJuggler: session_lifecycle.sl_mod_lifecycle_actions.sl_mod_end_action
//
// **What this spec pins (the reachable surface only).** The End-session
// button is rendered and reachable on the operate route, so per the
// UI-stream e2e policy a thin inline spec is the right call (not full
// deferral). This spec asserts:
//
//   - the End-session button mounts in the right sidebar with its
//     localized label (resolved from the per-locale catalog so a copy
//     edit updates the assertion automatically);
//   - clicking it opens the confirm-before-end dialog (`role="dialog"`,
//     localized title);
//   - Escape and Cancel both close the dialog;
//   - an axe WCAG A/AA scan over the operate view with the dialog open
//     reports zero violations (ADR 0040).
//
// It deliberately does NOT confirm the end — actually ending the seeded
// session is a destructive, cross-surface consequence owned by `sl_e2e`
// (`session_lifecycle.sl_e2e`), which drives the full flow (discovery
// row flips to ended, audience join-live disappears, see-replay
// appears). This task only owns button presence + confirm + axe.
//
// **Per-locale.** The spec runs under three projects
// (`chromium-end-session-{en-US,pt-BR,es-419}`) so the localized button
// label and dialog title are exercised in all three locales. Each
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
// opens (mirrors the helper in moderator-snapshot.spec.ts).
const GATE_DEBATER_A_USER_ID = '00000000-0000-4000-8000-0000000000a1';
const GATE_DEBATER_B_USER_ID = '00000000-0000-4000-8000-0000000000b1';

// The per-locale project name carries the locale tag; extract it so each
// run knows which catalog strings to assert. Mirrors the
// `localeForProject` helper in `i18n-moderator-smoke.spec.ts`.
function localeForProject(projectName: string): SupportedLocale {
  const prefix = 'chromium-end-session-';
  if (!projectName.startsWith(prefix)) {
    throw new Error(
      `moderator-end-session: spec ran outside a per-locale project ("${projectName}"). ` +
        `Configure it under projects named "chromium-end-session-<locale>".`,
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

async function reachOperate(page: Page, topic: string): Promise<void> {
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
}

test.describe('moderator end-session — button + confirm dialog + axe, per locale', () => {
  // Override the `aconversa_locale` cookie to the project's locale before
  // any SPA navigation. The auth jar carries an en-US cookie; this makes
  // the first paint use the project's locale (cookie is the dominant
  // signal in `negotiateAuthenticatedLocale`).
  test.beforeEach(async ({ page }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: BASE_URL }]);
  });

  test('the End-session button shows its localized label and opens / closes the confirm dialog', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    const buttonLabel = lookup(CATALOGS[locale], 'moderator.endSessionAction.label');
    const dialogTitle = lookup(CATALOGS[locale], 'moderator.endSessionConfirm.title');

    await reachOperate(page, `End-session button regression check (${locale}).`);

    const button = page.getByTestId('end-session-action-button');
    await expect(button, 'the end-session button mounts in the right sidebar').toBeVisible();
    await expect(button, 'the button carries the localized label').toContainText(buttonLabel);

    const modal = page.getByTestId('end-session-confirm-modal');
    await expect(modal, 'no dialog before the button is clicked').toHaveCount(0);

    // Open → localized title visible.
    await button.click();
    await expect(modal, 'dialog opens on the button click').toBeVisible();
    await expect(modal).toHaveAttribute('role', 'dialog');
    await expect(
      page.getByTestId('end-session-confirm-modal').locator('#end-session-confirm-title'),
      'dialog title is the localized string',
    ).toHaveText(dialogTitle);

    // Escape closes.
    await page.keyboard.press('Escape');
    await expect(modal, 'Escape closes the dialog').toHaveCount(0);

    // Re-open → Cancel closes.
    await button.click();
    await expect(modal).toBeVisible();
    await page.getByTestId('end-session-confirm-cancel').click();
    await expect(modal, 'Cancel closes the dialog').toHaveCount(0);

    // The session was NOT ended — we stay on the operate route.
    await expect(page).toHaveURL(/\/m\/sessions\/[0-9a-f-]+\/operate$/);
  });

  test('axe WCAG A/AA scan over the operate view with the end-session dialog open', async ({
    page,
  }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await reachOperate(page, `End-session axe check (${locale}).`);

    await page.getByTestId('end-session-action-button').click();
    await expect(page.getByTestId('end-session-confirm-modal')).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, `axe violations with the end-session dialog open (${locale})`).toEqual([]);
  });
});
