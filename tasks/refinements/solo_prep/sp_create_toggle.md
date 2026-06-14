# sp_create_toggle — "Just me — solo prep" toggle on the New Session form

## TaskJuggler entry

`solo_prep.sp_create_toggle` — defined in
[`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) (lines 60–65). Back-link
note on the task:

> Add a 'Just me — solo prep' toggle to the existing New Session form that
> sets the solo flag on creation; same endpoint, no new route. Localized
> en-US/pt-BR/es-419 (ADR 0024); axe per ADR 0040.

A leaf of the M13 Solo Prep milestone (`m_solo_prep`,
[`tasks/99-milestones.tji`](../../99-milestones.tji)). It `depends
!sp_session_solo_flag` — the backend `solo` field is already created,
persisted, replayed, and accepted on the create body. `sp_mod_solo_ui` and
`sp_e2e` depend (directly or transitively) on this leaf.

## Effort estimate

**0.5d** (from the `.tji`). This is a **frontend-only** change: a single
boolean control on one existing form, three localized strings, and test
coverage. No backend, schema, migration, or event work — the predecessor
(`sp_session_solo_flag`) already landed the entire server seam, including
the optional `solo` property on `createSessionBodySchema` and the
`body.solo ?? false` handler default. This task only has to make the
existing, already-accepted field reachable from the UI.

## Inherited dependencies

**Settled:**

- **`sp_session_solo_flag` (done — see its
  [refinement](sp_session_solo_flag.md), Status block).** The
  `POST /api/sessions` body schema already carries an **optional
  `solo: { type: 'boolean' }`** property; the handler reads
  `body.solo ?? false`, persists it on the row, writes it into the
  `session-created` event payload, and returns it on `SessionResponse`.
  Concretely (current line numbers in
  [`apps/server/src/sessions/routes.ts`](../../../apps/server/src/sessions/routes.ts)):
  create-body schema `routes.ts:968-994` (the `solo` property), handler
  default `routes.ts:1853` (`const solo = body.solo ?? false;`), INSERT
  `routes.ts:1867`. **The wire contract this task targets already exists** —
  this leaf does not change it.
- **[ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)**
  (via the chain through `sp_adr`) — "A flag, not a role, drives behavior."
  The toggle's only job is to set that flag at creation; everything else
  (auto-commit, operator position acts, console treatment) keys off the flag
  in its own leaf.
- **[ADR 0024](../../../docs/adr/0024-frontend-i18n-react-i18next-with-icu.md)**
  — every user-facing string is localized across en-US, pt-BR, es-419 via
  `react-i18next` with ICU; the per-form parity test enforces all three
  locales carry distinct copy.
- **[ADR 0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)**
  — automated axe scans run in Playwright against the rendered route.
- **[`docs/solo-prep.md`](../../../docs/solo-prep.md)** — settled design:
  "Entry point: a flag on session creation" — the **same** creation
  endpoint and form, "no dedicated route and no separate creation flow."
  The exact toggle *wording* is one of the doc's listed open questions; this
  refinement decides it (see Decisions).

**Pending:** none. `sp_session_solo_flag` is `complete 100`.

## What this task is

Add a **"Just me — solo prep" checkbox** to the existing moderator New
Session form
([`apps/moderator/src/routes/CreateSession.tsx`](../../../apps/moderator/src/routes/CreateSession.tsx))
so that ticking it sets `solo: true` on the `POST /api/sessions` request the
form already sends. Concretely:

1. add a `solo` boolean piece of component state alongside the existing
   `topic`/`privacy` state (`CreateSession.tsx:62-65`);
2. render a native checkbox control after the privacy fieldset
   (`CreateSession.tsx:205-238`), with the same label/a11y markup style the
   form already uses;
3. include `solo` in the request body assembled at
   `CreateSession.tsx:110` (currently `{ topic: trimmedTopic, privacy }`);
4. add the localized label/description strings in all three catalogs and
   register them in the create-session parity test.

No new route, no new endpoint, no backend change. Same submit handler, same
navigation to `/sessions/${id}/invite`.

## Why it needs to be done

The `solo` field is **created and accepted by the backend but unreachable
from any UI** — `sp_session_solo_flag` explicitly deferred the user-visible
path to this leaf ("the toggle is `sp_create_toggle`"). Until a control
sets it, no session can ever be created as solo, and the downstream solo
behaviors (`sp_agreement_satisfied`, `sp_operator_position_acts`,
`sp_mod_solo_ui`) have nothing to fire on in a real flow. This leaf is the
single point where a human chooses solo; `sp_mod_solo_ui` then renders the
consequences and `sp_e2e` exercises the whole chain end-to-end.

## Inputs / context

**The form to extend** (all in
[`apps/moderator/src/routes/CreateSession.tsx`](../../../apps/moderator/src/routes/CreateSession.tsx)):

- Component state declarations: `CreateSession.tsx:62-65` (`topic`,
  `privacy`, `submitting`, `errorKey`) — add `solo` here, defaulting to
  `false`.
- Request-body assembly: `CreateSession.tsx:110` —
  `body: JSON.stringify({ topic: trimmedTopic, privacy })`. Add `solo`.
- Privacy fieldset (the markup/a11y template to mirror):
  `CreateSession.tsx:205-238` — `<fieldset>`/`<legend>` + `<label>`-wrapped
  native `<input>`s with `data-testid`s and `t(...)` labels. The header
  comment (`CreateSession.tsx:23-27`) records the deliberate a11y mirror of
  `@a-conversa/shell`'s `<ScreenNameForm>`; the new control follows the same
  conventions (label association, testids).
- Header contract comment: `CreateSession.tsx:1-9` documents the request
  shape `{ topic, privacy? }` — update it to mention the optional `solo`.

**i18n catalogs** (ADR 0024):

- en-US: [`packages/i18n-catalogs/src/catalogs/en-US.json`](../../../packages/i18n-catalogs/src/catalogs/en-US.json)
  — the `moderator.createSession.*` block holds `title`, `topic.{label,placeholder}`,
  `privacy.{label,public,private}`, `helper`, `submit`, `errors.*`. Add a
  `solo.{label,description}` sub-block.
- pt-BR: [`packages/i18n-catalogs/src/catalogs/pt-BR.json`](../../../packages/i18n-catalogs/src/catalogs/pt-BR.json)
- es-419: [`packages/i18n-catalogs/src/catalogs/es-419.json`](../../../packages/i18n-catalogs/src/catalogs/es-419.json)
- Parity test:
  [`packages/i18n-catalogs/src/moderator-create-session.test.ts`](../../../packages/i18n-catalogs/src/moderator-create-session.test.ts)
  — `CREATE_SESSION_KEYS` list at lines 33–48 (every key is round-tripped
  per locale and asserted locale-distinct at lines 90–101); canonical en-US
  string pins in the `canonical en-US strings` describe block (lines
  103–126). The new keys must be added to `CREATE_SESSION_KEYS` and pinned
  in the canonical block.

**Test harness:**

- Component test:
  [`apps/moderator/src/routes/CreateSession.test.tsx`](../../../apps/moderator/src/routes/CreateSession.test.tsx)
  — renders the route under `MemoryRouter`, stubs `global.fetch`, and
  asserts the POST body. The privacy-radio payload test (lines 217–251) is
  the exact template: click control → fill topic → submit → parse
  `fetchMock.mock.calls[0][1].body` and `expect(...).toEqual({...})`. The
  default-payload test (lines 157–186) asserts `privacy: 'public'`.
- Playwright e2e:
  [`tests/e2e/create-session-flow.spec.ts`](../../../tests/e2e/create-session-flow.spec.ts)
  — logs in, goes to `/m/sessions/new`, fills `create-session-topic-input`,
  clicks the private radio, submits via `create-session-submit`, and asserts
  navigation to the invite route (lines ~42–86). It does **not** inspect the
  request payload. The axe pattern (AxeBuilder + WCAG_AA_TAGS) lives in
  sibling specs, e.g.
  [`tests/e2e/my-sessions-page.spec.ts`](../../../tests/e2e/my-sessions-page.spec.ts)
  (the axe test ~lines 172–185, `WCAG_AA_TAGS` ~line 40).

## Constraints / requirements

- **Frontend-only; do not touch the backend.** The `solo` field is already
  on `createSessionBodySchema` and defaulted in the handler. Editing
  `routes.ts`, the migration, the event schema, or any backend test is out
  of scope — `sp_session_solo_flag` owns that surface and pinned it.
- **Same endpoint, no new route.** The toggle lives on the existing
  `/sessions/new` form and POSTs to the existing `/api/sessions`. No router
  change, no new view.
- **Always send `solo` as a boolean** in the request body (mirroring how
  `privacy` is always sent), so the payload is deterministic and the
  component test can assert an exact object. The backend default
  (`body.solo ?? false`) remains the safety net for other callers.
- **Mirror the form's existing control style and a11y wiring.** Native
  `<input type="checkbox">` inside an associated `<label>`, with a
  `data-testid`, exactly as the privacy radios do. No new UI dependency, no
  shared toggle/switch component (none exists; introducing one for a single
  call site is unwarranted).
- **Localize across all three locales (ADR 0024).** Add
  `moderator.createSession.solo.label` and
  `moderator.createSession.solo.description` to en-US, pt-BR, es-419 with
  locale-distinct copy, register them in `CREATE_SESSION_KEYS`, and pin the
  canonical en-US text. The catalog parity test must stay green.
- **`solo` defaults to off.** A session is a live debate unless the user
  ticks the box — matching the backend default and the
  "live unless created solo" framing in `sp_session_solo_flag`.
- **No downstream solo behavior here.** This leaf only *sets* the flag. The
  visible-but-pre-satisfied vote/commit affordances and the operator
  position acts are `sp_mod_solo_ui`; the auto-commit engine behavior is
  already shipped (`sp_agreement_satisfied`). Do not render any solo-mode
  console treatment from this form.
- **Frontend build/test gate applies** (this task touches source + catalogs,
  so it is **not** a doc-only commit): run the moderator app's Vitest suite,
  the i18n-catalogs parity check, and the relevant lint before the closer
  commits.

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md) (no
throwaway verifications), every check below is a **durable, committed** test
— no transient one-off scripts.

- **Control rendered.** `CreateSession.tsx` renders a checkbox after the
  privacy fieldset with a stable `data-testid` (e.g.
  `create-session-solo-toggle`), an associated label reading
  `t('moderator.createSession.solo.label')`, and a description element
  reading `t('moderator.createSession.solo.description')`. The control is
  keyboard-operable and label-associated (a11y parity with the existing
  inputs).
- **Payload — solo on.** Component test (mirroring
  `CreateSession.test.tsx:217-251`): render → fill topic → tick the solo
  checkbox → submit → assert the parsed POST body equals
  `{ topic: '<topic>', privacy: 'public', solo: true }`.
- **Payload — default off.** Component test (mirroring the default-privacy
  test at `CreateSession.test.tsx:157-186`): render → fill topic → submit
  *without* ticking → assert the body's `solo` is `false`. Pins
  "live unless created solo."
- **i18n keys present and localized.**
  `moderator.createSession.solo.label` and
  `moderator.createSession.solo.description` exist in all three catalogs;
  both are added to `CREATE_SESSION_KEYS`
  (`moderator-create-session.test.ts:33-48`) so the per-locale round-trip
  and locale-distinct parity assertions (lines 90–101) cover them; the
  canonical en-US text is pinned in the `canonical en-US strings` describe
  block (lines 103–126). `pnpm --filter @a-conversa/i18n-catalogs run check`
  stays green.
- **Playwright e2e — toggle is reachable, so coverage is in scope (not
  deferred).** The toggle is rendered on an already-routed form
  (`/m/sessions/new`), so per the UI-stream e2e policy a thin spec is
  required rather than full deferral. Extend
  [`tests/e2e/create-session-flow.spec.ts`](../../../tests/e2e/create-session-flow.spec.ts)
  (or add a sibling test in it) to:
  1. assert the solo toggle is **present and operable** on `/m/sessions/new`
     (locate by testid, confirm it is an unchecked, enabled checkbox);
  2. tick it, fill a topic, submit, and assert the form still navigates to
     the invite route — i.e. a solo creation completes the same flow as a
     live one (proving the toggle doesn't break submission);
  3. run an **axe scan of `/m/sessions/new`** with the toggle present, using
     the established `AxeBuilder().withTags(WCAG_AA_TAGS)` pattern (ADR
     0040), asserting zero violations. This pays down the create-session
     page's currently-missing axe coverage at the same time.
  The component test (above) remains the pin for the request *payload*
  (e2e does not inspect the body). The **deep solo behavior** — that a
  solo-created session actually auto-commits, exposes operator position
  acts, and renders the pre-satisfied console — is **not** this leaf's e2e;
  it belongs to the existing `sp_e2e` leaf (full compose-stack solo flow:
  create-via-toggle → build/classify → mark axiom → auto-commit → share →
  cite). No new WBS leaf is created — `sp_e2e` already exists in the M13
  group, so there is no deferred-e2e debt to register.

## Decisions

- **A native checkbox, not a two-radio set or a custom switch.** `solo` is a
  single boolean departure from the default (live), so a checkbox is the
  honest, minimal control — exactly the shape `sp_session_solo_flag` chose
  the column to be (boolean, not enum). *Alternative rejected — a
  live/solo radio pair mirroring the privacy fieldset:* privacy is two
  symmetric first-class values (hence two radios), whereas solo is an
  opt-in flag off a default; a radio pair would over-state it as a
  first-class mode and add a needless second visible option. *Alternative
  rejected — a shared `<Toggle>`/`<Switch>` component:* none exists in the
  codebase, and building one for a single call site contradicts the
  "reuse existing seams / simpler abstraction" bias; the form already uses
  native inputs throughout.
- **Always include `solo` in the request body (boolean), never omit it.**
  Mirrors how `privacy` is always sent and makes the component test assert a
  complete, deterministic object. *Alternative rejected — omit `solo` when
  unticked and lean on the backend's `?? false` default:* the server would
  behave identically, but the payload would then be conditional and harder
  to pin precisely in the unit test; explicit-and-uniform beats
  implicit-and-conditional for a field whose whole point is observability.
- **Label + description, both localized; wording decided here.** The design
  doc parked the exact toggle copy as an open question; this refinement
  settles it. Canonical en-US: label **"Just me — solo prep"** (the phrase
  the `.tji` note and `docs/solo-prep.md` already use), description **"Map
  one side of a topic on your own — there's no second participant, and your
  decisions commit as you make them."** A short description is worth the one
  extra key because "solo prep" alone under-explains the behavioral
  consequence (no second participant, auto-commit). The implementer writes
  the pt-BR and es-419 translations into the catalogs to keep the parity
  test green; a **native-speaker review of those translations is a human
  sign-off, not a WBS task** — surfaced to the parking lot, not deferred to
  an implementer leaf.
- **e2e in scope (thin), not deferred to `sp_e2e`.** The toggle is rendered
  on an already-reachable route, and the UI-stream policy says a rendered
  component gets a thin presence/affordance + axe spec rather than full
  deferral. The thin spec here proves the control exists, is operable, and
  doesn't break submission, and pays down the create-session page's missing
  axe coverage. The *behavioral* solo flow stays with `sp_e2e` because it
  needs the full compose stack and the downstream console/engine behaviors
  that other leaves land — keeping it here would duplicate `sp_e2e` and
  couple this 0.5d frontend leaf to backend behavior it doesn't own.
- **No backend touch.** The wire contract already accepts `solo`; this leaf
  is purely the UI that fills it. Re-editing or re-pinning the backend would
  duplicate `sp_session_solo_flag`'s shipped coverage.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- Added `solo` boolean state to `apps/moderator/src/routes/CreateSession.tsx` alongside `topic`/`privacy`/`submitting`/`errorKey`; defaults to `false`.
- Rendered a native `<input type="checkbox">` control after the privacy fieldset with `data-testid="create-session-solo-toggle"`, label via `t('moderator.createSession.solo.label')`, and a description element via `t('moderator.createSession.solo.description')`; mirrors the existing a11y markup style.
- Included `solo` as a boolean in the `POST /api/sessions` request body assembled in `CreateSession.tsx`; always sent (mirrors `privacy`), so the payload is deterministic.
- Updated the header contract comment in `CreateSession.tsx` to document the optional `solo` field.
- Added `moderator.createSession.solo.{label,description}` to all three i18n catalogs: `packages/i18n-catalogs/src/catalogs/en-US.json`, `pt-BR.json`, `es-419.json`.
- Registered the two new keys in `CREATE_SESSION_KEYS` and added canonical en-US pins in `packages/i18n-catalogs/src/moderator-create-session.test.ts`.
- Added Vitest tests in `apps/moderator/src/routes/CreateSession.test.tsx`: solo default-off, solo-on payload, and render structure.
- Extended `tests/e2e/create-session-flow.spec.ts` with: solo toggle present/operable assertion, solo creation completes the invite-route flow, and axe WCAG AA scan of `/m/sessions/new`.
- Native-speaker review of the drafted pt-BR/es-419 solo strings deferred to the existing parking-lot umbrella (2026-05-30 entry); not a new WBS task.
