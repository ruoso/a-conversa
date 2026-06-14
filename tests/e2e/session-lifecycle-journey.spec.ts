// Cross-surface lifecycle journey e2e (session_lifecycle.sl_e2e, refinement
// `tasks/refinements/session_lifecycle/sl_e2e.md`). The terminal functional
// leaf of the session-lifecycle group: it drives the end/restart lifecycle and
// the live↔replay round trip across REAL browser contexts on the compose stack,
// asserting the cross-bundle behavior the six predecessor features added but
// their thin single-surface specs could not observe in isolation.
//
// **Why this spec.** Each predecessor shipped a thin spec that pins its own
// surface (link present, href correct, target, axe) and explicitly deferred the
// cross-bundle outcome to `sl_e2e`:
//   - sl_replay_link_moderator / _participant / _audience — the replay link on
//     each live surface actually LANDS the replay surface and the graph renders;
//   - sl_session_list_replay_always — ending a session actually removes
//     join-live from the discovery row a different bundle renders;
//   - sl_replay_go_live — the go-live link actually returns to a live audience
//     feed, and is absent once ended.
// Per the UI-stream e2e policy's wiring-task-inherits-deferred-debt rule, this
// suite collects every one of those deferred scenarios into one journey suite.
//
// **Two journeys, two `test()` blocks** (Decision D1): (A) the lifecycle
// reflected in the session list, (B) the replay cross-links round trip. They are
// distinct concerns with distinct failure modes, so they are separate `test()`
// blocks (each provisioning its OWN started session for isolation, Constraint 3)
// that share the `provisionStartedSession` helper and the three-context setup.
//
// **Single locale en-US, one new project** (Decision D2 / Constraint 8): the
// established convention for cross-surface/journey specs is single-locale en-US
// (`chromium-cross-surface` and every audience/participant journey project run
// en-US only). This suite's subject is cross-bundle navigation and lifecycle
// state propagation — behavior, not label text — for which a locale switch buys
// zero new coverage. The per-locale label coverage is already paid by the
// predecessors' single-surface specs (`chromium-{end,restart,replay-link}-session`
// ×3) and ADR 0024's catalog-parity tests.
//
// **Real flow, public session** (Decisions D3/D4): sessions are genuinely created
// and started through the real lobby-start flow (the `cross-surface-lobby-start`
// shape) so the discovery row shows see-replay and the replay surface renders a
// real log; the session is `public` so the audience-live and replay surfaces are
// anonymously reachable (ADR 0029 live, ADR 0045 replay) without per-viewer
// visibility setup.
//
// **New-tab vs same-tab** (Decision D5): the three live-surface replay links open
// the replay in a SEPARATE tab (`target="_blank"`, the running view is
// preserved), so they are followed via `page.waitForEvent('popup')`; the go-live
// link is a SAME-tab return, followed via in-page navigation.
//
// ADRs: 0008 (Playwright, multi-context first-class), 0017 (dev Authelia OIDC),
//       0024 (i18n — label coverage paid by predecessors, see D2),
//       0029 (anonymous public live access), 0040 (axe WCAG A/AA),
//       0045 (audience replay visibility gating), 0022 (no throwaway verifications).

import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';

import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from './fixtures/no-scrollbars';
import { authedContext } from './fixtures/authed-context';

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

// Generous budgets for state that propagates over WS to other contexts and for
// fresh discovery-list fetches under a slow CI runner (Constraint 9 — poll, not
// fixed sleeps). Mirrors the cross-surface specs.
const WS_TIMEOUT = 15_000;
const NAV_TIMEOUT = 30_000;

/** A fresh token scoping one test's seeded row so the list search narrows to it. */
function token(): string {
  return randomUUID().slice(0, 8);
}

/**
 * Create a PUBLIC session via the same-origin API as the host. Public so the
 * audience-live + replay surfaces are anonymously reachable (Constraint 4) and
 * the non-host debaters can self-claim. Caller MUST already be authenticated.
 */
async function createPublicSession(page: Page, topic: string): Promise<string> {
  const response = await page.request.post('/api/sessions', {
    data: { topic, privacy: 'public' },
  });
  expect(response.status(), 'createPublicSession: POST /api/sessions must return 201').toBe(201);
  const body = (await response.json()) as { id: string };
  expect(body.id, 'createPublicSession: response body must carry a string id').toBeTruthy();
  return body.id;
}

/**
 * Drive a session from creation through start using the REAL lobby-start flow
 * (Decision D3 — the `cross-surface-lobby-start` shape): alice creates a public
 * session, ben + maria self-claim their debater slots in their own contexts, the
 * gate opens, alice clicks Enter-session and lands the operate canvas, and both
 * debaters auto-navigate to their operate surface. Leaves alice on
 * `/m/sessions/:id/operate`, ben + maria on `/p/sessions/:id`. Returns the id.
 */
async function provisionStartedSession(
  alicePage: Page,
  benPage: Page,
  mariaPage: Page,
  topic: string,
): Promise<string> {
  const sessionId = await createPublicSession(alicePage, topic);

  await alicePage.goto(`/m/sessions/${sessionId}/invite`);
  await expect(alicePage.getByTestId('route-invite-participants')).toBeVisible({
    timeout: WS_TIMEOUT,
  });
  const enterButton = alicePage.getByTestId('invite-enter-session');
  await expect(enterButton).toBeDisabled();

  // Ben (debater A) self-claims in his own context.
  await benPage.goto(`/p/sessions/${sessionId}/invite?role=debater-A`);
  await expect(benPage.getByTestId('route-invite-acceptance')).toBeVisible({ timeout: WS_TIMEOUT });
  await benPage.getByTestId('invite-acceptance-join-button').click();
  await benPage.waitForURL((url) => url.pathname === `/p/sessions/${sessionId}/lobby`, {
    timeout: WS_TIMEOUT,
  });

  // Maria (debater B) self-claims in her own context — opens the gate.
  await mariaPage.goto(`/p/sessions/${sessionId}/invite?role=debater-B`);
  await expect(mariaPage.getByTestId('route-invite-acceptance')).toBeVisible({
    timeout: WS_TIMEOUT,
  });
  await mariaPage.getByTestId('invite-acceptance-join-button').click();
  await mariaPage.waitForURL((url) => url.pathname === `/p/sessions/${sessionId}/lobby`, {
    timeout: WS_TIMEOUT,
  });

  // Alice's lobby observes both debaters arrive over WS; the gate opens. Click
  // Enter → operate canvas (this IS the start-the-debate gesture; the click
  // awaits POST /start, which emits the lifecycle events that give the session a
  // non-empty log → the discovery row shows see-replay).
  await expect(enterButton).toBeEnabled({ timeout: WS_TIMEOUT });
  await enterButton.click();
  await alicePage.waitForURL((url) => url.pathname === `/m/sessions/${sessionId}/operate`, {
    timeout: WS_TIMEOUT,
  });
  await expect(alicePage.getByTestId('route-operate')).toBeVisible({ timeout: WS_TIMEOUT });

  // Both debaters auto-navigate from their lobbies to the operate route on the
  // `session-mode-changed` event.
  await benPage.waitForURL((url) => url.pathname === `/p/sessions/${sessionId}`, {
    timeout: WS_TIMEOUT,
  });
  await mariaPage.waitForURL((url) => url.pathname === `/p/sessions/${sessionId}`, {
    timeout: WS_TIMEOUT,
  });

  return sessionId;
}

/** A cookie-free context so the project's default `alice` jar does not leak in. */
async function anonContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [] },
  });
}

/**
 * Open the authenticated My Sessions list (default `alice` jar) and narrow to a
 * token so the seeded row is on the first page regardless of other sessions.
 */
async function openMineSearched(page: Page, searchToken: string): Promise<void> {
  await page.goto('/sessions/mine');
  await expect(page.getByTestId('route-my-sessions')).toBeVisible({ timeout: NAV_TIMEOUT });
  await page.getByTestId('session-list-search').fill(searchToken);
}

/**
 * The `session-list-row` for the given session, scoped by an affordance href
 * carrying the session id (Constraint 6 — href-based row scoping, not a global
 * testid; both join-live and see-replay hrefs carry the id, so this matches the
 * row in every lifecycle state).
 */
function rowForSession(page: Page, sessionId: string): Locator {
  return page
    .getByTestId('session-list-row')
    .filter({ has: page.locator(`a[href*="${sessionId}"]`) });
}

/** Assert zero axe WCAG A/AA violations over the given page (ADR 0040). */
async function expectNoAxeViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
  expect(summary, `axe violations: ${label}`).toEqual([]);
}

/**
 * End the live session through the moderator operate UI (NOT the API): click the
 * End-session button, confirm in the dialog, and submit. The modal closes on the
 * 200 — the cross-surface consequence (row flips to ended) is what the caller
 * then observes.
 */
async function endSessionViaUi(operatePage: Page): Promise<void> {
  await operatePage.getByTestId('end-session-action-button').click();
  await expect(operatePage.getByTestId('end-session-confirm-modal')).toBeVisible();
  await operatePage.getByTestId('end-session-confirm-submit').click();
  await expect(
    operatePage.getByTestId('end-session-confirm-modal'),
    'the end-session dialog closes once the end succeeds',
  ).toHaveCount(0, { timeout: WS_TIMEOUT });
}

test.describe('session lifecycle cross-surface journeys (three real browser contexts)', () => {
  test('A — lifecycle reflected in the My Sessions list: start (both affordances) → end (join-live gone) → restart (both back)', async ({
    browser,
  }) => {
    const t = token();
    // Allocate all contexts up-front so the `finally` teardown is reliable even
    // if an early step throws (the cross-surface teardown discipline). A
    // dedicated discovery page in alice's context keeps the operate page on the
    // lifecycle controls while we observe the list.
    const aliceContext = await authedContext(browser, 'alice');
    const operatePage = await aliceContext.newPage();
    const discoveryPage = await aliceContext.newPage();
    const benContext = await authedContext(browser, 'ben');
    const benPage = await benContext.newPage();
    const mariaContext = await authedContext(browser, 'maria');
    const mariaPage = await mariaContext.newPage();

    try {
      const sessionId = await provisionStartedSession(
        operatePage,
        benPage,
        mariaPage,
        `Lifecycle list journey ${t}`,
      );

      // ── Started: the row shows BOTH join-live and see-replay (relaxed D6). ──
      await openMineSearched(discoveryPage, t);
      const startedRow = rowForSession(discoveryPage, sessionId);
      await expect(startedRow).toBeVisible({ timeout: WS_TIMEOUT });
      await expect(
        startedRow.getByTestId('session-join-live-link'),
        'a live row shows join-live',
      ).toBeVisible();
      await expect(
        startedRow.getByTestId('session-see-replay-link'),
        'a started row shows see-replay',
      ).toBeVisible();

      // Axe over the My Sessions list with the started (both-affordance) row.
      await expectNoAxeViolations(discoveryPage, 'My Sessions list, started row');

      // ── End via the moderator operate UI; axe the operate view with the
      //    end-session dialog open before submitting (Acceptance 1). ──────────
      await operatePage.getByTestId('end-session-action-button').click();
      await expect(operatePage.getByTestId('end-session-confirm-modal')).toBeVisible();
      await expectNoAxeViolations(operatePage, 'operate view, end-session dialog open');
      await operatePage.getByTestId('end-session-confirm-submit').click();
      await expect(operatePage.getByTestId('end-session-confirm-modal')).toHaveCount(0, {
        timeout: WS_TIMEOUT,
      });

      // ── Ended: see-replay present, join-live GONE (the D6 invariant). ──────
      await openMineSearched(discoveryPage, t);
      const endedRow = rowForSession(discoveryPage, sessionId);
      await expect(endedRow).toBeVisible({ timeout: WS_TIMEOUT });
      await expect(
        endedRow.getByTestId('session-see-replay-link'),
        'an ended row still shows see-replay',
      ).toBeVisible();
      await expect(
        endedRow.getByTestId('session-join-live-link'),
        'an ended row no longer shows join-live',
      ).toHaveCount(0);

      // ── Restart via the moderator operate UI (the button is gated on, and
      //    appears once, the session is ended). ───────────────────────────────
      const restartButton = operatePage.getByTestId('restart-session-action-button');
      await expect(
        restartButton,
        'the restart button appears once the session is ended',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      await restartButton.click();
      await expect(operatePage.getByTestId('restart-session-confirm-modal')).toBeVisible();
      await operatePage.getByTestId('restart-session-confirm-submit').click();
      await expect(operatePage.getByTestId('restart-session-confirm-modal')).toHaveCount(0, {
        timeout: WS_TIMEOUT,
      });

      // ── Restarted: BOTH affordances are back (the row returns to live). ────
      await openMineSearched(discoveryPage, t);
      const restartedRow = rowForSession(discoveryPage, sessionId);
      await expect(restartedRow).toBeVisible({ timeout: WS_TIMEOUT });
      await expect(
        restartedRow.getByTestId('session-join-live-link'),
        'a restarted (live) row shows join-live again',
      ).toBeVisible();
      await expect(
        restartedRow.getByTestId('session-see-replay-link'),
        'a restarted row still shows see-replay',
      ).toBeVisible();
    } finally {
      await mariaContext.close();
      await benContext.close();
      await aliceContext.close();
    }
  });

  test('B — replay cross-links round trip: each live surface opens the replay (new tab) → go-live returns to the live audience (same tab) → absent once ended', async ({
    browser,
  }) => {
    const t = token();
    const aliceContext = await authedContext(browser, 'alice');
    const operatePage = await aliceContext.newPage();
    const benContext = await authedContext(browser, 'ben');
    const benPage = await benContext.newPage();
    const mariaContext = await authedContext(browser, 'maria');
    const mariaPage = await mariaContext.newPage();
    // The audience views the public session anonymously (Constraint 4).
    const audienceContext = await anonContext(browser);
    const audiencePage = await audienceContext.newPage();

    try {
      const sessionId = await provisionStartedSession(
        operatePage,
        benPage,
        mariaPage,
        `Replay round-trip journey ${t}`,
      );

      // ── Moderator operate: the replay link opens the replay in a NEW TAB and
      //    the replayed graph renders (D5 — popup, not in-page nav). ──────────
      const modReplayLink = operatePage.getByTestId('replay-link-action');
      await expect(modReplayLink, 'the moderator replay link is present').toBeVisible({
        timeout: WS_TIMEOUT,
      });
      await expectNoAxeViolations(operatePage, 'moderator operate, replay link present');
      const [modReplayTab] = await Promise.all([
        operatePage.waitForEvent('popup'),
        modReplayLink.click(),
      ]);
      await modReplayTab.waitForLoadState();
      await expect(modReplayTab).toHaveURL(new RegExp(`/a/replay/${sessionId}$`));
      await expect(
        modReplayTab.getByTestId('audience-replay-playback'),
        'the moderator replay link lands the replay surface and the graph renders',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      // Axe over the landed audience replay surface (one of the four routes).
      await expectNoAxeViolations(modReplayTab, 'audience replay, landed from moderator');
      await modReplayTab.close();

      // ── Participant operate (ben): the footer replay link opens the replay in
      //    a new tab and the graph renders. ───────────────────────────────────
      const partReplayLink = benPage.getByTestId('participant-replay-link');
      await expect(partReplayLink, 'the participant replay link is present').toBeVisible({
        timeout: WS_TIMEOUT,
      });
      await expectNoAxeViolations(benPage, 'participant operate, replay link present');
      const [partReplayTab] = await Promise.all([
        benPage.waitForEvent('popup'),
        partReplayLink.click(),
      ]);
      await partReplayTab.waitForLoadState();
      await expect(partReplayTab).toHaveURL(new RegExp(`/a/replay/${sessionId}$`));
      await expect(
        partReplayTab.getByTestId('audience-replay-playback'),
        'the participant replay link lands the replay surface',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      await partReplayTab.close();

      // ── Audience live (anonymous): the live graph renders; the replay link
      //    opens the replay in a new tab. ─────────────────────────────────────
      await audiencePage.goto(`/a/sessions/${sessionId}`);
      await expect(
        audiencePage.getByTestId('audience-graph-root'),
        'the live audience graph renders',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      const audReplayLink = audiencePage.getByTestId('audience-replay-link');
      await expect(audReplayLink, 'the audience replay link is present').toBeVisible();
      await expectNoAxeViolations(audiencePage, 'audience live, replay link present');
      const [audReplayTab] = await Promise.all([
        audiencePage.waitForEvent('popup'),
        audReplayLink.click(),
      ]);
      await audReplayTab.waitForLoadState();
      await expect(audReplayTab).toHaveURL(new RegExp(`/a/replay/${sessionId}$`));
      await expect(
        audReplayTab.getByTestId('audience-replay-playback'),
        'the audience replay link lands the replay surface',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      await audReplayTab.close();

      // ── Replay surface while LIVE: the go-live link returns the viewer
      //    (SAME tab) to the live audience panel (D5 — in-page navigation). ──
      await audiencePage.goto(`/a/replay/${sessionId}`);
      await expect(audiencePage.getByTestId('audience-replay-playback')).toBeVisible({
        timeout: WS_TIMEOUT,
      });
      const goLiveLink = audiencePage.getByTestId('audience-go-live-link');
      await expect(
        goLiveLink,
        'the go-live link is present while the session is live',
      ).toBeVisible();
      await goLiveLink.click();
      await audiencePage.waitForURL((url) => url.pathname === `/a/sessions/${sessionId}`, {
        timeout: WS_TIMEOUT,
      });
      await expect(
        audiencePage.getByTestId('audience-graph-root'),
        'go-live returns to the live audience surface and the graph renders',
      ).toBeVisible({ timeout: WS_TIMEOUT });

      // ── End the session, then the replay surface shows NO go-live link
      //    (there is no live feed to return to). ──────────────────────────────
      await endSessionViaUi(operatePage);
      await audiencePage.goto(`/a/replay/${sessionId}`);
      await expect(
        audiencePage.getByTestId('audience-replay-playback'),
        'the replay surface still renders for an ended session',
      ).toBeVisible({ timeout: WS_TIMEOUT });
      await expect(
        audiencePage.getByTestId('audience-go-live-link'),
        'the go-live link is absent once the session has ended',
      ).toHaveCount(0);
    } finally {
      await audienceContext.close();
      await mariaContext.close();
      await benContext.close();
      await aliceContext.close();
    }
  });
});
