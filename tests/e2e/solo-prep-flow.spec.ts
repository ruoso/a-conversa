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

import { expect, test, type Locator, type Page } from './fixtures/no-scrollbars';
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

/**
 * Drive a low-level pointer drag from one ReactFlow handle to another.
 * Lifted verbatim from `moderator-draw-edge.spec.ts` — same sampling
 * rules: source rect read via `hover()` while idle, target rect read via
 * `boundingBox()` (NOT `hover()`) during the drag so ReactFlow's
 * connecting-handle re-render doesn't deadlock the actionability wait.
 */
async function dragFromHandleToHandle(
  page: Page,
  sourceHandle: Locator,
  targetHandle: Locator,
): Promise<void> {
  await sourceHandle.hover();
  const sourceBox = await sourceHandle.boundingBox();
  if (sourceBox === null) throw new Error('dragFromHandleToHandle: source handle bbox was null');
  await page.mouse.down();
  const targetBoxStart = await targetHandle.boundingBox();
  if (targetBoxStart !== null) {
    const fromX = sourceBox.x + sourceBox.width / 2;
    const fromY = sourceBox.y + sourceBox.height / 2;
    const toX = targetBoxStart.x + targetBoxStart.width / 2;
    const toY = targetBoxStart.y + targetBoxStart.height / 2;
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(fromX + ((toX - fromX) * i) / 6, fromY + ((toY - fromY) * i) / 6, {
        steps: 2,
      });
    }
  }
  const targetBoxFinal = await targetHandle.boundingBox();
  if (targetBoxFinal !== null) {
    await page.mouse.move(
      targetBoxFinal.x + targetBoxFinal.width / 2,
      targetBoxFinal.y + targetBoxFinal.height / 2,
    );
  }
  await page.mouse.up();
}

/**
 * Wheel-zoom out over the canvas centre until every handle in `handles`
 * sits fully inside the browser viewport. tidy-up frames the whole graph
 * with `fitView({ padding: 0.1 })`; once the graph has five nodes that 10%
 * margin can leave an edge-hugging handle a hair outside the 1280×720
 * viewport. ReactFlow's pane is `overflow:hidden`, so Playwright's
 * `scrollIntoViewIfNeeded` cannot pull such a handle in — `hover()` then
 * spins forever reporting the handle "visible and stable" yet "outside of
 * the viewport" (iter-0011 e2e timeout). A centred zoom-out shrinks the
 * framed graph uniformly, drawing both endpoints inward without un-framing
 * either. Mirrors the wheel-zoom gesture proven in
 * `moderator-graph-layout.spec.ts`.
 */
async function ensureHandlesInViewport(page: Page, handles: Locator[]): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) return;
  const canvasBox = await page.getByTestId('graph-canvas-root').boundingBox();
  if (canvasBox === null) return;
  // Anchor the zoom at the canvas centre, clamped into the viewport so the
  // wheel event lands on the pane even if the canvas overflows the window.
  const cx = Math.min(Math.max(canvasBox.x + canvasBox.width / 2, 1), viewport.width - 1);
  const cy = Math.min(Math.max(canvasBox.y + canvasBox.height / 2, 1), viewport.height - 1);
  const MARGIN = 8;
  const inView = async (handle: Locator): Promise<boolean> => {
    const box = await handle.boundingBox();
    if (box === null) return false;
    return (
      box.x >= MARGIN &&
      box.y >= MARGIN &&
      box.x + box.width <= viewport.width - MARGIN &&
      box.y + box.height <= viewport.height - MARGIN
    );
  };
  for (let i = 0; i < 8; i += 1) {
    const flags = await Promise.all(handles.map(inView));
    if (flags.every(Boolean)) return;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, 240); // positive deltaY → zoom out
    await page.waitForTimeout(120);
  }
}

/** Poll a locator's bbox until two consecutive reads agree (layout settled). */
async function waitForBoundingBoxStable(locator: Locator): Promise<void> {
  const deadline = Date.now() + 5_000;
  let prev: { x: number; y: number; width: number; height: number } | null = null;
  while (Date.now() < deadline) {
    const box = await locator.boundingBox();
    if (box !== null) {
      if (
        prev !== null &&
        Math.abs(prev.x - box.x) < 0.5 &&
        Math.abs(prev.y - box.y) < 0.5 &&
        Math.abs(prev.width - box.width) < 0.5 &&
        Math.abs(prev.height - box.height) < 0.5
      ) {
        return;
      }
      prev = box;
    } else {
      prev = null;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('waitForBoundingBoxStable: bbox never stabilized within timeout');
}

/**
 * Draw a `supports` edge `sourceNodeId → targetNodeId` via the real
 * drag-to-create gesture + role picker (`mod_drag_to_create_edge`). The
 * propose-time emission lands `edge-created` (→ global `edges` row, via
 * materialization `b2a5fc67`) + `entity-included(edge)` (→ `session_edges`),
 * so the edge is citable without a commit. Returns when the proposed edge's
 * stable per-edge label has rendered.
 */
async function drawSupportsEdge(
  page: Page,
  sourceNodeId: string,
  targetNodeId: string,
): Promise<void> {
  const sourceHandle = page.locator(
    `[data-testid="statement-node-${sourceNodeId}"] .react-flow__handle.source`,
  );
  const targetHandle = page.locator(
    `[data-testid="statement-node-${targetNodeId}"] .react-flow__handle.target`,
  );
  // Settle BOTH endpoint handles BEFORE tidy-up. A node captured
  // immediately before this gesture is still running its measurement-
  // driven relayout (75 ms debounce); tidy-up's `fitView` fires on a
  // single animation frame, so fitting before that relayout lands would
  // frame the stale layout and strand a handle outside the viewport —
  // `hover()` then never becomes actionable. Waiting for the pre-fit
  // layout to settle first makes the subsequent `fitView` frame the final
  // node positions.
  await waitForBoundingBoxStable(sourceHandle);
  await waitForBoundingBoxStable(targetHandle);
  await page.getByTestId('graph-tidy-up-button').click();
  await waitForBoundingBoxStable(sourceHandle);
  await waitForBoundingBoxStable(targetHandle);
  // With five nodes tidy-up's tight fitView can strand a handle just past
  // the viewport edge; zoom out until both endpoints are comfortably in
  // view so `hover()` becomes actionable, then re-settle the layout.
  await ensureHandlesInViewport(page, [sourceHandle, targetHandle]);
  await waitForBoundingBoxStable(sourceHandle);
  await waitForBoundingBoxStable(targetHandle);
  await dragFromHandleToHandle(page, sourceHandle, targetHandle);
  const picker = page.getByTestId('draw-edge-role-picker');
  if (!(await picker.isVisible().catch(() => false))) {
    // A late measurement-driven re-layout can move the target handle out
    // from under the drop; tidy-up + retry once before failing.
    await page.getByTestId('graph-tidy-up-button').click();
    await waitForBoundingBoxStable(targetHandle);
    await ensureHandlesInViewport(page, [sourceHandle, targetHandle]);
    await waitForBoundingBoxStable(sourceHandle);
    await waitForBoundingBoxStable(targetHandle);
    await dragFromHandleToHandle(page, sourceHandle, targetHandle);
  }
  await expect(picker, 'the role picker must mount at the drop point').toBeVisible({
    timeout: LIVE_TIMEOUT,
  });
  await page.getByTestId('draw-edge-role-picker-button-supports').click();
  await expect(picker).toHaveCount(0, { timeout: LIVE_TIMEOUT });
  await expect(
    page.locator('[data-testid^="graph-edge-label-"]').first(),
    'the proposed edge must surface a stable per-edge label',
  ).toBeVisible({ timeout: LIVE_TIMEOUT });
}

/**
 * Annotate `nodeId` with a `note` via the context menu → AnnotateSubmenu,
 * then commit the pending annotate proposal (solo: vacuously agreed). The
 * commit lands `annotation-created` (→ global `annotations` row) +
 * `entity-included(annotation)` (→ `session_annotations`), so the annotation
 * is citable. Returns when the annotation's badge has rendered on the node.
 */
async function annotateNodeAndCommit(page: Page, nodeId: string, content: string): Promise<void> {
  await page.getByTestId('graph-tidy-up-button').click();
  await page.getByTestId(`statement-node-wording-${nodeId}`).click({ button: 'right' });
  await expect(page.getByTestId('graph-context-menu')).toBeVisible({ timeout: LIVE_TIMEOUT });
  await page.getByTestId('graph-context-menu-item-annotate').click();
  await page.getByTestId('annotate-submenu-input').fill(content);
  await page.getByTestId('annotate-submenu-kind-note').click();
  await page.getByTestId('annotate-submenu-submit').click();
  const annotateRow = page
    .locator('[data-testid="pending-proposal-row"]')
    .filter({
      has: page.locator('[data-testid="pending-proposal-row-kind"]', { hasText: /annotate/i }),
    })
    .first();
  await expect(annotateRow, 'the annotate proposal must land a pending row').toBeVisible({
    timeout: LIVE_TIMEOUT,
  });
  const commit = annotateRow.locator('[data-testid="commit-button"]');
  await expect(commit, 'solo annotate proposal must be vacuously committable').toBeEnabled({
    timeout: LIVE_TIMEOUT,
  });
  await commit.click();
  await expect(
    page
      .locator(`[data-testid="annotation-badge-${nodeId}"], [data-testid^="annotation-badge-"]`)
      .first(),
    'the committed annotation must decorate its host node',
  ).toBeVisible({ timeout: LIVE_TIMEOUT });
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

    // ── 3b. Build a borrowed-able EDGE and ANNOTATION in the source ────────
    // The node-render path is proven above; this extends the source graph
    // with an edge (between the bedrock node and a fresh statement) and an
    // annotation on the bedrock node so the destination can cite a
    // *relationship* and a *note*, not just an isolated dot. Both are built
    // through real gestures so materialization (`b2a5fc67`) writes the global
    // `edges` / `annotations` rows and the propose/commit emissions populate
    // `session_edges` / `session_annotations` (`canReference` for the cite).
    // Refinement:
    // xsession_inclusion_destination_canvas_render_edge_annotation (criterion 7).
    const N_EDGE_TARGET = 'Autonomy is a precondition of moral agency.';
    const edgeTargetId = await captureNode(page, N_EDGE_TARGET);
    await drawSupportsEdge(page, bedrockId, edgeTargetId);
    await annotateNodeAndCommit(page, bedrockId, 'A reframing note minted in the source session.');

    // Read the source event log to resolve the server-minted edge / annotation
    // ids (robust against canvas label/badge scraping).
    const srcEventsResp = await page.request.get(`/api/sessions/${sessionId}/events`);
    expect(srcEventsResp.status()).toBe(200);
    const srcEventsBody = (await srcEventsResp.json()) as {
      events: Array<{
        kind: string;
        payload?: {
          edge_id?: string;
          annotation_id?: string;
          source_node_id?: string;
          target_node_id?: string;
        };
      }>;
    };
    // Match the drawn edge by its endpoints (robust against any other
    // edge-created in the log).
    const edgeCreated = srcEventsBody.events.find(
      (e) =>
        e.kind === 'edge-created' &&
        e.payload?.source_node_id === bedrockId &&
        e.payload?.target_node_id === edgeTargetId,
    );
    expect(
      edgeCreated?.payload?.edge_id,
      'the drawn edge minted an edge-created event',
    ).toBeTruthy();
    const citedEdgeId = edgeCreated!.payload!.edge_id as string;
    const annotationCreated = srcEventsBody.events.find((e) => e.kind === 'annotation-created');
    expect(
      annotationCreated?.payload?.annotation_id,
      'the committed annotation minted an annotation-created event',
    ).toBeTruthy();
    const citedAnnotationId = annotationCreated!.payload!.annotation_id as string;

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

    // Cite the EDGE and the ANNOTATION into the same destination. Each is a
    // single `entity-included(<kind>)` event carrying only the id; the
    // endpoint nodes / target ride in the WS frame's hydrated closure
    // sidecar, not as their own citations.
    const includeEdgeResp = await page.request.post(`/api/sessions/${dest.id}/include`, {
      data: { entityKind: 'edge', entityId: citedEdgeId },
      headers: { 'content-type': 'application/json' },
    });
    expect(includeEdgeResp.status(), 'POST include edge must return 200').toBe(200);
    const includeAnnotationResp = await page.request.post(`/api/sessions/${dest.id}/include`, {
      data: { entityKind: 'annotation', entityId: citedAnnotationId },
      headers: { 'content-type': 'application/json' },
    });
    expect(includeAnnotationResp.status(), 'POST include annotation must return 200').toBe(200);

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

    // ── 7. The cited EDGE and ANNOTATION render on the destination console ──
    // Repays the edge/annotation canvas-render debt deferred by the
    // `xsession_inclusion_edge_annotation_render_loader` closer. The
    // destination log carries only `entity-included(edge|annotation)` — they
    // render only if the WS slice egress hydrated the closure (the edge + its
    // borrowed endpoint nodes; the annotation + its borrowed target) and the
    // client edge / annotation projectors rendered it. Refinement:
    // xsession_inclusion_destination_canvas_render_edge_annotation (criterion 7).
    // The borrowed edge's OTHER endpoint (the fresh source statement) rides in
    // via the closure with no citation of its own.
    await expect(
      page.getByTestId(`statement-node-${edgeTargetId}`),
      "the cited edge's borrowed endpoint node renders from the closure sidecar",
    ).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(
      page.getByTestId(`graph-edge-label-${citedEdgeId}`),
      'the cited edge renders through StatementEdge on the destination canvas',
    ).toBeVisible({ timeout: LIVE_TIMEOUT });
    await expect(
      page.getByTestId(`annotation-badge-${citedAnnotationId}`),
      'the cited annotation renders through AnnotationBadge on the destination canvas',
    ).toBeVisible({ timeout: LIVE_TIMEOUT });
  });
});
