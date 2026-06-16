// Solo-prep capstone flow e2e — one coherent operate-console journey that
// proves a solo prep session behaves as designed *without a second
// participant*: create-via-toggle → build/classify/decompose a graph
// through REAL `propose` round-trips → auto-commit with nobody else in the
// room → operator axiom-mark self-target → make public → cite a node into a
// new session (starts fresh) → confirm there is no promotion-to-live path.
//
// Refinement: tasks/refinements/solo_prep/sp_e2e.md
// TaskJuggler: solo_prep.sp_e2e
// ADRs:        0008 (Playwright + compose layering), 0021 (event envelope),
//              0022 (no throwaway verifications / no seeded fake e2e),
//              0024 (frontend i18n), 0027 (propose emits entity events),
//              0030 (capture wording-only), 0040 (axe),
//              0049 (solo-prep party-of-one agreement + operator position).
//
// **The deferred-e2e owner.** Every solo-prep predecessor landed thin,
// surface-local coverage (the toggle, the console treatment, the badge) and
// named `sp_e2e` as the leaf that pins the *whole* prep workflow at the seam
// they meet. This spec discharges that debt. It adds no product code.
//
// **Real server round-trip for the graph (Decision D1).** The build /
// classify / decompose / axiom-mark steps fire real WS `propose` envelopes
// against the compose stack (the `moderator-real-capture-flow.spec.ts`
// pattern), NOT `seedWsStore`. Two hard reasons, not preference: (a) the
// capstone exists to prove the solo commit gate fires *server-side* end to
// end — a client-only seed bypasses the very gate under test; and (b)
// `POST /sessions/:id/include` validates the cited entity exists in
// `session_nodes` via `canReference`, so a client-only node would 403.
//
// **No second participant (the core proof).** The spec never seeds or
// self-claims a debater. Classification / wording / structural facets reach
// `'agreed'` and commit from the lone operator's action alone — the
// satisfied-by-construction agreement rule (ADR 0049) surfaced end to end.
// A captured node's wording-commit affordance MOUNTING with zero votes from
// anyone is impossible in a non-solo session; that it mounts and commits is
// itself the solo proof.
//
// **Make-public + cite are API-driven and run once (Decisions D2/D3).** No
// moderator-UI affordance exists today for either a post-creation privacy
// flip or a cite/include control, so these steps drive the shipped HTTP
// endpoints (`page.request.patch` / `.post`) exactly as the sibling specs
// create sessions via `page.request.post('/api/sessions')`. The localized
// surface here is the operate console, so the create→build→axiom-mark→
// no-promotion→axe portion runs under the three `chromium-solo-prep-<locale>`
// projects; the make-public + cite + start-fresh assertions carry no
// localized strings and run once, gated on the en-US project inside the spec
// (triplicating them buys no i18n signal and triples wall-clock).
//
// **"Starts fresh" is asserted at the event-log seam, not the destination
// canvas.** `POST /include` emits ONLY an `entity-included` event into the
// destination (no `node-created`, no facet events) — so by construction the
// cited node carries none of its prep classification / axiom / substance
// stances ("citation binds no one", docs/solo-prep.md:42-48). We pin that
// directly against the destination's event log (the system seam D2 scopes).
// NOTE: rendering a cross-session cited node on the destination *operate
// console* is not yet wired — the read path has no loader synthesizing the
// global `node-created` ahead of `entity-included`, and `projectFromLog`
// throws on such a log (apps/server/src/projection/replay.ts:377-381). That
// gap is surfaced as the follow-up task `xsession_inclusion_render_loader`.

import AxeBuilder from '@axe-core/playwright';

import { LOCALE_COOKIE_NAME, type SupportedLocale } from '@a-conversa/i18n-catalogs';

import { expect, test, type Page } from './fixtures/no-scrollbars';
import { loginAs } from './fixtures/auth';
import { isWsStoreReachable } from './fixtures/wsStoreSeed';

const TEST_USERNAME = 'alice';
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;
const LIVE_TIMEOUT = 15_000;
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

// The make-public + cite + start-fresh assertions carry no localized
// strings; run them once, on this project (Decision D3).
const API_PASS_LOCALE = 'en-US';

// The per-locale project name carries the locale tag; extract it so the
// `beforeEach` cookie override and the axe scan know the active locale.
// Mirrors `moderator-end-session.spec.ts`'s `localeForProject`.
function localeForProject(projectName: string): SupportedLocale {
  const prefix = 'chromium-solo-prep-';
  if (!projectName.startsWith(prefix)) {
    throw new Error(
      `solo-prep-flow: spec ran outside a per-locale project ("${projectName}"). ` +
        `Configure it under projects named "chromium-solo-prep-<locale>".`,
    );
  }
  return projectName.slice(prefix.length) as SupportedLocale;
}

/** Resolve a server-minted node id from its rendered wording on the canvas. */
async function readNodeIdByWording(page: Page, wording: string): Promise<string> {
  const wordingLocator = page.locator('[data-testid^="statement-node-wording-"]', {
    hasText: wording,
  });
  await expect(wordingLocator).toBeVisible({ timeout: LIVE_TIMEOUT });
  const testid = await wordingLocator.getAttribute('data-testid');
  expect(testid).toMatch(/^statement-node-wording-[0-9a-f-]+$/);
  return testid!.replace(/^statement-node-wording-/, '');
}

/**
 * Capture a free-floating node (wording-only, ADR 0030 §1) through the real
 * capture pane → `propose-action-button`. Mirrors `captureNode` in
 * `full-session-walkthrough.spec.ts` (minus the cross-context plumbing): the
 * propose fires a server-bound WS envelope and the node renders from the
 * server round-trip, not a client seed.
 */
async function captureNode(page: Page, wording: string): Promise<string> {
  // A prior gesture may have auto-staged a capture target, which leaves the
  // propose button `target-without-role`-disabled — clear it as a real
  // moderator would before a free-floating capture.
  const clearTarget = page.getByTestId('capture-target-chip-clear');
  if (await clearTarget.isVisible().catch(() => false)) {
    await clearTarget.click();
    await expect(clearTarget).toHaveCount(0, { timeout: LIVE_TIMEOUT });
  }
  await page.getByTestId('capture-text-input-textarea').fill(wording);
  const proposeButton = page.getByTestId('propose-action-button');
  await expect(proposeButton).toBeEnabled({ timeout: LIVE_TIMEOUT });
  await proposeButton.click();
  const id = await readNodeIdByWording(page, wording);
  await expect(page.getByTestId('capture-text-input-textarea')).toHaveValue('');
  return id;
}

/**
 * Commit a node's wording via the on-card affordance. In a solo session the
 * wording facet reaches `'agreed'` from the lone proposal alone (ADR 0049),
 * so this affordance mounts with NO votes — committing it here is the core
 * "commits without a second participant" proof.
 */
async function commitWordingViaCard(page: Page, nodeId: string): Promise<void> {
  await page.getByTestId('graph-tidy-up-button').click();
  const button = page.getByTestId(`node-wording-commit-affordance-button-${nodeId}`);
  await expect(
    button,
    'solo wording-commit affordance must mount on the vacuously-agreed facet (no votes)',
  ).toBeVisible({ timeout: LIVE_TIMEOUT });
  await button.click();
  await expect(button).toHaveCount(0, { timeout: LIVE_TIMEOUT });
}

/** Pick a classification kind on a node card (fires `classify-node`). */
async function classifyNode(page: Page, nodeId: string, kind: string): Promise<void> {
  await page.getByTestId('graph-tidy-up-button').click();
  const button = page.getByTestId(`node-card-classification-palette-button-${nodeId}-${kind}`);
  await expect(button).toBeVisible({ timeout: LIVE_TIMEOUT });
  await button.click();
  await expect(button).toHaveCount(0, { timeout: LIVE_TIMEOUT });
}

/** Commit a node's classification via the on-card affordance (solo: no votes). */
async function commitClassificationViaCard(page: Page, nodeId: string): Promise<void> {
  await page.getByTestId('graph-tidy-up-button').click();
  const button = page.getByTestId(`node-classification-commit-affordance-button-${nodeId}`);
  await expect(
    button,
    'solo classification-commit affordance must mount on the vacuously-agreed facet',
  ).toBeVisible({ timeout: LIVE_TIMEOUT });
  await button.click();
  await expect(button).toHaveCount(0, { timeout: LIVE_TIMEOUT });
}

test.describe('Solo-prep capstone flow — create-via-toggle → real build/commit → axiom-mark → make public → cite fresh → no promotion', () => {
  // Override the `aconversa_locale` cookie to the project's locale before any
  // SPA navigation. The auth jar carries an en-US cookie; this makes the
  // first paint use the project's locale (cookie is the dominant signal in
  // `negotiateAuthenticatedLocale`). Mirrors `moderator-end-session.spec.ts`.
  test.beforeEach(async ({ page }, testInfo) => {
    const locale = localeForProject(testInfo.project.name);
    await page.context().addCookies([{ name: LOCALE_COOKIE_NAME, value: locale, url: BASE_URL }]);
  });

  test('a solo session carries a graph from capture to commit to citation with nobody else in the room', async ({
    page,
  }, testInfo) => {
    // The journey is a long chain of real round-trips against the stack;
    // give it headroom over the 30s default (the `full-session-walkthrough`
    // precedent for multi-round-trip beats).
    test.setTimeout(120_000);
    const locale = localeForProject(testInfo.project.name);

    // `loginAs` short-circuits on the bootstrap jar's `/api/auth/me === 200`
    // and returns the operator's real user id — used for the axiom-mark
    // self-target below.
    const operator = await loginAs(page, { username: TEST_USERNAME });

    // ── 1. Create via the toggle ─────────────────────────────────────────
    // Drive the New Session form, tick "Just me — solo prep", submit. The
    // form lands on the invite route; we read the session id from the URL
    // and reach the operate console by direct navigation (the
    // `moderator-real-capture-flow` pattern — operate is reachable pre-start
    // and the solo invite gate has no debaters to wait on).
    await page.goto('/m/sessions/new');
    await expect(page.getByTestId('route-create-session')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await page
      .getByTestId('create-session-topic-input')
      .fill(`Solo prep capstone — mapping my own worldview (${locale}).`);
    const soloToggle = page.getByTestId('create-session-solo-toggle');
    await expect(soloToggle).toBeVisible();
    await soloToggle.check();
    await expect(soloToggle).toBeChecked();
    await page.getByTestId('create-session-submit').click();
    await page.waitForURL(/\/m\/sessions\/[0-9a-f-]+\/invite$/, { timeout: LIVE_TIMEOUT });
    const match = page.url().match(/\/m\/sessions\/([0-9a-f-]+)\/invite$/);
    expect(match, 'invite-route url must carry a session id').not.toBeNull();
    const sessionId = match![1] as string;

    await page.goto(`/m/sessions/${sessionId}/operate`);
    await expect(page.getByTestId('route-operate')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(page.getByTestId('graph-canvas-root')).toBeVisible({ timeout: LIVE_TIMEOUT });

    // The operate route loaded the solo console treatment: the replayed
    // `session-created` event carries `solo: true`. We read it off the same
    // event log the production code reads (the dev-only WS-store backdoor).
    // The backdoor is present in the compose stack (`make up` runs
    // NODE_ENV=development); if a production-shaped bundle hides it, the
    // behavioral solo proofs below (vacuous-agreement commits, operator
    // self-target) still pin the treatment, so we don't hard-skip.
    if (await isWsStoreReachable(page)) {
      await page.waitForFunction(
        (sid) => {
          const store = (
            window as unknown as {
              __aConversaWsStore?: {
                getState(): {
                  sessionState: Record<string, { events: { kind: string; payload?: unknown }[] }>;
                };
              };
            }
          ).__aConversaWsStore;
          if (store === undefined) return false;
          const events = store.getState().sessionState[sid]?.events ?? [];
          return events.some(
            (e) =>
              e.kind === 'session-created' &&
              (e.payload as { solo?: boolean } | undefined)?.solo === true,
          );
        },
        sessionId,
        { timeout: LIVE_TIMEOUT },
      );
    }

    // ── 2. Build / classify a graph through real proposals; commit with one
    //       participant and no votes ────────────────────────────────────────
    const N_BEDROCK = 'Confinement imposes a morally significant cost on the individual.';
    const bedrockId = await captureNode(page, N_BEDROCK);
    await expect(page.getByTestId(`statement-node-wording-${bedrockId}`)).toBeVisible();
    // The vacuously-agreed wording facet commits from the lone operator.
    await commitWordingViaCard(page, bedrockId);
    // Classify → the classification facet reaches `'agreed'` solo, commits.
    await classifyNode(page, bedrockId, 'normative');
    await commitClassificationViaCard(page, bedrockId);

    // ── 2b. At least one decompose/structural facet exercised the same way ──
    const N_DECOMPOSE = 'A flourishing life has constitutive capacities worth protecting.';
    const decomposeParentId = await captureNode(page, N_DECOMPOSE);
    await commitWordingViaCard(page, decomposeParentId);
    await page.getByTestId('graph-tidy-up-button').click();
    await page
      .getByTestId(`statement-node-wording-${decomposeParentId}`)
      .click({ button: 'right' });
    await expect(page.getByTestId('graph-context-menu')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await page.getByTestId('graph-context-menu-item-propose-decompose').click();
    await expect(page.getByTestId('decompose-component-row-0')).toBeVisible({
      timeout: LIVE_TIMEOUT,
    });
    const COMP_A = 'Ranging and foraging capacities matter.';
    const COMP_B = 'Social bonding capacities matter.';
    await page.getByTestId('decompose-component-text-0').fill(COMP_A);
    await page.getByTestId('decompose-component-classification-0-button-value').click();
    await page.getByTestId('decompose-component-text-1').fill(COMP_B);
    await page.getByTestId('decompose-component-classification-1-button-normative').click();
    await page.getByTestId('propose-decomposition-action-button').click();
    // The proposed components render on the canvas from the server
    // round-trip (ADR 0027 propose-time `node-created` + `entity-included`).
    await expect(
      page.locator('[data-testid^="statement-node-wording-"]', { hasText: COMP_A }),
    ).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(
      page.locator('[data-testid^="statement-node-wording-"]', { hasText: COMP_B }),
    ).toBeVisible({ timeout: LIVE_TIMEOUT });

    // ── 3. Operator axiom-mark — the lone operator as self-target ──────────
    await page.getByTestId('graph-tidy-up-button').click();
    await page.getByTestId(`statement-node-wording-${bedrockId}`).click({ button: 'right' });
    await expect(page.getByTestId('graph-context-menu')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await page.getByTestId('graph-context-menu-item-axiom-mark').click();
    await expect(page.getByTestId('axiom-mark-submenu')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(
      page.getByTestId('axiom-mark-submenu-empty'),
      'solo submenu must NOT show the empty state — the operator is the self-target',
    ).toHaveCount(0);
    const selfTarget = page.getByTestId(`axiom-mark-submenu-participant-${operator.userId}`);
    await expect(
      selfTarget,
      'the lone operator must be offered as the axiom-mark self-target',
    ).toBeVisible();
    await expect(selfTarget).toBeEnabled();
    await selfTarget.click();
    // The moderator-requester axiom-mark is solo-gated (ADR 0049 /
    // `sp_operator_position_acts`); in solo the facet auto-agrees, so commit
    // the pending proposal. Tolerant on the intermediate commit; firm that a
    // per-participant axiom decoration (committed or pending) lands on the
    // node — proving the axiom-mark round-tripped through the server.
    const axiomRows = page.locator('[data-testid="pending-proposal-row"]').filter({
      has: page.locator('[data-testid="pending-proposal-row-kind"]', { hasText: /Axiom/i }),
    });
    const axiomRowCount = await axiomRows.count();
    for (let i = 0; i < axiomRowCount; i += 1) {
      const commit = axiomRows.nth(i).locator('[data-testid="commit-button"]');
      if (await commit.isEnabled().catch(() => false)) {
        await commit.click().catch(() => {});
      }
    }
    const axiomBadge = page.locator(
      `[data-testid="axiom-mark-badge-${bedrockId}-${operator.userId}"], ` +
        `[data-testid="pending-axiom-mark-badge-${bedrockId}-${operator.userId}"]`,
    );
    await expect(
      axiomBadge.first(),
      'the operator self axiom-mark must decorate the node (committed or pending)',
    ).toBeVisible({ timeout: LIVE_TIMEOUT });

    // ── 6. No promotion-to-live path (negative assertion) ──────────────────
    // The design forbids converting a prep session into a multi-participant
    // live debate (docs/solo-prep.md:120-127) and no code implements it, so
    // no promote / go-live / convert affordance is present in the console.
    await page.keyboard.press('Escape').catch(() => {});
    const promotionAffordance = page.locator(
      [
        '[data-testid*="promote"]',
        '[data-testid*="go-live"]',
        '[data-testid*="convert-to-debate"]',
        '[data-testid*="open-to-debaters"]',
        '[data-testid*="promote-to-live"]',
      ].join(', '),
    );
    await expect(
      promotionAffordance,
      'a solo prep console must expose no promotion-to-live affordance',
    ).toHaveCount(0);

    // ── 7. Axe — zero WCAG 2.0/2.1 A/AA violations on the committed console ─
    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, `solo operate console axe violations (${locale})`).toEqual([]);

    // ── 4 + 5. Make public + cite into a new session, fresh ────────────────
    // API-driven and locale-agnostic, so run once on the en-US project
    // (Decision D2/D3). Reuses the already-committed, server-backed bedrock
    // node — its propose-time `entity-included` put it in `session_nodes`, so
    // `canReference` is satisfied.
    if (locale !== API_PASS_LOCALE) return;

    // 4. Flip the solo source session public (host-only PATCH).
    const privacyResp = await page.request.patch(`/api/sessions/${sessionId}/privacy`, {
      data: { privacy: 'public' },
      headers: { 'content-type': 'application/json' },
    });
    expect(privacyResp.status(), 'PATCH privacy → public must return 200').toBe(200);
    const privacyBody = (await privacyResp.json()) as { privacy: string };
    expect(privacyBody.privacy, 'the session reads back public').toBe('public');

    // 5. Create a fresh destination session and cite the public solo node.
    const destResp = await page.request.post('/api/sessions', {
      data: { topic: 'Destination for a cited prep node', privacy: 'public' },
      headers: { 'content-type': 'application/json' },
    });
    expect(destResp.status(), 'destination session creation must return 201').toBe(201);
    const dest = (await destResp.json()) as { id: string };

    const includeResp = await page.request.post(`/api/sessions/${dest.id}/include`, {
      data: { entityKind: 'node', entityId: bedrockId },
      headers: { 'content-type': 'application/json' },
    });
    expect(includeResp.status(), 'POST include must return 200').toBe(200);
    const includeBody = (await includeResp.json()) as { entityKind: string; entityId: string };
    expect(includeBody.entityKind).toBe('node');
    expect(includeBody.entityId).toBe(bedrockId);

    // "Citation binds no one — a referenced node starts fresh." The include
    // emits ONLY an `entity-included` event into the destination; the prep
    // session's classify / commit / axiom-mark events do NOT carry. We pin
    // that at the destination's event log: the cited node is referenced, but
    // no proposal / commit / vote stance accompanies it.
    const eventsResp = await page.request.get(`/api/sessions/${dest.id}/events`);
    expect(eventsResp.status()).toBe(200);
    const eventsBody = (await eventsResp.json()) as {
      events: Array<{ kind: string; payload?: { entity_id?: string } }>;
    };
    const included = eventsBody.events.filter(
      (e) => e.kind === 'entity-included' && e.payload?.entity_id === bedrockId,
    );
    expect(included.length, 'the cited node is referenced in the destination').toBe(1);
    const carriedStances = eventsBody.events.filter((e) =>
      ['proposal', 'commit', 'vote'].includes(e.kind),
    );
    expect(
      carriedStances.map((e) => e.kind),
      'the destination carries no prep facet stances — the cited node starts fresh',
    ).toEqual([]);

    // ── 6. The cited node renders on the DESTINATION operate console ───────
    // Repays the canvas-render debt deferred by `sp_e2e` and the
    // `xsession_inclusion_render_loader` criterion 6: the destination log
    // carries only an `entity-included(node)` with no wording, so the cited
    // node renders only if the WS catch-up slice egress hydrated the
    // borrowed-node content sidecar and the client projector rendered it
    // through `StatementNode`. Refinement:
    // xsession_inclusion_destination_canvas_render (acceptance criterion 6).
    await page.goto(`/m/sessions/${dest.id}/operate`);
    await expect(page.getByTestId('route-operate')).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(page.getByTestId('graph-canvas-root')).toBeVisible({ timeout: LIVE_TIMEOUT });
    // The borrowed node renders through the same `StatementNode` component
    // native nodes use, keyed by its (global) node id, carrying the wording
    // resolved from the global `nodes` row.
    await expect(
      page.getByTestId(`statement-node-${bedrockId}`),
      'the cited node renders on the destination canvas',
    ).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(page.getByTestId(`statement-node-wording-${bedrockId}`)).toHaveText(N_BEDROCK, {
      timeout: LIVE_TIMEOUT,
    });
  });
});
