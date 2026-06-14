// E2E spec for the moderator console's solo-prep treatment.
//
// Refinement: tasks/refinements/solo_prep/sp_mod_solo_ui.md
// ADRs:        docs/adr/0008-e2e-framework-playwright.md,
//              docs/adr/0022-no-throwaway-verifications.md,
//              docs/adr/0040-automated-accessibility-checks-axe-playwright.md,
//              docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md
//
// **What this spec proves.** On a solo session's `/m` console:
//   1. Visible-but-pre-satisfied vote/commit — an operator-proposed
//      classification facet reaches `'agreed'` from the lone proposal
//      alone (no second participant, no votes), so the commit affordance
//      mounts and is operable. This is the client facet-status mirror's
//      solo branch (ADR 0049) surfacing end-to-end.
//   2. Operator position acts — the axiom-mark submenu offers the lone
//      operator themselves as the self-target (the non-moderator set is
//      empty in solo); the operator can reach and fire it.
//   3. The solo console passes the axe WCAG 2.0/2.1 A/AA scan with the
//      affordances rendered (ADR 0040, pattern at
//      `create-session-flow.spec.ts:127-143`).
//
// **Why this is the right altitude.** Per `sp_mod_solo_ui` Decision R0.D5
// this task pays down its own behavioral debt inline rather than deferring
// to `sp_e2e` (continuity with `sp_create_toggle` / `sp_discovery_badge`,
// each of which landed a thin e2e). The full prep workflow (graph build,
// citation, no-promotion) stays owned by the `sp_e2e` capstone.
//
// **Setup pattern.** Mirrors `annotation-context-menu.spec.ts`: the solo
// session is created via `POST /api/sessions` with `solo: true`, the page
// is navigated to `/m/sessions/<id>/operate`, the replayed
// `session-created` event (which carries `solo: true`) is awaited, then
// the node / proposal / wording-commit / moderator-participant events are
// seeded into the moderator's Zustand WS store via `wsStoreSeed.ts`. The
// production code reads `solo` from that same event log (Decision R0.D2),
// so a client-only round-trip exercises the real read path. The seeded
// moderator participant uses the authenticated operator's real user id so
// the axiom-mark self-target names the operator.
//
// **Stops at affordance-mounted + submenu-self-target observation** rather
// than driving the full propose/commit round-trip to the server — the
// seeded node does not exist server-side, so a real commit / axiom-mark
// envelope would be rejected. The server-side acceptance of the solo
// commit gate + the moderator-requester axiom-mark is pinned by the
// server suite (`sp_agreement_satisfied` / `sp_operator_position_acts`);
// the full prep workflow is `sp_e2e`.
//
// **Locale.** en-US only — every assertion is testid-based and
// locale-independent (the cross-locale submenu strings are pinned by the
// `AxiomMarkSubmenu` Vitest parity cases). The whole-flow chain is too
// expensive to run 3x, matching `create-session-flow.spec.ts`.

import AxeBuilder from '@axe-core/playwright';

import { expect, test } from './fixtures/no-scrollbars';

import { loginAs } from './fixtures/auth';
import { isWsStoreReachable, seedParticipants, seedWsStore } from './fixtures/wsStoreSeed';

const TEST_USERNAME = 'alice';

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

const NODE_ID = '44444444-4444-4444-8444-444444444501';

interface CreatedSession {
  readonly id: string;
}

test.describe('Solo moderator console — pre-satisfied commit + operator axiom-mark self-target', () => {
  test('a solo session renders a committable classification, offers the operator axiom-mark self-target, and passes axe', async ({
    page,
  }) => {
    // 1. Login. `loginAs` returns the authenticated operator's real
    //    user id — used below so the seeded moderator participant (and
    //    thus the axiom-mark self-target) names the actual operator.
    const operator = await loginAs(page, { username: TEST_USERNAME });

    // 2. Create a SOLO session via the API. `solo: true` lands the flag
    //    on the `session-created` event the operate route replays.
    const createResp = await page.request.post('/api/sessions', {
      data: {
        topic: 'Solo prep: mapping my own worldview',
        privacy: 'private',
        solo: true,
      },
      headers: { 'content-type': 'application/json' },
    });
    expect(createResp.status(), 'solo session creation must return 201').toBe(201);
    const session = (await createResp.json()) as CreatedSession;
    expect(session.id).toBeTruthy();

    // 3. Navigate to the operate console + wait for the canvas to mount.
    await page.goto(`/m/sessions/${session.id}/operate`);
    await expect(
      page.getByTestId('graph-canvas-root'),
      'graph-canvas-root must mount on the operate route',
    ).toBeVisible({ timeout: 15_000 });

    // 4. Gate on the dev-only WS-store backdoor. Without it the rich
    //    seed-driven assertions are unreachable; defer with a clear note.
    const seedAvailable = await isWsStoreReachable(page);
    if (!seedAvailable) {
      test.skip(
        true,
        'window.__aConversaWsStore is not reachable — solo console coverage deferred (production build / bundler scope).',
      );
      return;
    }

    // 5. Wait for the replayed `session-created` event to carry `solo:
    //    true`. This is the real read path the facet-status mirror +
    //    submenu walk; it also advances the store's `lastAppliedSequence`
    //    so subsequent seeds don't collide on sequence.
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
      session.id,
      { timeout: 15_000 },
    );

    // 6. Seed the operator's own moderator participant so the axiom-mark
    //    submenu can offer the operator as the self-target (the
    //    non-moderator set is empty in solo). The real operator user id
    //    makes the self-target name the actual operator.
    await seedParticipants(page, {
      sessionId: session.id,
      participants: [
        { userId: operator.userId, role: 'moderator', screenName: operator.screenName },
      ],
    });

    // 7. Seed a captured node, a classification proposal, and a wording
    //    commit. In solo the wording facet (committed) gates the
    //    classification commit affordance, and the classification facet
    //    reaches `'agreed'` from the lone proposal alone — so the
    //    classification commit affordance mounts.
    await seedWsStore(page, {
      sessionId: session.id,
      nodes: [{ nodeId: NODE_ID, wording: 'A bedrock claim I hold' }],
      proposals: [
        { proposal: { kind: 'classify-node', node_id: NODE_ID, classification: 'fact' } },
      ],
      commits: [{ entityKind: 'node', entityId: NODE_ID, facet: 'wording' }],
    });

    // 8. The node renders.
    const node = page.getByTestId(`statement-node-${NODE_ID}`);
    await expect(node, 'the seeded statement node must render').toBeVisible({ timeout: 10_000 });

    // 9. The classification commit affordance mounts (proves the solo
    //    branch drove the classification facet to `'agreed'`) and is
    //    operable with no second participant.
    const commitButton = page.getByTestId(
      `node-classification-commit-affordance-button-${NODE_ID}`,
    );
    await expect(
      commitButton,
      'classification commit affordance must mount on the solo-derived agreed status',
    ).toBeVisible({ timeout: 10_000 });
    await expect(commitButton, 'the commit affordance must be operable (enabled)').toBeEnabled();

    // 10. Open the node context menu → axiom-mark submenu, and assert the
    //     operator is offered as the self-target (not the empty state).
    await node.click({ button: 'right' });
    const menu = page.getByTestId('graph-context-menu');
    await expect(menu, 'node context menu must mount on right-click').toBeVisible({
      timeout: 10_000,
    });
    await page.getByTestId('graph-context-menu-item-axiom-mark').click();

    const submenu = page.getByTestId('axiom-mark-submenu');
    await expect(submenu, 'axiom-mark submenu must open').toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByTestId('axiom-mark-submenu-empty'),
      'solo submenu must NOT show the empty state — the operator is the self-target',
    ).toHaveCount(0);

    const selfTarget = page.getByTestId(`axiom-mark-submenu-participant-${operator.userId}`);
    await expect(
      selfTarget,
      'the lone operator must be offered as the axiom-mark self-target',
    ).toBeVisible();
    await expect(selfTarget, 'the self-target must be operable (enabled)').toBeEnabled();

    // Fire the self-target. The seeded node is client-only so the propose
    // round-trip is not asserted to commit server-side (owned by
    // `sp_e2e`); we assert only that firing it does not break the console.
    await selfTarget.click();
    await expect(
      page.getByTestId('graph-canvas-root'),
      'the console stays mounted after firing the axiom-mark self-target',
    ).toBeVisible();

    // 11. Close the submenu and run the axe WCAG 2.0/2.1 A/AA scan with
    //     the solo affordances rendered (ADR 0040).
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('axiom-mark-submenu')).toHaveCount(0);
    await expect(commitButton).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.nodes.length})`);
    expect(summary, 'solo console must report zero axe violations').toEqual([]);
  });
});
