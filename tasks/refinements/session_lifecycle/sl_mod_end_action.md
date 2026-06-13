# sl_mod_end_action — Moderator "End session" button

## TaskJuggler entry

`session_lifecycle.sl_mod_lifecycle_actions.sl_mod_end_action` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
47–52). Back-link note on the task:

> The missing operator control for the already-shipped end endpoint (its
> refinement, `tasks/refinements/backend/end_session_endpoint.md`, names this
> UI as its client contract). Add an 'End session' action to the moderator
> session surface, modeled on the existing snapshot action button;
> confirm-before-end (ending is a visible state change) and surface the 409
> already-ended case. Localized en-US/pt-BR/es-419 (ADR 0024); axe per ADR 0040.

This is the UI half of the end-session lifecycle. It is the predecessor of the
companion "Restart session" button (`sl_mod_restart_action`, which
`depends !sl_mod_end_action`) and feeds the lifecycle Playwright suite
(`sl_e2e`, which `depends !sl_mod_lifecycle_actions`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task: one sidebar button, one
confirm-before-end modal, a single REST `POST`, and the localized strings +
component/e2e coverage. Every seam it needs (action button, confirm modal
a11y shape, REST-with-`error.code` parsing, i18n catalog wiring) already
exists and is mirrored, not invented.

## Inherited dependencies

**Settled:**

- **`backend.session_management.end_session_endpoint`** — shipped in the M3
  backend. Refinement:
  [`tasks/refinements/backend/end_session_endpoint.md`](../backend/end_session_endpoint.md).
  It names this very button as its client contract (line 31: *"Moderator UI —
  'End session' button. The console's session-detail view needs an action that
  ends the show; this is its server contract."*). The HTTP contract this
  button consumes (refinement lines 127–136):
  - **Request:** `POST /api/sessions/:id/end`, no body, auth required
    (cookie session), `:id` is the session UUID.
  - **Success (200):** a bare (un-wrapped) `SessionResponse` with `endedAt`
    now populated as an ISO-8601 string.
  - **Errors:** `400 validation-failed` (bad UUID), `401 auth-required`
    (middleware), `403 not-a-moderator` (visible non-host),
    `404 not-found` (unknown or invisible session), **`409 session-already-ended`**
    (re-ending — deliberately not idempotent; refinement lines 82, 161–163).

The implicit, also-settled fact is the moderator console itself
(`mod_create_session_form` / `mod_invite_participants` / the operate console)
and the snapshot action it is modeled on — both shipped in the moderator-UI
work-stream.

**Pending:** none — the endpoint and the console surface both exist.

## What this task is

Add an **"End session"** action to the live moderator operate console. Clicking
it opens a **confirm-before-end** dialog (ending a debate is a visible,
non-idempotent state change). Confirming issues `POST /api/sessions/:id/end`;
on success the dialog closes. The `409 session-already-ended` case (the session
was ended out from under the operator on another tab/path) is surfaced as a
localized inline error in the dialog rather than swallowed. All user-facing
strings are localized in en-US / pt-BR / es-419 (ADR 0024), and the surface
passes an axe scan (ADR 0040).

The button and dialog are **modeled on the existing snapshot action** — its
sidebar button, its accessible modal shape, its in-flight/error handling — but
the actual call is a plain REST `fetch` to the end endpoint, **not** a WS send
(see Decision D1).

## Why it needs to be done

The end endpoint shipped in M3 with no operator control — the only way to end a
session today is to hit the API directly. The operator registered the missing
button on 2026-06-13 as ask #1 of the session-lifecycle work-stream. This task
is the operator-facing half. Downstream:

- `sl_mod_restart_action` (`depends !sl_mod_end_action`) adds the inverse
  "Restart session" button and will reuse the confirm-dialog shape this task
  establishes.
- `sl_e2e` (`depends !sl_mod_lifecycle_actions`) drives the full cross-surface
  flow — a moderator ends a live session, the discovery row flips to ended,
  the audience join-live affordance disappears and see-replay appears.

## Inputs / context

Real file paths with line numbers (verified):

- **Action-button model:**
  `apps/moderator/src/layout/SnapshotActionButton.tsx:1–52` — a sidebar
  `<button>` whose `onClick` opens a Zustand flow store
  (`useSnapshotFlowStore.getState().open()`), label + aria-label via
  `useTranslation()`. The End-session button mirrors this shape.
- **Mount point:** `apps/moderator/src/routes/Operate.tsx:370` — the
  `SnapshotActionButton` is mounted in the right-sidebar slot of the operate
  console; the End-session button mounts as a sibling there. Operate route:
  `apps/moderator/src/App.tsx:69–76` (`/sessions/:id/operate`, wrapped in
  `RequireAuth mode="authenticated-only"`).
- **Confirm-modal a11y model:**
  `apps/moderator/src/layout/SnapshotLabelInputModal.tsx:1–233` — fixed
  backdrop + centered card, `role="dialog"` + `aria-modal="true"` +
  `aria-labelledby` (lines 153–155); Escape (94–104), backdrop-click (136–140)
  and Cancel (130–134) close paths; an in-flight guard blocks closing during
  the request (137, 177, 200); inline error block `role="alert"` with
  `data-error-code` (219–229); error→message resolver
  `resolveSnapshotLabelInputErrorMessage` (43–60). The End-session dialog
  reuses this shape **minus** the text field — a confirm/cancel pair.
- **Flow-store model:** `apps/moderator/src/layout/useSnapshotFlowStore.ts` —
  a tiny Zustand store (`open()` / `close()` / in-flight / error) shared
  between the sidebar button and the top-level modal.
- **REST call model:** `apps/moderator/src/routes/CreateSession.tsx:103–149`
  — `fetch('/api/sessions', { method:'POST', credentials:'include', headers })`,
  then parse the JSON error envelope for `error.code` and map to an i18n key.
  Start-session's fire-and-navigate POST:
  `apps/moderator/src/routes/InviteParticipants.tsx:404–408`. There is **no**
  shared API-client / react-query layer; the app uses plain `fetch` +
  `useState`. Backend is same-origin under `/api/*` (Vite dev-proxy
  `apps/moderator/vite.config.ts:20–32`), so call the **relative**
  `/api/sessions/${id}/end` with `credentials: 'include'`.
- **Error-code → i18n-key mapper pattern:**
  `packages/shell/src/error-mapper/mapCreateSessionError.ts:10–27` — the
  established `(code, status) => i18nKey` shape with a status-code fallback.
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — the
  `moderator.snapshotAction` / `moderator.snapshotLabelInput` blocks
  (en-US ~lines 632–668) are the structural model for the new
  `moderator.endSessionAction` + `moderator.endSessionConfirm` blocks.
  Consumed via `react-i18next` `useTranslation()`.
- **e2e model:** `tests/e2e/moderator-snapshot.spec.ts:1–313` — `loginAs`
  (`tests/e2e/fixtures/auth.ts`), participant seeding
  (`tests/e2e/fixtures/wsStoreSeed.ts`), the `no-scrollbars` fixture, and the
  reach-operate helper; per-locale projects in `tests/e2e/fixtures/locales.ts`.
- **End endpoint handler (server-side, for contract reference):**
  `apps/server/src/sessions/routes.ts:2549–2750`.
- **ADRs:** ADR 0024
  (`docs/adr/0024-frontend-i18n-react-i18next-with-icu.md`) — required locales
  en-US/pt-BR/es-419, catalog-per-locale mechanism; ADR 0040
  (`docs/adr/0040-automated-accessibility-checks-axe-playwright.md`) —
  `@axe-core/playwright`, zero violations on `['wcag2a','wcag2aa','wcag21a','wcag21aa']`,
  run inside Playwright specs.

## Constraints / requirements

1. **The button lives on the operate console** (`/sessions/:id/operate`),
   mounted as a sibling of the snapshot action in the right sidebar
   (`Operate.tsx:370`). It is visible whenever the operator is on operate; this
   task does not gate it on derived status (the 409 path covers the
   already-ended race — see D3).
2. **Confirm-before-end is mandatory** (the `.tji` note: *"confirm-before-end
   (ending is a visible state change)"*). A single click must not end the
   session; a confirm dialog with an explicit destructive-action confirm and a
   cancel must intervene.
3. **The action is a REST `POST`, not a WS send.** `POST /api/sessions/${id}/end`,
   `credentials: 'include'`, no body — mirroring `CreateSession.tsx`, **not**
   the WS `client.send(...)` the snapshot action uses (D1).
4. **Surface the 409 `session-already-ended` case** as a localized inline error
   inside the dialog (`role="alert"`, with `data-error-code` for testing),
   mirroring `SnapshotLabelInputModal`'s error block. Other non-2xx
   responses (403/404/network) fall back to a generic localized message.
5. **In-flight guard:** while the `POST` is outstanding the confirm button
   shows an "Ending…" state and the dialog cannot be dismissed or
   double-submitted (mirror the snapshot modal's in-flight handling).
6. **Localized in all three locales** (ADR 0024): every string —
   button label, button aria-label, dialog title, dialog body, confirm label,
   in-flight label, cancel label, and the error messages — is added to
   `en-US.json`, `pt-BR.json`, and `es-419.json` under
   `moderator.endSessionAction` / `moderator.endSessionConfirm`. These are
   plain UI chrome, **not** methodology vocabulary, so this task does **not**
   inherit the `frontend_i18n.i18n_methodology_glossary` glossary-review
   dependency (ADR 0024 lines 39, 52 scope that gate to the statement-kind /
   edge-role / diagnostic vocabulary only).
7. **Accessible (ADR 0040):** the dialog uses `role="dialog"` +
   `aria-modal="true"` + `aria-labelledby`, is keyboard-operable (Escape
   cancels, focus is trapped/managed like the snapshot modal), and the surface
   passes an axe scan for the WCAG A/AA tags with zero violations.
8. **Success behavior is "close the dialog," with no forced navigation.** The
   moderator app has no session-list/home route (`App.tsx`: unmatched →
   `/sessions/new`), and — unlike the restart note, which explicitly *"returns
   the operator to the live operate view"* — the end note specifies no
   navigation. On `200` the dialog closes; how the operate surface reflects the
   now-ended session afterward is existing behavior driven by the projection /
   event stream and is **not** modified by this task (D5).

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component behavior is pinned with Vitest + Testing-Library
role queries per the established moderator-UI convention; the user-visible
flow and the axe gate are pinned with Playwright per **ADR 0008** / **ADR 0040**.

1. **Component tests (Vitest + RTL)** for the button and dialog (alongside the
   snapshot-action component tests):
   - the End-session button renders in the operate sidebar with its localized
     label + aria-label and is keyboard-focusable;
   - clicking it opens the confirm dialog (`role="dialog"`, labelled title);
     Cancel and Escape close it without issuing any request;
   - confirming issues `POST /api/sessions/:id/end` (fetch mocked) with
     `credentials: 'include'` and no body; on a mocked `200` the dialog closes;
   - on a mocked `409 session-already-ended` the dialog stays open and shows the
     localized already-ended message in a `role="alert"` carrying
     `data-error-code="session-already-ended"`; on a 403/404/network failure it
     shows the generic localized fallback;
   - the in-flight state disables the confirm button and blocks dismissal until
     the request settles.
2. **Localization completeness:** the new `moderator.endSessionAction` /
   `moderator.endSessionConfirm` keys exist in **all three** catalogs
   (`en-US`, `pt-BR`, `es-419`) with no missing keys — assert via the existing
   catalog-parity test if one exists, otherwise a focused key-presence test.
3. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/moderator-end-session.spec.ts`, modeled on
   `moderator-snapshot.spec.ts`): logging in and reaching the operate route,
   the End-session button is present and shows its localized label; clicking it
   opens the confirm dialog; Escape/Cancel closes it; and an **axe scan**
   (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040) runs
   over the operate view with the dialog open. Run under the per-locale
   projects (`tests/e2e/fixtures/locales.ts`) so the localized button label and
   dialog title are exercised in en-US/pt-BR/es-419. This spec is **not**
   deferred: the button is rendered and reachable on the operate route, and the
   axe gate requires a Playwright surface — so per the UI-stream e2e policy a
   thin inline spec is the right call, not full deferral.
4. **The full cross-surface lifecycle flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_mod_lifecycle_actions`): ending a live session flips the
   discovery row to ended, removes the audience join-live affordance, and
   reveals see-replay. That spec asserts the *consequences* of ending across
   the discovery / audience surfaces, which this button task cannot observe in
   isolation. **No new deferral debt to register** — `sl_e2e` already exists
   and already scopes this scenario; this refinement only narrows what stays
   local (button presence + confirm + axe) versus what `sl_e2e` owns
   (cross-surface state flip).
5. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the End action is a REST `POST`, not a WS send, even though the button
  is "modeled on the snapshot action."** The snapshot action sends over the
  live WS client (`client.send('label-snapshot', …)`), but session-end is a
  REST endpoint (`POST /api/sessions/:id/end`) — the same shape `CreateSession`
  and `start` already call. "Modeled on the snapshot action" governs the
  **UI** (sidebar button + accessible confirm modal + in-flight/error
  handling), not the transport. **Alternative rejected:** routing end through a
  new WS message would duplicate the shipped, tested REST endpoint and split
  the lifecycle write across two transports for no benefit.
- **D2 — a focused `EndSessionConfirmModal` + small flow store, not a new
  generic confirm component.** The dialog reuses `SnapshotLabelInputModal`'s
  accessibility scaffold (dialog role, aria, Escape/backdrop close, in-flight
  guard, inline `role="alert"` error) minus the text field, paired with a tiny
  Zustand flow store like `useSnapshotFlowStore`. **Alternative rejected:**
  extracting a fully generic `ConfirmActionModal` now — there is exactly one
  call site today. The second (restart) lands in the very next task
  (`sl_mod_restart_action`, which depends on this one); per the project's
  "generalize on the second use" bias, that task may lift this dialog into a
  shared component when it adds the near-identical restart confirm. This is a
  natural follow-on for restart to decide, **not** deferred WBS work this task
  must register.
- **D3 — the button is always shown on operate; the 409 covers the
  already-ended race rather than a derived-status gate.** Operate is the live
  console, so a host on it is normally operating a live session; rather than
  add client-side status gating (and a stale-status race), the button always
  offers End and the endpoint's `409 session-already-ended` is surfaced if the
  session was ended elsewhere first. This matches the endpoint's deliberate
  non-idempotency (end refinement lines 82, 161–163: the 409 *"forces the
  client to recognise the prior state and react … rather than silently
  desync"*). **Alternative rejected:** hiding/disabling the button by derived
  status — the operate view's status can lag the server, the 409 is the
  authoritative signal, and surfacing it (requirement #4) is exactly the
  `.tji` note's instruction.
- **D4 — error resolution is a local resolver in the modal, mirroring
  `resolveSnapshotLabelInputErrorMessage`, not a new shell-package mapper.**
  The shell `mapCreateSessionError` is create-session-specific; the snapshot
  modal keeps its resolver local. Following the closest sibling (the snapshot
  action this task is modeled on), the End modal owns a local
  `(WireError) => i18nKey` resolver: `session-already-ended` → the already-ended
  message, anything else → the generic fallback. **Alternative rejected:** a new
  `packages/shell` mapper — premature for one modal with two outcomes.
- **D5 — on success, close the dialog; no forced navigation, no new
  ended-state operate treatment.** The end note (unlike restart's) specifies no
  destination, and the moderator app has no list/home route to land on
  (`App.tsx` unmatched → `/sessions/new`). Closing the dialog is the minimal,
  faithful success behavior; any ended-state rendering on operate flows from
  the existing projection/event stream and is out of scope for this 0.5d
  button. **Alternative rejected:** navigating somewhere on success (e.g. back
  to discovery, which lives in a different app/basename) — that would invent a
  cross-app redirect the note never asked for and the restart note pointedly
  *does* ask for, signalling end is meant to stay put.
- **D6 — no new ADR.** This task composes existing seams only: the
  action-button + confirm-modal UI pattern (snapshot), the
  REST-`fetch`-with-`error.code` pattern (`CreateSession`), the i18n catalog
  recipe (ADR 0024), and the axe-in-Playwright gate (ADR 0040). No new
  dependency, transport, or architectural seam is introduced. The amendment
  pass that folds the end/restart controls into `docs/moderator-ui.md` /
  `DESIGN.md` is owned by `sl_docs` (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- `apps/moderator/src/layout/useEndSessionFlowStore.ts` — Zustand flow store (`open`/`close` + `isInFlight` + `lastError`) shared between the sidebar trigger and the confirm modal.
- `apps/moderator/src/layout/EndSessionActionButton.tsx` — sidebar trigger with localized label + aria-label; wired into `Operate.tsx` as a sibling of `SnapshotActionButton`.
- `apps/moderator/src/layout/EndSessionConfirmModal.tsx` — accessible confirm dialog (`role="dialog"`, `aria-modal`, `aria-labelledby`); issues `POST /api/sessions/:id/end` with `credentials: 'include'`; surfaces `409 session-already-ended` as a localized `role="alert"` with `data-error-code`; generic fallback for other errors; in-flight guard prevents double-submit and dismissal.
- `apps/moderator/src/layout/EndSessionConfirmMount.tsx` — store-subscribed overlay bridge that mounts the modal into the operate surface.
- `apps/moderator/src/routes/Operate.tsx` — button + mount wired in as siblings of the snapshot action.
- `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — `moderator.endSessionAction` + `moderator.endSessionConfirm` i18n keys added to all three catalogs.
- `playwright.config.ts` — per-locale project entries added for the new `moderator-end-session` spec.
- `tests/e2e/moderator-end-session.spec.ts` — Playwright e2e spec: button reachable on operate, dialog opens/closes, axe WCAG A/AA scan over dialog-open surface, all three locale projects.
- Incidental axe fixes in `CaptureTargetChip.tsx`, `ModeBanner.tsx`, `PendingProposalsPane.tsx` (slate-400/500 → 500/600 contrast bumps) so the dialog-open axe scan passes WCAG AA.
- Component tests: `EndSessionActionButton.test.tsx` + `EndSessionConfirmModal.test.tsx` covering button render, dialog open/close, 409 error display, in-flight guard, generic error fallback.
- Tech-debt registered: `sl_e2e_browser_install` — `make test:e2e:compose` assumes Playwright browsers pre-installed on host; fixer sub-agent had to manually run `pnpm exec playwright install chromium`; add browser-install/check step to the local e2e target.
