# sl_e2e — Playwright e2e: lifecycle flows

## TaskJuggler entry

`session_lifecycle.sl_e2e` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
102–107, the last functional leaf of the `session_lifecycle` group). Back-link
note on the task:

> Against the compose stack with the seeded user pool: a moderator ends a live
> session (row flips to ended, see-replay present, audience join-live gone); a
> moderator restarts an ended session (row returns to live, both join-live and
> see-replay present); the replay link on each live surface
> (moderator/participant/audience) opens the replay; the 'go live' link returns
> from replay to the audience panel while live and is absent once ended.
> Per-locale projects + axe per the established e2e conventions.

`depends !sl_mod_lifecycle_actions, !sl_live_replay_link, !sl_replay_navigation`
(`tasks/77-session-lifecycle.tji:105`) — every functional leaf in the
session-lifecycle group must be on `main` before this cross-surface suite can
drive them together. The downstream `sl_docs`
(`session_lifecycle.sl_docs`, `tasks/77-session-lifecycle.tji:109–113`) depends
on this task (`depends !sl_e2e`), and `m_session_lifecycle` (M12,
`tasks/99-milestones.tji`) gates on the group.

This is the **cross-surface e2e task that six predecessor refinements deferred
their round-trip assertions to.** Each shipped a thin single-surface
presence/href/axe spec and explicitly named `sl_e2e` as the owner of the
cross-bundle navigation it could not observe in isolation:

- `sl_replay_link_moderator` (commit 04407367) — moderator operate replay link;
- `sl_replay_link_participant` (commit 17932892) — participant footer replay link;
- `sl_replay_link_audience` (commit ce289e9e) — audience live replay link;
- `sl_session_list_replay_always` (commit 025a2d25) — see-replay on every started row;
- `sl_replay_go_live` (commit 8382f1b7) — go-live from replay → audience;
- (with `sl_mod_end_action` / `sl_mod_restart_action` / `sl_restart_endpoint`
  supplying the end/restart controls this suite drives).

Per the UI-stream e2e policy's **wiring-task-inherits-deferred-debt** rule, this
refinement collects every one of those deferred scenarios into a single
cross-surface journey suite.

## Effort estimate

**1.5d** (from the `.tji`). The largest leaf in the group, and rightly so: a
multi-context journey suite spanning four surface bundles (moderator,
participant, audience-live, audience-replay) plus the discovery list, exercising
end → restart → replay-navigation → go-live, each landed route axe-scanned. No
production code changes — all six predecessor features are on `main`; this task
writes Playwright specs, a reusable "reach a started session" helper, and one
new Playwright project. The effort is in orchestrating the multi-context flow
reliably (popup handling for new-tab replay links, WS-propagation polling) and
keeping it stable, not in new design.

## Inherited dependencies

**Settled (all on `main`, all shipped 2026-06-13):**

- **`sl_mod_lifecycle_actions`** — the moderator end/restart controls this suite
  drives:
  - `sl_mod_end_action` — `apps/moderator/src/layout/EndSessionActionButton.tsx`
    (testid `end-session-action-button`, line 35) +
    `EndSessionConfirmModal.tsx` (modal `end-session-confirm-modal` line 170,
    submit `end-session-confirm-submit` line 198, error
    `end-session-confirm-error` line 212);
  - `sl_mod_restart_action` —
    `apps/moderator/src/layout/RestartSessionActionButton.tsx` (testid
    `restart-session-action-button`, line 57) + `RestartSessionConfirmModal.tsx`
    (modal `restart-session-confirm-modal` line 173, submit
    `restart-session-confirm-submit` line 204, error
    `restart-session-confirm-error` line 218). Shown only for an ended session.
  - `sl_restart_endpoint` — `POST /api/sessions/:id/restart` + the
    `session-restarted` event kind (`packages/shared-types/src/events.ts`).
- **`sl_live_replay_link`** — the three live-surface replay links:
  - `apps/moderator/src/layout/ReplayLinkAction.tsx` (testid
    `replay-link-action`, line 47);
  - `apps/participant/src/layout/ParticipantReplayLink.tsx` (testid
    `participant-replay-link`, line 50);
  - `apps/audience/src/routes/AudienceReplayLink.tsx` (testid
    `audience-replay-link`, line 62). All open the replay as a **separate
    tab/surface** (the live surfaces keep their running view —
    `tasks/77-session-lifecycle.tji:69`).
- **`sl_replay_navigation`** — the session-list + replay cross-links:
  - `sl_session_list_replay_always` — `apps/root/src/discovery/SeeReplayLink.tsx`
    (testid `session-see-replay-link`, line 46) now shown on every **started**
    row (live or ended); the companion `JoinLiveLink.tsx` (testid
    `session-join-live-link`, line 48) shows on live rows. A live row shows
    **both** (the relaxed D6 invariant); an ended row shows see-replay but not
    join-live; a lobby row shows neither replay link.
  - `sl_replay_go_live` — `apps/audience/src/routes/AudienceGoLiveLink.tsx`
    (testid `audience-go-live-link`, line 60), a **same-tab** return link on the
    replay surface, present only while the session is live (derived from the
    loaded log via `apps/audience/src/replay/sessionLiveness.ts`).

**Pending:** none. Every surface this suite drives is on `main`. This task is the
last functional leaf before `sl_docs`.

## What this task is

Write the **cross-surface lifecycle Playwright suite** that drives the
end/restart lifecycle and the live↔replay round trip across real browser
contexts on the compose stack, exercising the user-visible behavior the six
predecessor features added — the behavior each predecessor's thin single-surface
spec could not observe because it lives in one bundle. Concretely, the suite
covers two journeys:

1. **Lifecycle reflected in the session list.** A moderator creates and starts a
   public session; the discovery list shows the started row with **both**
   join-live and see-replay. The moderator **ends** the session; the row flips
   to ended — see-replay still present, join-live **gone**. The moderator
   **restarts** the session; the row returns to live — **both** affordances back.

2. **Replay cross-links round trip.** On a live session, the replay link on each
   live surface (moderator `/m/sessions/:id/operate`, participant
   `/p/sessions/:id`, audience `/a/sessions/:id`) **opens the replay**
   (`/a/replay/:id`) in a new tab and the replayed graph renders. On the replay
   surface while the session is live, the **go-live** link is present and
   **returns** the viewer (same tab) to the audience panel; once the session has
   **ended**, the replay surface shows **no** go-live link.

Each landed route gets an **axe** WCAG A/AA scan (zero violations, ADR 0040). The
suite runs **single-locale en-US** under one new Playwright project, per the
established cross-surface/journey convention — see **D2** for why this does not
duplicate the per-locale label coverage the predecessors already pinned.

## Why it needs to be done

The six predecessor features each shipped with a thin spec that pins its own
surface in isolation (link present, href correct, axe clean) but explicitly
**cannot** assert the cross-bundle outcome: clicking the moderator replay link
actually lands the replay surface and renders the graph; ending a session
actually removes join-live from the discovery row a different bundle renders;
the go-live link actually returns to a live audience feed. Those are
emergent, multi-surface behaviors that only a compose-stack e2e can observe. The
operator registered the lifecycle controls and the live↔replay round trip on
2026-06-13 (`tasks/77-session-lifecycle.tji:1–34`) as user-facing product asks;
this suite is the durable proof that the round trips work end to end.

Per the UI-stream e2e policy, a **wiring task inherits the deferred-e2e debt** of
the tasks it makes jointly observable. This is that task. Without it, six
refinements' worth of "owned by `sl_e2e`" assertions stay unpaid. Downstream,
`sl_docs` (`tasks/77-session-lifecycle.tji:109–113`) folds the lifecycle and
cross-links into `DESIGN.md` / `docs/architecture.md` and runs the
ADR/refinement amendment pass — it depends on this suite being green.

## Inputs / context

Real file paths with line numbers (verified against `main`):

- **The `.tji` task block** —
  [`tasks/77-session-lifecycle.tji:102–107`](../../77-session-lifecycle.tji),
  enumerating the four behaviors and "per-locale projects + axe per the
  established e2e conventions."

- **The cross-surface multi-context pattern (the closest model):**
  `tests/e2e/cross-surface-lobby-start.spec.ts` — three real browser contexts
  (alice host, ben/maria debaters) via `authedContext(browser, username)`,
  numbered-step journey, API-create-then-UI-drive, belt-and-suspenders
  assertions with WS-propagation timeouts. **This file already encodes the
  "reach a started session" flow**: create via `POST /api/sessions`, both
  debaters self-claim (`/p/sessions/:id/invite?role=debater-{A,B}` →
  `invite-acceptance-join-button`), moderator's invite view enables
  `invite-enter-session`, click → moderator lands `/m/sessions/:id/operate`
  (`route-operate`), debaters auto-navigate to `/p/sessions/:id`. Reuse this as
  the suite's `startSession` helper (extract or mirror it). A started session
  has a non-empty log (the start emits lifecycle events), so the discovery row
  shows see-replay — distinguishing it from a lobby row.

- **Discovery list — where the lifecycle is observed:**
  - `apps/root/src/App.tsx:46–47` — `/sessions` → `PublicSessionsRoute`,
    `/sessions/mine` → `MySessionsRoute`. The host (alice) sees her session on
    **`/sessions/mine`** (deterministic, host-owned); it is also public so it
    appears on `/sessions`. Use `/sessions/mine` for the row-state assertions.
  - `apps/root/src/discovery/SeeReplayLink.tsx:46` — testid
    `session-see-replay-link`, href `/a/replay/:id`. Shown on every started row
    after `sl_session_list_replay_always`.
  - `apps/root/src/discovery/JoinLiveLink.tsx:48` — testid
    `session-join-live-link`. Shown on live rows; **absent** once ended.
  - Scope assertions to the **created session's row** by filtering on the href
    containing the session id (both affordances' hrefs carry it) rather than
    relying on a single global testid — multiple rows may be present.

- **Live surfaces + their replay links:**
  - Moderator: `/m/sessions/:id/operate` (`route-operate`); replay link
    `replay-link-action` (`apps/moderator/src/layout/ReplayLinkAction.tsx:47`).
  - Participant: `/p/sessions/:id` (`apps/participant/src/App.tsx:135`,
    `OperateRoute`); replay link `participant-replay-link`
    (`apps/participant/src/layout/ParticipantReplayLink.tsx:50`).
  - Audience: `/a/sessions/:sessionId` (`apps/audience/src/App.tsx:182`,
    `AudienceLiveRoute`); replay link `audience-replay-link`
    (`apps/audience/src/routes/AudienceReplayLink.tsx:62`). The three live-surface
    replay links open the replay **in a new tab** (separate surface, the running
    view is preserved — `tasks/77-session-lifecycle.tji:69`,
    `sl_replay_link_audience` D-notes) — drive them with
    `context.waitForEvent('page')` / `page.waitForEvent('popup')`, not in-page
    navigation.

- **Replay surface — the landing target + the go-live link:**
  - `apps/audience/src/App.tsx:195–196` — `/a/replay/:sessionId` (+ locale
    variant) → `AudienceReplayRoute`.
  - `apps/audience/src/routes/AudienceReplayRoute.tsx:62,88,97` — loading
    (`audience-replay-loading`), unavailable (`audience-replay-unavailable`),
    retry (`audience-replay-retry`) branches; the `ready` branch renders
    `ReplayPlaybackContainer`.
  - `apps/audience/src/replay/ReplayPlaybackContainer.tsx:230` — the playback
    surface root `audience-replay-playback` (the "replayed graph renders"
    marker), with chapter index (`audience-replay-chapter-index`, 247) and
    controls (`audience-replay-controls`, 259).
  - `apps/audience/src/routes/AudienceGoLiveLink.tsx:60` — go-live link
    `audience-go-live-link`, **same-tab** href `/a/sessions/:id`, present only
    while the session is live (`sl_replay_go_live` D1/D2).

- **e2e fixtures (the reusable seams):**
  - `tests/e2e/fixtures/authed-context.ts` — `authedContext(browser, username)`
    opens a fresh context with the user's pre-seeded auth jar (no OIDC dance at
    test time); used by every multi-context spec.
  - `tests/e2e/fixtures/dev-users.ts` — the seeded user pool (alice = host,
    ben/maria = debaters).
  - `tests/e2e/global-auth.setup.ts` + `playwright.config.ts` `setup-auth`
    project — writes per-user jars to `test-results/auth-<username>.json`;
    downstream projects declare `dependencies: ['setup-auth']`.
  - `tests/e2e/fixtures/no-scrollbars.ts` — import `test`/`expect` from here (the
    repo convention; adds the no-visible-scrollbar `afterEach`).
  - `tests/e2e/fixtures/locales.ts` — `lookup(CATALOGS[locale], key)` +
    `localeForProject(name)`, for resolving localized labels from the real
    catalogs (used if any label text is asserted).

- **Axe integration (the established pattern):**
  `tests/e2e/moderator-end-session.spec.ts` — `import AxeBuilder from
  '@axe-core/playwright'`; `const WCAG_AA_TAGS = ['wcag2a','wcag2aa','wcag21a','wcag21aa']`;
  `const results = await new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze();`
  then `expect(results.violations.map(v => `${v.id} (${v.nodes.length})`)).toEqual([])`.
  Mirror this per landed route.

- **Playwright project precedents:**
  - `playwright.config.ts` `chromium-cross-surface` (≈ lines 666–695) — the
    three-context journey project, `locale: 'en-US'`, `ignoreHTTPSErrors: true`,
    `dependencies: ['setup-auth']`, alice's jar at project level, regex
    `testMatch` covering the cross-surface specs. **The shape this task's new
    project copies.**
  - `chromium-end-session-{locale}` / `chromium-restart-session-{locale}` /
    `chromium-replay-link-{locale}` (≈ lines 368–423) — the **per-locale**
    projects the moderator predecessors landed (label coverage already paid
    ×3 there).
  - `chromium-audience-replay` (line 515) / `chromium-audience-skeleton` —
    the **single-locale en-US** audience projects the audience predecessors
    landed.

- **Make targets:** `make test:e2e:compose` (`Makefile`, ≈ 107–122) — drops
  volumes, `make up` (dev mode), waits for `/healthz`, runs `make test:e2e`,
  tears down `-v`. `make test:e2e` runs against an already-running stack
  (`PLAYWRIGHT_BASE_URL` override). Browser-install pre-flight for first-time
  local runners is owned by `sl_e2e_browser_install` (already in the WBS,
  `tasks/77-session-lifecycle.tji:116–121`) — **not** this task.

- **ADRs:**
  - [`0008`](../../../docs/adr/0008-e2e-framework-playwright.md) — Playwright is
    the e2e framework; multi-context journeys are its sweet spot.
  - [`0040`](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)
    — axe WCAG A/AA, zero violations, over the live rendered page.
  - [`0024`](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md) —
    required locales en-US/pt-BR/es-419 (label coverage; see **D2**).
  - [`0045`](../../../docs/adr/0045-audience-replay-surface-visibility-gating.md)
    — replay visibility enforced at the server data layer; this suite uses a
    **public** session so anonymous/authenticated replay and live access both
    hold (no visibility edge cases driven here — those are pinned at the
    predecessors' unit/component layers).
  - [`0022`](../../../docs/adr/0022-no-throwaway-verifications.md) — all specs
    durable and committed.

## Constraints / requirements

1. **Runs against the compose stack with the seeded user pool** (the `.tji`
   wording) — `make test:e2e:compose`, real Postgres + Authelia + app, no
   mocking of the WS/HTTP seams. Sessions are created and started through the
   real API + UI (the `cross-surface-lobby-start` flow), not seeded directly into
   the store.
2. **Multi-context, three real browser contexts** via `authedContext` — alice
   (host/moderator), ben and maria (debaters), per the cross-surface convention.
   Allocate all contexts up front and close them in a `finally` block (the
   `cross-surface-lobby-start` teardown discipline).
3. **Each `test()` provisions its own session** (create + start) for isolation —
   no shared mutable session across the two journeys; the end/restart journey
   mutates lifecycle state and must not leak into the replay-navigation journey.
4. **Use a public session** so the audience-live and replay surfaces are reachable
   (anonymous-public live per ADR 0029, anonymous-public replay per ADR 0045)
   without per-viewer visibility setup — the round trips are the subject, not the
   visibility gate.
5. **New-tab replay links** (moderator/participant/audience) are followed via
   `context.waitForEvent('page')` / `popup`; the **same-tab** go-live link is
   followed via in-page navigation (assert the landed URL is `/a/sessions/:id`).
6. **Session-list assertions scope to the created session's row** (filter by the
   href carrying the session id); assert presence/absence of
   `session-join-live-link` and `session-see-replay-link` per lifecycle state.
7. **Axe scan on each landed route** with the relevant affordance present —
   moderator operate, participant operate, audience live, audience replay — WCAG
   A/AA tags, zero violations (ADR 0040), using the `moderator-end-session.spec.ts`
   `AxeBuilder` pattern.
8. **Single-locale en-US, one new Playwright project** (`chromium-session-lifecycle`),
   modeled on `chromium-cross-surface` (`dependencies: ['setup-auth']`, alice
   jar, `ignoreHTTPSErrors: true`) — per the established cross-surface/journey
   convention and **D2**. No new per-locale projects.
9. **WS-propagation polling**, not fixed sleeps — assert state transitions
   (`toBeEnabled`, `toBeVisible`, `waitForURL`) with generous timeouts
   (the cross-surface specs use `15_000`), since end/restart and join propagate
   over WS to other contexts.
10. **No production code changes.** If a spec exposes a missing test seam (e.g. a
    row needs a stable per-session selector), prefer href-based scoping over
    adding a testid; if a testid is genuinely required, that is a small targeted
    edit, not a feature change — flag it in the Status block.

## Acceptance criteria

All tests durable and committed per **ADR 0022** (no throwaway verifications).
E2e per **ADR 0008**; axe per **ADR 0040**.

1. **Lifecycle-in-session-list journey (Playwright, multi-context).** A new spec
   (e.g. `tests/e2e/session-lifecycle-journey.spec.ts`, `test()` block A):
   - alice creates a **public** session and starts it via the
     `cross-surface-lobby-start` flow (ben + maria join, alice clicks
     `invite-enter-session`, alice lands `route-operate`);
   - on `/sessions/mine`, the created session's row shows **both**
     `session-join-live-link` and `session-see-replay-link`;
   - alice ends the session (`end-session-action-button` →
     `end-session-confirm-modal` → `end-session-confirm-submit`); reloading
     `/sessions/mine`, the row shows `session-see-replay-link` **present** and
     `session-join-live-link` **absent**;
   - alice restarts the session (`restart-session-action-button` →
     `restart-session-confirm-modal` → `restart-session-confirm-submit`);
     reloading `/sessions/mine`, the row shows **both** affordances again;
   - an **axe** scan (WCAG A/AA, zero violations) runs over the moderator operate
     view with the end-session dialog open and over the `/sessions/mine` list.
2. **Replay-cross-links round-trip journey (Playwright, multi-context).** Same
   spec, `test()` block B, on a freshly started public session:
   - **moderator** operate (`/m/sessions/:id/operate`): `replay-link-action`
     present; clicking it opens a new tab at `/a/replay/:id` and the replay
     surface reaches `audience-replay-playback` (the replayed graph renders);
   - **participant** operate (`/p/sessions/:id`, ben's context):
     `participant-replay-link` present; clicking opens a new tab landing the
     replay surface (`audience-replay-playback`);
   - **audience** live (`/a/sessions/:id`, anonymous or authenticated context):
     `audience-replay-link` present; clicking opens a new tab landing the replay
     surface;
   - on the replay surface **while the session is live**:
     `audience-go-live-link` present; clicking it navigates **in the same tab**
     to `/a/sessions/:id` and the live audience surface renders;
   - alice **ends** the session; reaching `/a/replay/:id` again, the replay
     surface renders but `audience-go-live-link` is **absent**;
   - an **axe** scan (WCAG A/AA, zero violations) runs over each landed route
     with its affordance present (moderator operate, participant operate,
     audience live, audience replay).
3. **New Playwright project.** A `chromium-session-lifecycle` project added to
   `playwright.config.ts`, modeled on `chromium-cross-surface`: `locale: 'en-US'`,
   `dependencies: ['setup-auth']`, alice's jar at project level,
   `ignoreHTTPSErrors: true`, `testMatch` for the new spec file(s). Single locale
   per **D2** — no per-locale fan-out.
4. **Green under `make test:e2e:compose`.** The suite passes against a freshly
   provisioned compose stack (clean-volume boot) — the run mode the `.tji`
   specifies ("against the compose stack with the seeded user pool").
5. **No new deferral debt.** Every scenario the six predecessors deferred to
   `sl_e2e` is covered here (moderator/participant/audience replay-link landing,
   session-list see-replay-on-started + join-live-gone-when-ended, go-live
   present-when-live / absent-when-ended). This refinement registers **no new
   future e2e task** — all wiring is on `main` and observable now. (The unrelated
   browser-install pre-flight debt is already its own WBS leaf,
   `sl_e2e_browser_install`.)
6. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — one spec file, two multi-context `test()` blocks, under one new project;
  not six per-surface specs nor one monolith test.** The two journeys
  (lifecycle-in-list, replay-round-trip) are distinct concerns with distinct
  failure modes, so they are separate `test()` blocks (each provisioning its own
  session for isolation, requirement #3); but they share the `startSession`
  helper and the three-context setup, so they live in one spec file under one
  project. **Alternatives rejected:** (a) one giant `test()` doing end → restart
  → replay → go-live in sequence — a single failure anywhere fails the whole
  journey and the trace is hard to localize; the two-block split keeps each
  journey independently diagnosable. (b) Six per-surface specs — that just
  re-creates the thin specs the predecessors already shipped; this task's value
  is precisely the *cross-bundle* assertions a per-surface spec cannot make.

- **D2 — single-locale en-US, following the established cross-surface/journey
  convention; do NOT fan the journey out per-locale.** The `.tji` note says
  "per-locale projects + axe per the established e2e conventions" — and **the
  established convention for cross-surface/journey specs is single-locale en-US**:
  `chromium-cross-surface` (the multi-context journey project) runs en-US only,
  as do every audience/participant journey project. Per-locale fan-out exists for
  the **label-bearing single-surface** specs, and that coverage is **already
  paid**: the moderator predecessors run `chromium-{end,restart,replay-link}-session`
  in all three locales (label text pinned ×3), and the audience/participant
  predecessors pin their localized labels at the catalog-parity + component-test
  layers per the single-locale audience convention. This suite's subject is
  **cross-bundle navigation and lifecycle state propagation** — behavior, not
  label text — for which a locale switch buys zero new coverage while tripling a
  heavy multi-context run's wall-clock and flake surface. So "per the established
  e2e conventions" resolves to en-US here. **Alternative rejected:** literal
  three-locale fan-out of the whole journey — it would re-exercise WS propagation
  and four-surface navigation ×3 to re-assert localized strings already pinned by
  the predecessors and by ADR 0024's catalog-parity tests; pure cost, no signal.
  *(Surfaced in the return summary as a non-obvious call.)*

- **D3 — provision started sessions through the real lobby-start flow, not by
  seeding the store.** The `.tji` requires running "against the compose stack
  with the seeded user pool"; the discovery list, end/restart, and replay
  surfaces all read real persisted state, so the session must be genuinely
  created and started (started_at set, a real log present) for the row to show
  see-replay and the replay surface to render. The `cross-surface-lobby-start`
  spec already encodes exactly this flow — reuse it (extract a shared
  `startSession(alicePage, benPage, mariaPage)` helper or mirror the steps).
  **Alternative rejected:** `wsStoreSeed` / synthetic-session seeding (used by
  the moderator-canvas and audience-replay specs) — that bypasses the server and
  produces no real discovery row or lifecycle-event log, which is precisely what
  this suite must observe.

- **D4 — public session, no per-viewer visibility setup.** Using a public
  session makes the audience-live and replay surfaces anonymously reachable
  (ADR 0029 live, ADR 0045 replay) and keeps the test focused on the round trips.
  Private-session visibility gating is a server-data-layer concern (ADR 0045)
  already pinned by the predecessors' unit/component tests and the server
  visibility tests; re-driving it here would add setup noise without testing this
  task's subject. **Alternative rejected:** a private session with
  participant/host contexts to exercise auth-gated replay — out of scope; the
  visibility boundary is not what end/restart/round-trip wiring needs to prove.

- **D5 — follow new-tab replay links via `waitForEvent('page')`, follow the
  same-tab go-live link via in-page navigation.** This mirrors the shipped
  behavior contracts: the three live-surface replay links open a separate
  tab/surface to preserve the running live view
  (`tasks/77-session-lifecycle.tji:69`; `sl_replay_link_*` decisions), while the
  go-live link is a same-tab "return" (`sl_replay_go_live` D1). The spec must
  drive each accordingly — asserting a popup for the former and a URL change for
  the latter — or it would either miss the new tab or wrongly expect navigation.

- **D6 — no new ADR.** This task composes only existing seams: the Playwright
  project shape (ADR 0008 / `chromium-cross-surface`), the axe pattern (ADR 0040
  / `moderator-end-session.spec.ts`), the `authedContext` multi-context fixture,
  and the `cross-surface-lobby-start` start flow. It adds no dependency, no
  architectural seam, and no security trade-off — it asserts behavior already
  shipped. The locale-scope reading (D2) is a convention application, not a new
  decision record. The DESIGN.md / docs / ADR-amendment fold-in is owned by
  `sl_docs`.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- Created `tests/e2e/session-lifecycle-journey.spec.ts` — cross-surface lifecycle suite with two `test()` blocks: (A) lifecycle reflected in My Sessions list; (B) replay cross-links round trip.
- Block A: alice creates and starts a public session via the lobby-start flow; `/sessions/mine` row shows both `session-join-live-link` and `session-see-replay-link`; end removes join-live; restart restores both; axe scan over moderator operate (end-dialog open) and session list.
- Block B: on a freshly started public session, moderator/participant/audience replay links each open `/a/replay/:id` in a new tab and `audience-replay-playback` renders; the go-live link navigates same-tab to `/a/sessions/:id` while live; ending the session removes go-live from the replay surface; axe scan over all four landed routes.
- Edited `playwright.config.ts` — added `chromium-session-lifecycle` project: `locale: 'en-US'`, `dependencies: ['setup-auth']`, alice's auth jar at project level, `ignoreHTTPSErrors: true`, `testMatch` for the new spec.
- Three authed contexts (alice host, ben/maria debaters) + anonymous audience context per journey; WS-propagation polling with 15 s timeouts; new-tab links via `waitForEvent('page')`, same-tab go-live via in-page navigation.
- All six predecessor deferred scenarios covered (moderator/participant/audience replay-link landing, session-list see-replay-on-started + join-live-gone-when-ended, go-live present-when-live / absent-when-ended). No new e2e deferral debt registered.
- No production code changes; href-based row scoping used throughout (no new testid needed).
