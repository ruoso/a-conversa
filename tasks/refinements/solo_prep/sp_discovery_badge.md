# sp_discovery_badge — Badge solo sessions in My Sessions

## TaskJuggler entry

`solo_prep.sp_discovery_badge` — defined in
[`tasks/78-solo-prep.tji`](../../78-solo-prep.tji) (lines 69–74). Back-link note
on the task:

> Badge solo rows in the My Sessions list so a row reads as one-person worldview
> mapping rather than a two-sided debate. Small discovery-surface change;
> audience/replay 'solo' labeling for shared sessions is an open refinement
> question.

It `depends !sp_session_solo_flag` and is one of the five implementing leaves of
the **M13 Solo Prep milestone** (`m_solo_prep`,
[`tasks/99-milestones.tji`](../../99-milestones.tji)). It is a sibling of the
moderator-console solo treatment (`sp_mod_solo_ui`) and feeds the end-to-end
solo flow (`sp_e2e`).

## Effort estimate

**0.5d** (from the `.tji`). A single per-row presentational badge on an
already-built discovery surface, plus three localized strings and unit +
thin-e2e coverage. No backend change — the flag it renders already rides the My
Sessions response (`sp_session_solo_flag`). No new architecture: it mirrors the
existing role-badge mechanism (D5 of `sd_my_sessions_page`) seam-for-seam.

## Inherited dependencies

**Settled:**

- **`sp_session_solo_flag`** (done — 2026-06-14). The `solo` boolean is already
  a **required field on the My Sessions row response**: `mySessionResponseSchema`
  carries required `solo: { type: 'boolean' }` and `mySessionRowToResponse` maps
  `row.solo` through
  ([`apps/server/src/sessions/routes.ts`](../../../apps/server/src/sessions/routes.ts),
  schema ~471–545 / mapper ~1566–1588). Its description even names this task:
  *"Feeds the My Sessions discovery badge (sp_discovery_badge)."* This task is
  therefore **frontend + i18n + tests only** — the data is already on the wire.
- **[ADR 0049](../../../docs/adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)**
  (via the chain through `sp_adr`) — "A flag, not a role, drives behavior."
  Every solo-specific branch keys off `session.solo`; the badge is the discovery
  surface's read of that flag.
- **The My Sessions discovery surface** (`session_discovery.sd_my_sessions_page`,
  `sd_session_list_component`). The shared `SessionList` shell, the
  `mySessionsFetcher` data-access seam, the role-badge mechanism, and the
  `renderRowActions` slot are all built and tested. This task extends them; it
  does **not** touch the shared component.
- **[ADR 0024](../../../docs/adr/0024-internationalization-react-i18next.md)**
  (i18n: en-US / pt-BR / es-419) and
  **[ADR 0040](../../../docs/adr/0040-automated-accessibility-checks-axe-playwright.md)**
  (axe in Playwright) — the localization + a11y posture every discovery badge
  follows.

**Pending:** none. All dependencies are `complete 100`.

## What this task is

Render a small **"Solo prep" badge** on solo rows of the **My Sessions** list,
so a one-person worldview-mapping session reads visually distinct from a
two-sided live debate. Concretely:

1. a new presentational component **`SoloSessionBadge`** that renders a localized,
   accessibly-labelled pill **only when the row is solo** (and renders nothing
   otherwise), mirroring the existing `SessionRoleBadge`;
2. the **`mySessionsFetcher`** extended to surface the per-row `solo` flag the
   same way it already surfaces the per-row `role` — through a separate
   `id → solo` correlation map, **not** a new field on the shared
   `SessionListRow`; and
3. the **`MySessionsRoute`** accumulating that correlation into a stable ref
   (exactly as it does for `roleById`) and rendering `SoloSessionBadge` inside
   its `renderRowActions` slot alongside the role badge and the join-live /
   see-replay links.

The badge is **My-Sessions-only**. The Public Sessions list and the
audience/replay surfaces are out of scope (see Constraints); whether *those*
surfaces ever carry a "solo" label is an explicitly parked product question.

## Why it needs to be done

`sp_session_solo_flag` put the flag on the My Sessions response specifically so
this surface could read it; until the badge lands, that field is dead weight on
the wire. The discovery list is the first place a host returns to after creating
a solo prep — without a badge, a solo prep and a live debate are
indistinguishable in the list, which undercuts the whole "this is *your* one-sided
worldview map, not a debate" framing the feature exists to provide
([`docs/solo-prep.md`](../../../docs/solo-prep.md)). It is also a precondition of
the end-to-end flow leaf `sp_e2e`, which exercises create-via-toggle → … → share.

## Inputs / context

**The surface to extend** (all under
[`apps/root/src/`](../../../apps/root/src/)):

- Shared list shell + the minimal, **deliberately endpoint-ignorant**
  `SessionListRow` (id / topic / startedAt / endedAt — *no* per-row role or badge
  fields, by design):
  [`discovery/SessionList.tsx:51-58`](../../../apps/root/src/discovery/SessionList.tsx)
  and the `renderRowActions` slot contract at `:88-106`. **This file is not
  edited by this task.**
- The role badge to mirror — small, non-interactive, `role === undefined ⟶ null`,
  localized label + `aria-label`, `data-testid` / `data-role` hooks, Tailwind
  pill:
  [`discovery/SessionRoleBadge.tsx:42-62`](../../../apps/root/src/discovery/SessionRoleBadge.tsx).
- The data-access seam that already returns rows **plus** a separate `id → role`
  map (the exact mechanism to copy for `solo`):
  [`discovery/mySessionsFetcher.ts`](../../../apps/root/src/discovery/mySessionsFetcher.ts)
  — `MySessionResponseRow` (`:45-54`, add `solo`), `MySessionsPage` (`:62-68`,
  add the `solo` map), and the mapping loop in `fetchMySessions` (`:107-118`).
- The route that accumulates `roleById` and renders the badges in
  `renderRowActions`:
  [`routes/MySessionsRoute.tsx:104-119`](../../../apps/root/src/routes/MySessionsRoute.tsx)
  (the `roleById.current` ref pattern is the template for a parallel `soloById`).

**i18n** (catalogs source —
[`packages/i18n-catalogs/src/catalogs/`](../../../packages/i18n-catalogs/src/catalogs/)):

- The `discovery.mySessions.role.*` block is the exact sibling to extend:
  [`en-US.json:44-53`](../../../packages/i18n-catalogs/src/catalogs/en-US.json)
  (`role.{host,moderator,debater,ariaLabel}`). The new solo strings sit beside it
  under `discovery.mySessions.solo`.
- Cross-locale **parity is enforced by `scripts/check-parity.ts`** (every en-US
  key must exist in pt-BR and es-419), wired into the package build — so the new
  keys must land in all three catalogs or the build fails.
- Note: there is already a `moderator.createSession.solo.*` block
  (`en-US.json:414-420`, from `sp_create_toggle`) — a **different namespace**
  (the New Session form), not to be confused with the new discovery keys.

**Test harness:**

- Vitest component tests live beside the components:
  [`discovery/SessionRoleBadge.test.tsx`](../../../apps/root/src/discovery/SessionRoleBadge.test.tsx)
  (the model — asserts rendered label, `data-*`, `aria-label`, and the
  `undefined ⟶ null` path via `renderWithProviders` + `getTestI18n`),
  [`discovery/mySessionsFetcher.test.ts`](../../../apps/root/src/discovery/mySessionsFetcher.test.ts)
  (the mapping seam), and
  [`routes/MySessionsRoute.test.tsx`](../../../apps/root/src/routes/MySessionsRoute.test.tsx).
- Playwright e2e for this surface:
  [`tests/e2e/my-sessions-page.spec.ts`](../../../tests/e2e/my-sessions-page.spec.ts)
  — same-origin API seeding via a `createSession(request, { topic, privacy })`
  helper (`:43-54`), and the axe pattern
  `new AxeBuilder({ page }).withTags([...WCAG_AA_TAGS]).analyze()` (`:180`, tags
  declared at `:40`).

## Constraints / requirements

- **Do not touch the shared `SessionList`.** Solo is a My-Sessions-only
  annotation (it is *not* on the public response — `publicSessionResponseSchema`
  was deliberately left without `solo` by `sp_session_solo_flag`), exactly like
  `role`. The shared component stays endpoint-ignorant; the badge is injected
  through `renderRowActions`. Adding a `solo` field to `SessionListRow` is
  **rejected** (see Decisions).
- **Carry `solo` the way `role` is carried** — a separate `id → solo` map from
  the fetcher, accumulated into a route-level ref. This is the established
  `sd_my_sessions_page` mechanism; reuse it rather than inventing a second
  pattern.
- **The badge renders only for solo rows.** A non-solo (live-debate) row shows no
  solo badge at all — not a "Live debate" counter-badge. Absence is the signal
  for the common case; presence is the signal for the rare one.
- **Localized in en-US / pt-BR / es-419** (ADR 0024) under
  `discovery.mySessions.solo.*`, present in all three source catalogs so
  `check-parity.ts` passes. Native-speaker review of the pt-BR / es-419 copy is a
  human task, not a WBS leaf — surfaced for the parking lot, not deferred as a
  task.
- **Accessible** (ADR 0040): the badge carries a text label and an `aria-label`,
  the same as the role badge; the My Sessions route must remain axe-clean with
  the badge present.
- **Frontend-only.** No backend, schema, migration, event, or projector change —
  the flag is already on the response. Do not re-open `routes.ts`.
- **No public / audience / replay labeling.** That is the explicitly parked open
  question (`docs/solo-prep.md` lines 149–151; ADR 0049 Consequences). This task
  touches the My Sessions surface only.
- **Frontend build/test gate applies** (per the global rule — this task touches
  source + i18n catalogs, so it is **not** a doc-only commit): run the frontend
  build and the relevant Vitest suites before the closer commits.

## Acceptance criteria

Per [ADR 0022](../../../docs/adr/0022-no-throwaway-verifications.md) (no
throwaway verifications), every check below is a **durable, committed** test or
artifact.

- **Component.** A new
  `apps/root/src/discovery/SoloSessionBadge.tsx` exports a `SoloSessionBadge`
  that, given a `solo` prop:
  - renders a localized pill (label `discovery.mySessions.solo.label`) with
    `data-testid="solo-session-badge"`, a stable data hook, and
    `aria-label` = `discovery.mySessions.solo.ariaLabel` when `solo === true`;
  - renders `null` when `solo` is `false` or `undefined`.
  Visually distinct from the slate role badge (a different Tailwind tint) so the
  two pills don't read as one; exact palette is the implementer's within house
  style (a `mod_vr_*`/`*_vr_*` pixel task is the appearance pin, not this one).
- **Fetcher.** `mySessionsFetcher.ts`: `MySessionResponseRow` gains
  `readonly solo: boolean`; `MySessionsPage` gains a
  `readonly solo: Readonly<Record<string, boolean>>` correlation; `fetchMySessions`
  populates it row-by-row (mirroring the existing `roles` map).
- **Route.** `MySessionsRoute.tsx` accumulates a `soloById` ref parallel to
  `roleById` and renders `<SoloSessionBadge solo={soloById.current.get(row.id)} />`
  inside `renderRowActions`, beside the existing role badge / links.
- **i18n.** `discovery.mySessions.solo.label` and
  `discovery.mySessions.solo.ariaLabel` added to **all three** source catalogs
  (`en-US.json`, `pt-BR.json`, `es-419.json`); `scripts/check-parity.ts` passes.
  Canonical en-US label is short and reads as "this is solo prep" (e.g.
  `"Solo prep"`); the `ariaLabel` gives the badge a self-describing accessible
  name.
- **Vitest.**
  - `apps/root/src/discovery/SoloSessionBadge.test.tsx` (modeled on
    `SessionRoleBadge.test.tsx`): asserts the rendered label + `aria-label` +
    `data-*` for `solo === true`, and the `null` render for `false` and
    `undefined`.
  - `mySessionsFetcher.test.ts` extended: a fixture row with `solo: true` and one
    with `solo: false` map into the returned `solo` correlation correctly.
  - `MySessionsRoute.test.tsx` extended: a seeded solo row shows the
    `solo-session-badge`; a non-solo row does not.
- **Playwright (in scope — the surface is reachable).** A scenario in
  `tests/e2e/my-sessions-page.spec.ts` seeds (via same-origin API) one **solo**
  session (`POST /api/sessions` with `solo: true` — the endpoint already accepts
  it) and one ordinary session sharing a search token, opens My Sessions,
  searches to those two rows, and asserts the `solo-session-badge` is present on
  the solo row and **absent** on the non-solo row; the existing axe scan
  (`WCAG_AA_TAGS`) covers the page with the badge rendered. The `createSession`
  helper (`:43-54`) is extended to accept an optional `solo` flag.
  - **This is NOT a deferred-e2e case.** The badge is rendered on a route a user
    reaches (My Sessions) and is driven by a real, already-shipped event surface
    (a solo session created through `POST /api/sessions`). Per the UI-stream
    policy, full deferral to `sp_e2e` is unjustified when the component is
    reachable; a thin behavior spec lands here. `sp_e2e` still owns the broader
    create-via-toggle → build → auto-commit → share → cite flow — it need not
    re-assert the badge, but may.
- **No new WBS leaf is created.** All coverage lands in this task; nothing is
  deferred to a future leaf. The parked public/audience/replay "solo label"
  question is **not** turned into a task (it is a product decision, not
  agent-implementable work) — it stays in `docs/solo-prep.md`'s open questions and
  is closed, if at all, by `sp_docs`.

## Decisions

- **A separate `SoloSessionBadge` component, not an extension of
  `SessionRoleBadge`.** Solo is an axis *orthogonal* to role: a session is solo or
  not, independently of whether the caller is host / moderator / debater. The role
  badge's job is the role → label collapse; folding a boolean solo flag into it
  would overload a single-responsibility presentational unit and complicate its
  unit test. A peer component rendered in the same `renderRowActions` cell mirrors
  the established D5 pattern with the least conceptual load.
  *Alternative rejected — one combined badge component:* muddies two independent
  concerns and makes the "solo + debater" combination awkward to express.
- **Carry `solo` via a separate `id → solo` map, not a field on `SessionListRow`.**
  The shared `SessionList` is deliberately endpoint-ignorant
  (`SessionList.tsx:46-58`: *"Per-row role badges … are NOT fields here"*), and
  `role` — also a My-Sessions-only annotation absent from the public response — is
  already carried out-of-band through the fetcher's `roles` map and a route-level
  ref. `solo` is the exact same shape of thing (My-Sessions-only; not on the
  public response), so it gets the exact same treatment. The decisive benefit:
  this task then touches **zero** shared code — only `mySessionsFetcher`,
  `MySessionsRoute`, a new component, i18n, and tests — keeping the Public Sessions
  list and the shared shell entirely untouched.
  *Alternative rejected — add `solo?: boolean` to `SessionListRow`:* it would
  leak a per-endpoint concept into the shared contract, force the public fetcher
  to reason about a field it has no data for, and contradict the component's
  stated design. The marginal "fewer moving parts" gain is illusory — it trades a
  4-line map for a breach of the shell's core invariant.
- **i18n under `discovery.mySessions.solo.*`.** The badge lives in the My Sessions
  discovery namespace beside `discovery.mySessions.role.*`; keys belong there, not
  under the New Session form's `moderator.createSession.solo.*` (which is a
  different surface with different copy). Both `label` and `ariaLabel`, matching
  the role badge's key shape.
- **Badge shown only on solo rows; no counter-badge for live debates.** The live
  debate is the default and the overwhelming common case; badging it too would add
  noise to every row to no benefit. Presence-means-solo is the honest, low-clutter
  signal — consistent with the "departure flag" framing of `solo` established in
  `sp_session_solo_flag`'s Decisions.
- **Playwright lands here, not deferred to `sp_e2e`.** The UI-stream policy reads
  "not yet reachable" strictly: the badge IS rendered on a reachable route and IS
  driven by a real event surface (solo session creation already works via the
  API). A thin presence/absence + axe spec is the right pin now; full deferral is
  the exception, not the default, and would needlessly pile inherited debt onto
  `sp_e2e`.
  *Alternative rejected — defer all e2e to `sp_e2e`:* unjustified under the strict
  reachability test and adds catch-all debt.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-14.

- New presentational component `apps/root/src/discovery/SoloSessionBadge.tsx` renders a localized "Solo prep" pill with `data-testid="solo-session-badge"` and `aria-label` when `solo === true`; returns `null` for `false`/`undefined`.
- `apps/root/src/discovery/mySessionsFetcher.ts` extended: `MySessionResponseRow` gains `readonly solo: boolean`, `MySessionsPage` gains `readonly solo: Readonly<Record<string, boolean>>` correlation map, populated row-by-row in `fetchMySessions`.
- `apps/root/src/routes/MySessionsRoute.tsx` accumulates a `soloById` ref parallel to `roleById` and renders `<SoloSessionBadge>` inside `renderRowActions`.
- i18n keys `discovery.mySessions.solo.label` and `discovery.mySessions.solo.ariaLabel` added to all three catalogs: `packages/i18n-catalogs/src/catalogs/en-US.json`, `pt-BR.json`, `es-419.json`; parity check passes (930 keys across all 3 locales).
- Vitest: new `apps/root/src/discovery/SoloSessionBadge.test.tsx` (label/aria/data-* + false/undefined→null); `mySessionsFetcher.test.ts` and `MySessionsRoute.test.tsx` extended with solo correlation and badge presence/absence assertions.
- Playwright: `tests/e2e/my-sessions-page.spec.ts` — `createSession` helper gains optional `solo`; new scenario seeds one solo + one non-solo session, asserts badge presence/absence and WCAG_AA axe clean with badge rendered.
