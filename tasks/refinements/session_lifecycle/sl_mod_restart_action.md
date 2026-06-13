# sl_mod_restart_action — Moderator "Restart session" button

## TaskJuggler entry

`session_lifecycle.sl_mod_lifecycle_actions.sl_mod_restart_action` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines
54–59). Back-link note on the task:

> Companion to the end action: shown only for an ended session, calls
> `POST /api/sessions/:id/restart` and returns the operator to the live operate
> view. Confirm-before-restart; surfaces the 409 not-ended case. Same
> localization + axe requirements as the end action.

This is the UI half of the restart lifecycle and the second member of the
`sl_mod_lifecycle_actions` pair. It feeds the lifecycle Playwright suite
(`sl_e2e`, which `depends !sl_mod_lifecycle_actions`).

## Effort estimate

**0.5d** (from the `.tji`). A focused UI task that is a near-clone of the
already-shipped End-session button: one sidebar button (now status-gated), one
confirm-before-restart modal, a single REST `POST`, the localized strings, a
small "is this session ended?" selector, and component/e2e coverage. Every seam
it needs already exists and is mirrored — most of it from the sibling that
landed in the same work-stream one commit earlier (`sl_mod_end_action`,
94e8614f).

## Inherited dependencies

**Settled:**

- **`session_lifecycle.sl_restart_endpoint`** (`depends !!sl_restart_endpoint`)
  — shipped 2026-06-13 (commit 31b38ef3). Refinement:
  [`sl_restart_endpoint.md`](./sl_restart_endpoint.md). It is the backend half
  this button drives. The HTTP contract this button consumes (refinement lines
  56–64, 174–176):
  - **Request:** `POST /api/sessions/:id/restart`, no body, auth required
    (cookie session), `:id` is the session UUID.
  - **Success (200):** a bare (un-wrapped) `SessionResponse` with `endedAt` now
    `null` again (the row is back to the `live` derived status; `started_at` is
    untouched).
  - **Errors:** `400 validation-failed` (bad UUID), `401 auth-required`
    (middleware), `403 not-a-moderator` (visible non-host), `404 not-found`
    (unknown or invisible session), **`409 session-not-ended`** (the session is
    not currently ended — deliberately not idempotent; restart refinement
    lines 157–158, D3).

- **`session_lifecycle.sl_mod_lifecycle_actions.sl_mod_end_action`**
  (`depends !sl_mod_end_action`) — shipped 2026-06-13 (commit 94e8614f).
  Refinement: [`sl_mod_end_action.md`](./sl_mod_end_action.md). It established
  the **entire UI pattern this task mirrors**: the sidebar action button, the
  accessible confirm modal (minus a text field), the tiny Zustand flow store,
  the store-subscribed mount bridge, the local error→i18n resolver, the
  REST-`fetch`-with-`error.code` parsing, and the i18n + axe coverage. The
  shipped artifacts (end refinement Status block, lines 303–313) are the direct
  templates:
  - `apps/moderator/src/layout/EndSessionActionButton.tsx`
  - `apps/moderator/src/layout/EndSessionConfirmModal.tsx`
  - `apps/moderator/src/layout/EndSessionConfirmMount.tsx`
  - `apps/moderator/src/layout/useEndSessionFlowStore.ts`

**Pending:** none — both predecessors are complete and on `main`.

## What this task is

Add a **"Restart session"** action to the live moderator operate console. Unlike
the always-visible End-session button, this button is **shown only when the
session is currently ended** (the `.tji` note: *"shown only for an ended
session"*). Clicking it opens a **confirm-before-restart** dialog (reopening a
closed debate is a visible state change). Confirming issues
`POST /api/sessions/:id/restart`; on success the dialog closes and the operate
view returns to its live appearance via the existing WS/projection event stream
(the `session-restarted` event flows in and clears the ended treatment — see
Decision D5). The `409 session-not-ended` case (the session was restarted out
from under the operator on another tab, so it is no longer ended) is surfaced as
a localized inline error in the dialog rather than swallowed. All user-facing
strings are localized in en-US / pt-BR / es-419 (ADR 0024), and the surface
passes an axe scan (ADR 0040).

The button, dialog, flow store, and mount are **modeled on the just-shipped
End-session components** (`sl_mod_end_action`), copied and adapted — same
accessible modal shape, same in-flight/error handling, same REST `fetch`. The
two adaptations are: (1) the visibility **gate** on ended-status, and (2) the
endpoint/error-code/i18n-namespace swap (restart, `session-not-ended`,
`moderator.restartSession*`).

## Why it needs to be done

The restart endpoint shipped one commit earlier (31b38ef3) with no operator
control — the only way to reopen a mis-ended session today is to hit the API
directly. The operator registered restart on 2026-06-13 as the inverse of end.
This task is the operator-facing half. Downstream:

- `sl_e2e` (`session_lifecycle.sl_e2e`, `depends !sl_mod_lifecycle_actions`)
  drives the full cross-surface flow — a moderator restarts an ended session,
  the discovery row returns to live, and both join-live and see-replay
  affordances are present. That spec asserts the *consequences* of restarting
  across the discovery / audience surfaces, which this button task cannot
  observe in isolation.

## Inputs / context

Real file paths with line numbers (verified against the shipped end-session
work):

- **Action-button model (direct template):**
  `apps/moderator/src/layout/EndSessionActionButton.tsx:1–45` — a sidebar
  `<button>` with `data-testid`, localized `label` + `ariaLabel` via
  `useTranslation()`, whose `onClick` calls
  `useEndSessionFlowStore.getState().open()`. The Restart button mirrors this
  shape, **plus** a visibility gate (D3): it renders `null` unless the session
  is currently ended.
- **Confirm-modal model (direct template):**
  `apps/moderator/src/layout/EndSessionConfirmModal.tsx:1–223` — the accessible
  confirm dialog. Key lines to mirror:
  - the local error→message resolver `resolveEndSessionErrorMessage` (lines
    45–53) and the `{ error: { code } }` parser `readErrorCode` (lines 60–77);
  - mount-focuses the Cancel button (lines 106–108); Escape listener with
    in-flight guard (lines 113–123);
  - **the POST** (lines 145–149): `fetch('/api/sessions/:id/end', { method:
    'POST', credentials: 'include', headers: { Accept: 'application/json' } })`,
    no body — on `response.ok` closes the dialog (150–155), on non-2xx parses
    the error code and sets `lastError` (157–159);
  - the inline error block (lines 209–219): `role="alert"` carrying
    `data-error-code={error.code}`, rendering the resolved localized message;
  - a `fetchImpl` prop test seam (props interface lines 79–88).
  The Restart dialog reuses this shape verbatim, swapping the URL
  (`/restart`), the error code it special-cases (`session-not-ended`), and the
  i18n keys.
- **Mount-bridge model:**
  `apps/moderator/src/layout/EndSessionConfirmMount.tsx:1–25` — reads
  `isConfirmOpen` from the flow store and conditionally renders the modal
  (lines 22–24), threading `sessionId` from the route.
- **Flow-store model:**
  `apps/moderator/src/layout/useEndSessionFlowStore.ts:1–62` — a tiny Zustand
  store: `open()` / `close()` / `setInFlight()` / `setError()` (lines 47–53), a
  `CLEAN` reset constant (41–45), a `WireError` `{ code: string }` shape (27–29),
  and a `resetEndSessionFlowStore()` test seam (59–61).
- **Mount points (where the End siblings are wired, add the Restart siblings
  here):** `apps/moderator/src/routes/Operate.tsx`:
  - imports at lines 101–102 (`EndSessionActionButton`,
    `EndSessionConfirmMount`);
  - the button mounts in the `rightSidebar` slot at line 373 (sibling of
    `SnapshotActionButton` at 372); the Restart button mounts as the next
    sibling;
  - the mount overlay `<EndSessionConfirmMount sessionId={sessionId} />` at line
    396 (sibling of `<SnapshotLabelInputMount />` at 388); the Restart mount
    follows it.
- **Session ended-status source (for the gate, D3):** the operate console has
  **no pre-built `endedAt`/`status` field** — it reads the live event log from
  the WS store. `apps/moderator/src/routes/Operate.tsx:112` imports
  `useWsStore` from `../ws/wsStore`; the session's dedup'd event log is
  `useWsStore((s) => s.sessionState[sessionId].events)`
  (`events: Event[]`, store-contract `apps/moderator/src/ws/store-contract.ts`
  ~line 54). The `session-ended` and `session-restarted` event kinds
  (registered by `sl_restart_endpoint`,
  `packages/shared-types/src/events.ts`) appear in this log; the derived
  "currently ended" state is computed from them (see D3 / D4).
- **REST-call precedent (same-origin `/api/*`):**
  `apps/moderator/src/routes/CreateSession.tsx:103–149` and the Vite dev-proxy
  (`apps/moderator/vite.config.ts:20–32`) — call the **relative**
  `/api/sessions/${id}/restart` with `credentials: 'include'`. There is **no**
  shared API-client / react-query layer; the app uses plain `fetch`.
- **i18n catalogs (ADR 0024):**
  `packages/i18n-catalogs/src/catalogs/en-US.json` — the
  `moderator.endSessionAction` (lines 637–640: `{ label, ariaLabel }`) and
  `moderator.endSessionConfirm` (lines 641–651:
  `{ title, body, confirmLabel, inFlightLabel, cancelLabel, errors: {
  alreadyEnded, generic } }`) blocks are the exact structural model for the new
  `moderator.restartSessionAction` + `moderator.restartSessionConfirm` blocks.
  Mirror in `pt-BR.json` and `es-419.json` too.
- **Component-test models:**
  `apps/moderator/src/layout/EndSessionActionButton.test.tsx:1–140` (render +
  localized label/aria + keyboard focus + click-opens-flow + i18n parity) and
  `apps/moderator/src/layout/EndSessionConfirmModal.test.tsx:1–284` (accessible
  shell, close paths, POST shape, 409 alert, generic fallback, in-flight guard,
  resolver + i18n parity).
- **e2e model:** `tests/e2e/moderator-end-session.spec.ts:1–165` — `loginAs`
  alice, create session, seed participants via the WS test seam
  (`tests/e2e/fixtures/wsStoreSeed.ts`), reach the operate route, per-locale
  projects, dialog open/close, axe scan. Registered in
  `playwright.config.ts:360–379` (three `chromium-end-session-<locale>` projects
  via `SUPPORTED_LOCALES.map(...)`, `testMatch` line 370).
- **Restart endpoint handler (server-side, for contract reference):**
  `apps/server/src/sessions/routes.ts` — `POST /api/sessions/:id/restart`
  (shipped by `sl_restart_endpoint`, 31b38ef3).
- **ADRs:** ADR 0024
  (`docs/adr/0024-frontend-i18n-react-i18next-with-icu.md`) — required locales
  en-US/pt-BR/es-419, catalog-per-locale mechanism; ADR 0040
  (`docs/adr/0040-automated-accessibility-checks-axe-playwright.md`) —
  `@axe-core/playwright`, zero violations on
  `['wcag2a','wcag2aa','wcag21a','wcag21aa']`, run inside Playwright specs.

## Constraints / requirements

1. **The button lives on the operate console** (`/sessions/:id/operate`),
   mounted as a sibling of the End-session button in the right sidebar
   (`Operate.tsx:373`).
2. **The button is shown only when the session is currently ended** (the `.tji`
   note: *"shown only for an ended session"*). This is the one structural
   departure from the End button (which is always shown). Visibility is gated on
   a derived "currently ended" state computed from the WS session event log (D3,
   D4). While the session is live or in lobby, the Restart button does not
   render.
3. **Confirm-before-restart is mandatory.** A single click must not restart the
   session; a confirm dialog with an explicit confirm and a cancel must
   intervene — mirroring the End confirm modal.
4. **The action is a REST `POST`, not a WS send.** `POST
   /api/sessions/${id}/restart`, `credentials: 'include'`, no body — mirroring
   the End modal's `fetch` (`EndSessionConfirmModal.tsx:145–149`).
5. **Surface the 409 `session-not-ended` case** as a localized inline error
   inside the dialog (`role="alert"`, with `data-error-code="session-not-ended"`
   for testing), mirroring the End modal's error block (lines 209–219). Other
   non-2xx responses (403/404/network) fall back to a generic localized message.
   This is the authoritative race fallback that backstops the best-effort
   visibility gate (D3): the gate hides Restart on a live session, the 409
   catches the case where the local event log lags a restart that already
   happened elsewhere.
6. **In-flight guard:** while the `POST` is outstanding the confirm button shows
   a "Restarting…" state and the dialog cannot be dismissed or double-submitted
   (mirror the End modal's in-flight handling).
7. **Localized in all three locales** (ADR 0024): every string — button label,
   button aria-label, dialog title, dialog body, confirm label, in-flight label,
   cancel label, and the error messages — is added to `en-US.json`, `pt-BR.json`,
   and `es-419.json` under `moderator.restartSessionAction` /
   `moderator.restartSessionConfirm`. These are plain UI chrome, **not**
   methodology vocabulary, so this task does **not** inherit the
   `frontend_i18n.i18n_methodology_glossary` glossary-review dependency (ADR 0024
   scopes that gate to the statement-kind / edge-role / diagnostic vocabulary
   only — same reasoning as the End task's requirement #6).
8. **Accessible (ADR 0040):** the dialog uses `role="dialog"` +
   `aria-modal="true"` + `aria-labelledby`, is keyboard-operable (Escape
   cancels, focus is managed like the End modal), and the surface passes an axe
   scan for the WCAG A/AA tags with zero violations.
9. **Success behavior is "close the dialog," returning to the live operate
   view** (the `.tji` note: *"returns the operator to the live operate view"*).
   On `200` the dialog closes; the operate view returns to its live appearance
   through the existing WS/projection stream (the `session-restarted` event
   arrives and clears any ended treatment), with **no forced navigation** — the
   operator is already on operate, so the live operate view is what remains (D5).

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway
verifications). Component behavior is pinned with Vitest + Testing-Library role
queries per the established moderator-UI convention; the user-visible flow and
the axe gate are pinned with Playwright per **ADR 0008** / **ADR 0040**.

1. **Component tests (Vitest + RTL)** for the button, the gate, and the dialog
   (alongside the End-session component tests):
   - **Gate:** the Restart button renders **only** when the WS event log marks
     the session currently ended — present for an `[…, session-ended]` log,
     absent for a live/lobby log and for an `[…, session-ended,
     session-restarted]` log; the underlying `isSessionEnded(events)` helper
     (D4) is unit-tested directly across the end → restart → end sequences;
   - the Restart button (when shown) renders with its localized label +
     aria-label and is keyboard-focusable;
   - clicking it opens the confirm dialog (`role="dialog"`, labelled title);
     Cancel and Escape close it without issuing any request;
   - confirming issues `POST /api/sessions/:id/restart` (fetch mocked) with
     `credentials: 'include'` and no body; on a mocked `200` the dialog closes;
   - on a mocked `409 session-not-ended` the dialog stays open and shows the
     localized not-ended message in a `role="alert"` carrying
     `data-error-code="session-not-ended"`; on a 403/404/network failure it
     shows the generic localized fallback;
   - the in-flight state disables the confirm button (showing "Restarting…") and
     blocks dismissal/double-submit until the request settles.
2. **Localization completeness:** the new `moderator.restartSessionAction` /
   `moderator.restartSessionConfirm` keys exist in **all three** catalogs
   (`en-US`, `pt-BR`, `es-419`) with no missing keys — assert via the existing
   catalog-parity test if one exists, otherwise a focused key-presence test
   (mirroring the End task's component-test i18n-parity assertions).
3. **Playwright e2e — thin reachable-surface spec, in scope here**
   (`tests/e2e/moderator-restart-session.spec.ts`, modeled on
   `moderator-end-session.spec.ts`): log in as alice, create a session, seed
   participants and reach the operate route; assert the Restart button is
   **absent while the session is live** (the gate); then **end the session** so
   it becomes reachable — via an authenticated `POST /api/sessions/:id/end`
   issued through Playwright's request context (the storage-state cookie
   authorizes it), which broadcasts `session-ended` over the operate WS and
   flips the gate (recommended over driving the shipped End button + confirm,
   to keep this spec decoupled from the End UI); wait for the Restart button to
   appear with its localized label; clicking it opens the confirm dialog (with
   its localized title); Escape/Cancel closes it; and an **axe scan**
   (`@axe-core/playwright`, WCAG A/AA tags, zero violations — ADR 0040) runs over
   the operate view with the Restart dialog open. Run under per-locale projects
   (three `chromium-restart-session-<locale>` entries in `playwright.config.ts`,
   mirroring the end-session block at lines 360–379) so the localized button
   label and dialog title are exercised in en-US/pt-BR/es-419. The spec does
   **not** confirm the restart — the cross-surface state flip is owned by
   `sl_e2e` (criterion 4). This spec is **not** deferred: the operate route
   renders the button (gated) and a moderator retains visibility of an ended
   session they host, so the surface is reachable, and the axe gate requires a
   Playwright surface with the dialog open — per the UI-stream e2e policy a thin
   inline spec is the right call, not full deferral.
4. **The full cross-surface lifecycle flow is owned by `sl_e2e`**
   (`session_lifecycle.sl_e2e`, already in the WBS,
   `depends !sl_mod_lifecycle_actions`): restarting an ended session returns the
   discovery row to live and reveals both join-live and see-replay affordances.
   That flow asserts the *consequences* of restarting across the discovery /
   audience surfaces, which this button task cannot observe in isolation. **No
   new deferral debt to register** — `sl_e2e` already exists and its `.tji` note
   already enumerates *"a moderator restarts an ended session (row returns to
   live, both join-live and see-replay present)"* (`tasks/77-session-lifecycle.tji:100`).
   This refinement only narrows what stays local (gate + button presence +
   confirm + axe) versus what `sl_e2e` owns (cross-surface state flip).
5. **Build + full test suite green** before commit (global build/test gate).

## Decisions

- **D1 — the Restart action is a REST `POST`, not a WS send.** Mirrors the End
  button's D1: `POST /api/sessions/:id/restart` is the shipped, tested transport
  for this write; "modeled on the End/snapshot action" governs the **UI**
  (sidebar button + accessible confirm modal + in-flight/error handling), not the
  transport. **Alternative rejected:** routing restart through a new WS message
  would duplicate the shipped REST endpoint and split the lifecycle write across
  two transports for no benefit.

- **D2 — copy the End-session components and adapt; do *not* extract a shared
  `ConfirmActionModal` at the second use.** The End refinement (D2) flagged that
  restart "may lift this dialog into a shared component." On inspection the lift
  is not worth it *yet*: (a) this is a 0.5d button task whose estimate assumes a
  near-clone, and extracting a generic modal would mean refactoring the
  shipped-and-tested `EndSession*` components onto a new shared base and
  re-validating them — risk and scope the estimate does not carry; (b) the two
  confirms diverge in their error-code semantics (`session-already-ended` vs
  `session-not-ended`) and now also in visibility (End is always shown, Restart
  is gated), so a shared component would immediately sprout
  per-call-site configuration; (c) the project's copy-the-closest-sibling
  pattern is exactly how End itself was built from the snapshot action, and it
  has held up. **Alternative considered (extract now):** rejected per the above —
  but the genuine consolidation trigger is a **third** lifecycle confirm, at
  which point a single `ConfirmActionModal` should absorb snapshot-confirm /
  end / restart together. That consolidation is optional cleanup, not required
  functionality, so it is **not** registered as a WBS leaf (it would be a
  judgment-call refactor, not implementable feature work); it is surfaced for the
  parking lot instead.

- **D3 — Restart is visibility-gated on a derived "currently ended" state, with
  the 409 `session-not-ended` as the authoritative race fallback.** The `.tji`
  note is explicit (*"shown only for an ended session"*), so unlike End (always
  shown — End's D3) Restart **is** status-gated. But a client-derived gate can
  lag the server (End's D3 reasoning), so the gate is best-effort for the common
  case (don't offer Restart on a live session) and the endpoint's deliberate
  non-idempotent `409 session-not-ended` (restart refinement D3) is surfaced
  (requirement #5) when the local event log lags a restart that already happened
  on another tab. This honors **both** clauses of the note — the gate ("shown
  only for an ended session") and the error handling ("surfaces the 409 not-ended
  case"). **Alternative rejected:** always-show-plus-409 like End — the note
  pointedly asks for the gate, and showing a Restart button on a live session is
  a confusing affordance End does not have an analogue of (you cannot end a
  not-yet-started session from a meaningfully different surface, but offering
  "restart" on a clearly-live session is nonsensical to the operator).

- **D4 — the gate derives ended-status from the WS event log via a small local
  `isSessionEnded(events)` helper, not a new wsStore field.** The operate console
  has no pre-built `endedAt`/`status` field (it reads the live event log,
  `Operate.tsx:112` → `useWsStore(... .events)`). A session is **currently
  ended** iff, among events of kind `session-ended` / `session-restarted`, the
  highest-sequence one is `session-ended` (equivalently: an unmatched
  `session-ended` with no later `session-restarted`). The helper is co-located
  with the Restart button/store and unit-tested directly (requirement: end →
  restart → end sequences). **Alternative rejected:** adding a derived
  `endedAt` / `status` selector to the wsStore contract — premature for one
  consumer; the local helper keeps the change inside this task's component
  surface and avoids widening the shared store API for a single 0.5d button. If a
  second consumer of derived ended-status appears (e.g. an operate ended-state
  banner), promoting the helper into the store is the natural follow-on.

- **D5 — on success, close the dialog; the live operate view returns via the
  existing event stream, no forced navigation.** The note says restart "returns
  the operator to the live operate view" — but the operator is *already* on
  operate, so there is nothing to navigate to. The `session-restarted` event the
  endpoint emits flows over the same WS stream that drives the gate (D4) and the
  rest of the operate surface, clearing any ended treatment and returning the
  view to its live appearance. Closing the dialog is therefore the complete,
  faithful success behavior — symmetric with End's D5 ("close the dialog; no
  forced navigation"). **Alternative rejected:** a hard reload or
  navigation-to-operate on success — unnecessary (the operator is already there)
  and jarring; the event-stream-driven update is the established pattern for
  reflecting lifecycle changes on the live surfaces.

- **D6 — error resolution is a local resolver in the modal, mirroring
  `resolveEndSessionErrorMessage`.** The Restart modal owns a local
  `(WireError) => i18nKey` resolver: `session-not-ended` → the not-ended message,
  anything else → the generic fallback. **Alternative rejected:** a new
  `packages/shell` mapper — premature for one modal with two outcomes; the End
  modal kept its resolver local and this follows the closest sibling.

- **D7 — no new ADR.** This task composes existing seams only: the
  action-button + confirm-modal UI pattern (End/snapshot), the
  REST-`fetch`-with-`error.code` pattern (`CreateSession`/End), the WS event-log
  read (`useWsStore`), the i18n catalog recipe (ADR 0024), and the
  axe-in-Playwright gate (ADR 0040). The one new behavior — the ended-status
  visibility gate — is a small local helper over an existing data source, not a
  new architectural seam. No new dependency or transport is introduced. The
  amendment pass that folds the end/restart controls into
  `docs/moderator-ui.md` / `DESIGN.md` is owned by `sl_docs`
  (`session_lifecycle.sl_docs`).

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- `apps/moderator/src/layout/isSessionEnded.ts` + `.test.ts` — gate helper; derives "currently ended" from the WS event log (highest-sequence `session-ended`/`session-restarted` is `session-ended`); unit-tested across end → restart → end sequences.
- `apps/moderator/src/layout/useRestartSessionFlowStore.ts` — Zustand flow store (open/close/setInFlight/setError, `resetRestartSessionFlowStore` test seam).
- `apps/moderator/src/layout/RestartSessionActionButton.tsx` + `.test.tsx` — sidebar button gated on `isSessionEnded`; renders `null` while live/lobby; localized label + aria-label; click opens store; component tests cover visibility gate, label/aria, keyboard focus, click behavior, i18n parity.
- `apps/moderator/src/layout/RestartSessionConfirmModal.tsx` + `.test.tsx` — accessible confirm dialog (`role="dialog"`, `aria-modal`, `aria-labelledby`); issues `POST /api/sessions/:id/restart` with `credentials: 'include'`; 409 `session-not-ended` surfaces as `role="alert"` with `data-error-code`; generic fallback for other non-2xx; in-flight guard blocks double-submit and dismissal; `fetchImpl` test seam.
- `apps/moderator/src/layout/RestartSessionConfirmMount.tsx` — store-subscribed mount bridge; threads `sessionId` from the route.
- `apps/moderator/src/routes/Operate.tsx` — imports + visibility-gated `<RestartSessionActionButton>` in the right sidebar + `<RestartSessionConfirmMount>` overlay.
- `packages/i18n-catalogs/src/catalogs/{en-US,pt-BR,es-419}.json` — `moderator.restartSessionAction` (`label`, `ariaLabel`) and `moderator.restartSessionConfirm` (`title`, `body`, `confirmLabel`, `inFlightLabel`, `cancelLabel`, `errors.notEnded`, `errors.generic`) blocks added in all three locales.
- `playwright.config.ts` — three `chromium-restart-session-<locale>` projects (en-US/pt-BR/es-419) added; `testMatch` points to `moderator-restart-session.spec.ts`.
- `tests/e2e/moderator-restart-session.spec.ts` — per-locale thin reachable-surface spec: gate-off-while-live → end-via-API → button appears → open/Escape/Cancel + axe scan (WCAG A/AA, zero violations per ADR 0040).
- All 55 new Vitest unit tests pass; e2e spec passes under the per-locale Playwright projects.
