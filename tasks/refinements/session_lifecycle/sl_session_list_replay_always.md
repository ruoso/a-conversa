# sl_session_list_replay_always — Always show "see replay" in the session list

## TaskJuggler entry

`session_lifecycle.sl_replay_navigation.sl_session_list_replay_always` — defined in
[`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) (lines 86–91, under the
`sl_replay_navigation` group at line 85). Back-link note on the task:

> Drop the ended-only gate on the discovery 'see replay' affordance (today `seeReplayHref`
> returns null unless the row's status is 'ended'): show it for every STARTED session (any row
> whose started_at is set) — live and ended alike. A live row therefore now shows BOTH 'join
> live' and 'see replay', intentionally relaxing the D6 'exactly one' invariant recorded in the
> `sd_see_replay_link` / `sd_join_live_link` refinements (amend those + note in `sl_docs`). Lobby
> rows (no log yet) still show no replay link; refinement settles the disabled-vs-absent treatment
> for them.

The product decision this implements was fixed by the operator at registration (2026-06-13) and is
recorded in the `.tji` file header
([`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) lines 31–34):

> Showing "see replay" on live rows intentionally relaxes the session_discovery D6 invariant ("a
> row shows exactly one of join-live / see-replay"): a live row now shows BOTH. Lobby rows (no log
> yet) still show no replay link.

## Effort estimate

0.5d (per the `.tji`). The behavioral change is a one-condition edit to a single pure function;
the bulk of the work is updating the tests and the now-stale inline invariant comments that the
change falsifies.

## Inherited dependencies

**Settled:**

- `session_discovery.sd_frontend.sd_see_replay_link` — **Done** (2026-06-13). Built the
  `seeReplayHref` helper, the `SeeReplayLink` component, and wired both into the My-Sessions and
  Public-Sessions actions cells. This task narrows that helper's gate; everything it touches
  already exists and is unit/component/page tested.
  (Refinement: [`tasks/refinements/session_discovery/sd_see_replay_link.md`](../session_discovery/sd_see_replay_link.md).)

Transitively settled and unchanged by this task: `deriveLifecycleStatus`
(`sd_session_list_component`), the `started_at`/`ended_at` row shape (`sd_schema`,
migration `0018`), the audience replay route and its visibility gate (ADR 0043 / ADR 0045), and
the root-router `/a/*` dispatch (ADR 0026).

**Pending:** none.

## What this task is

Today the discovery list's "see replay" link appears only on **ended** rows: `seeReplayHref`
returns `null` for every lifecycle status except `ended`. This task relaxes that gate so the link
appears on **every started session** — both **live** and **ended** rows — and only **lobby** rows
(no `started_at`, no log yet) continue to show no replay link. The consequence is that a **live**
row now offers *both* affordances at once: "join live" (the running feed) **and** "see replay"
(the log-so-far). That intentionally relaxes the session-discovery **D6** invariant that a row
shows *exactly one* of the two.

The implementation is a single-condition change to the existing pure helper
`seeReplayHref`: from "show only when `ended`" to "show whenever the row is **not** `lobby`". No
new component, route, slot, or string is introduced — both list pages already mount `SeeReplayLink`
beside `JoinLiveLink` in their shared actions cell.

## Why it needs to be done

It is product ask #3 for the session-lifecycle work (`.tji` header lines 16–21): a viewer watching
a live debate should be able to open the replay to scrub the log-so-far without waiting for the
session to end, and the session list is the natural entry point that today withholds it. It is the
list-side complement to the live-surface replay links (`sl_live_replay_link`, shipped) and pairs
with `sl_replay_go_live` (the inverse replay→audience return link) to complete the live↔replay
round trip. `sl_e2e` depends on `sl_replay_navigation` and asserts the both-affordances state on a
list row; `sl_docs` then folds the relaxed invariant into the session-discovery refinements and
ADR 0045's scope note.

## Inputs / context

Real file paths with line numbers, verified against the working tree:

- **The gate to relax** —
  [`apps/root/src/discovery/seeReplayHref.ts`](../../../apps/root/src/discovery/seeReplayHref.ts)
  lines 36–42. The current body:

  ```ts
  export function seeReplayHref(row: SeeReplayRow): string | null {
    if (deriveLifecycleStatus(row) !== 'ended') {
      return null;
    }
    return `/a/replay/${row.id}`;
  }
  ```

  The header comment (lines 14–24, including the `lifecycle status | href` table at lines 21–24)
  documents the ended-only behavior and must be updated in lockstep with the condition.

- **The exhaustive unit test** —
  [`apps/root/src/discovery/seeReplayHref.test.ts`](../../../apps/root/src/discovery/seeReplayHref.test.ts)
  lines 28–32. The `CASES` table currently expects `LIVE → null`; that row flips to
  `LIVE → '/a/replay/s1'`.

- **The link component (unchanged)** —
  [`apps/root/src/discovery/SeeReplayLink.tsx`](../../../apps/root/src/discovery/SeeReplayLink.tsx)
  lines 34–52. It calls `seeReplayHref(row)` and renders nothing on `null`, so it picks up the new
  behavior with no edit. Its test
  [`SeeReplayLink.test.tsx`](../../../apps/root/src/discovery/SeeReplayLink.test.tsx) gains a
  "renders for a live row" case.

- **Lifecycle derivation (unchanged)** —
  [`apps/root/src/discovery/SessionList.tsx`](../../../apps/root/src/discovery/SessionList.tsx)
  lines 112–123 (`deriveLifecycleStatus`): `startedAt === null → 'lobby'`;
  `endedAt === null → 'live'`; else `'ended'`. The `lobby` branch is exactly the set this task
  keeps replay-less.

- **My-Sessions wiring + stale comment** —
  [`apps/root/src/routes/MySessionsRoute.tsx`](../../../apps/root/src/routes/MySessionsRoute.tsx)
  lines 104–117. Already renders `<JoinLiveLink>` and `<SeeReplayLink>` in one cell; the inline
  comment (lines 105–108) asserts the old "a row shows exactly one of them" invariant and is
  falsified by this change.

- **Public-Sessions wiring + stale comment** —
  [`apps/root/src/routes/PublicSessionsRoute.tsx`](../../../apps/root/src/routes/PublicSessionsRoute.tsx)
  lines 55–62. Same: both links share the cell; the comment (lines 56–57) claims "exactly one of
  them (D6)". The public list excludes lobby rows entirely (`lobbyRowsPossible={false}`,
  started-only endpoint gate), so every public row is started — after this change a live public row
  shows both affordances.

- **Page-wiring tests with stale assertions** —
  `apps/root/src/routes/MySessionsRoute.test.tsx` and
  `apps/root/src/routes/PublicSessionsRoute.test.tsx`. The My-Sessions test currently asserts a
  live row shows *no* see-replay link ("The row is live, not ended, so no see-replay link shares
  the cell"); that assertion inverts to "a live row shows BOTH join-live and see-replay."

- **Product constraints + relaxation note** —
  [`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji) lines 23–34.

- **ADR 0045** ([`docs/adr/0045-audience-replay-visibility.md`](../../../docs/adr/0045-audience-replay-visibility.md))
  — replay visibility is enforced at the audience route / data layer by session privacy, not by
  the caller's role; `seeReplayHref` is deliberately role-free.

- **ADR 0043** ([`docs/adr/0043-client-side-replay-position-navigation.md`](../../../docs/adr/0043-client-side-replay-position-navigation.md))
  — the replay surface owns scrubbing/seek of the log-so-far; this task only supplies the entry
  link.

## Constraints / requirements

1. **The only behavioral change is the gate condition.** `seeReplayHref` returns
   `/a/replay/:id` for any **started** row (`deriveLifecycleStatus(row) !== 'lobby'`, i.e. live or
   ended) and `null` for **lobby** rows. No change to the href shape, to `SeeReplayRow`, to the
   component, or to either route's JSX (both already mount the link).
2. **Lobby rows show no replay affordance at all** — absent, not disabled (D2). Their
   `seeReplayHref` stays `null` and `SeeReplayLink` renders nothing, exactly as today.
3. **The live row now shows both affordances.** "join live" and "see replay" coexist in the shared
   actions cell; this is the intended relaxation of D6, not a regression to guard against.
4. **Visibility is not widened.** Replay stays gated at the audience route per ADR 0045 — public
   replay anonymous, private replay auth-gated. The helper remains role-free; adding a live-row
   entry point does not change who may replay.
5. **No new strings.** The link reuses the existing `discovery.seeReplay.*` catalog keys; no
   i18n-catalog change, so no catalog-parity impact.
6. **Falsified inline comments are updated in this task.** The "exactly one of them (D6)" comments
   in both route files (and the `seeReplayHref.ts` header table) are corrected to describe the
   relaxed invariant. Code comments that assert a now-false invariant are a defect, independent of
   the doc-level amendment pass.
7. **Refinement-doc amendments are out of scope here** — amending the `sd_see_replay_link` /
   `sd_join_live_link` refinements and ADR 0045's scope note is `sl_docs`'s job per its `.tji` note.
   This refinement records the relaxation; `sl_docs` propagates it.

## Acceptance criteria

All tests are durable and committed per **ADR 0022** (no throwaway verifications).

1. **Vitest unit (requirement #1)** — extend
   `apps/root/src/discovery/seeReplayHref.test.ts`: the `CASES` table now expects
   `lobby → null`, **`live → '/a/replay/s1'`**, `ended → '/a/replay/s1'`. The flipped `live` case
   is the load-bearing assertion for the new gate.
2. **Vitest + RTL component (requirement #3)** — add a case to
   `apps/root/src/discovery/SeeReplayLink.test.tsx` asserting that `SeeReplayLink` renders the
   localized link (with `data-testid="session-see-replay-link"` and the correct `/a/replay/:id`
   href) for a **live** row, and continues to render nothing for a **lobby** row.
3. **Vitest page-wiring (requirements #2, #3)** — update
   `apps/root/src/routes/MySessionsRoute.test.tsx` so a **live** row asserts *both* a join-live
   link and a see-replay link in its actions cell (replacing the current "no see-replay on a live
   row" assertion), a **lobby** row asserts a join-live link and *no* see-replay link, and an
   **ended** row keeps its see-replay-only assertion. Update
   `apps/root/src/routes/PublicSessionsRoute.test.tsx` so a **live** public row asserts both
   affordances.
4. **Stale-comment correction (requirement #6)** — the build's lint/format passes with the updated
   inline comments in `seeReplayHref.ts`, `MySessionsRoute.tsx`, and `PublicSessionsRoute.tsx`; no
   comment in the changed files still claims "exactly one" / "disjoint" for the join-live ↔
   see-replay pair on started rows. (Verified by review; not a separate automated assertion.)
5. **i18n parity unaffected (requirement #5)** — no catalog edit; the existing
   `discovery.seeReplay.*` parity test remains green.
6. **End-to-end is owned by existing tasks — no new deferral debt.** The cross-surface flow is
   already scoped: `sl_e2e` ([`tasks/77-session-lifecycle.tji`](../../77-session-lifecycle.tji)
   lines 100–105) names "a moderator restarts an ended session (row returns to live, **both
   join-live and see-replay present**)", which exercises this exact behavior on a list row, and the
   shipped `sd_e2e` discovery spec
   (`tests/e2e/discovery-flows.spec.ts`) already follows see-replay into `/a/replay`. This task
   adds **no** new Playwright spec and registers **no** new e2e debt — `sl_e2e` already exists and
   already enumerates the scenario. (Per the UI-stream e2e policy: the component is already
   reachable and already covered by a named downstream e2e task, so inline e2e is neither deferred
   nor newly required here.)

## Decisions

**D1 — Gate on "started" (`status !== 'lobby'`), not on an enumerated "live OR ended".** The new
condition is the negation of the lobby branch, mirroring the `.tji` wording "every STARTED session
(any row whose started_at is set)". *Alternative rejected:* enumerating
`status === 'live' || status === 'ended'` — behaviorally identical but it re-states the post-lobby
universe instead of naming the single excluded state, and it would silently include any future
fourth lifecycle status rather than excluding only lobby. Keying off the one no-log state is the
more legible and more durable expression of the invariant "there is a log to replay."

**D2 — Lobby rows: the replay affordance is absent, not disabled.** A lobby session has no log, so
there is nothing to replay; rendering a disabled/greyed control would imply a currently-unavailable
action when the truth is "not started yet." Returning `null` keeps `SeeReplayLink`'s existing
null-render path (consistent with how `JoinLiveLink` and the role badge already disappear when not
applicable) and needs no new disabled-state styling or aria handling. *Alternative rejected:* a
disabled link with a tooltip — adds UI surface and an a11y state for zero user benefit, and the
join-live affordance on the same lobby row already gives the row its primary action.

**D3 — Keep the single shared actions cell; change only the helper.** Both routes already mount
`<SeeReplayLink>` beside `<JoinLiveLink>`, so the live row's "both affordances" outcome falls out
of relaxing the helper — no JSX, slot, or layout change is required. *Alternative rejected:* a
distinct render slot or a combined "live + replay" control — unnecessary API surface; the two
independent links composing in one cell is exactly the seam `sd_see_replay_link` built and is the
minimal change.

**D4 — No new ADR; this is an authorized scope relaxation, not a new architectural choice.** The D6
"exactly one" invariant was a *consequence* of the ended-only gate, not a standalone architectural
commitment; relaxing it was decided by the operator at registration and recorded in the `.tji`
header (lines 31–34). The refinement-level amendment of `sd_see_replay_link` / `sd_join_live_link`
and ADR 0045's scope note is `sl_docs`'s explicit job. This task therefore writes no ADR; it
documents the relaxation here and corrects the inline code comments that the change falsifies (D-tied
to requirement #6). *Alternative rejected:* authoring a new ADR for the relaxation — there is no new
dependency, seam, or trade-off to record; the audience route, visibility gate, and component
seam are all unchanged. Manufacturing an ADR for an already-authorized scope tweak would be
ceremony.

**D5 — The helper stays role-free; visibility is unchanged.** Replay visibility lives at the
audience route / data layer per ADR 0045 (public → anonymous, private → auth-gated), keyed off
session privacy rather than the caller's role. Adding a live-row entry point routes more callers to
that same gate; it does not widen it. `seeReplayHref` therefore continues to take only the row, with
no `role` parameter. *Alternative rejected:* gating the live-row link on role/privacy in the helper
— would duplicate the route's authority decision in the UI, the precise mistake ADR 0045 exists to
prevent.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-13.

- `apps/root/src/discovery/seeReplayHref.ts` — gate flipped from `!== 'ended'` to `=== 'lobby'`; header comment table updated to show `live → '/a/replay/:id'`.
- `apps/root/src/discovery/SeeReplayLink.tsx` — falsified disjoint-comment corrected to reflect the relaxed D6 invariant.
- `apps/root/src/discovery/seeReplayHref.test.ts` — `CASES` table row flipped: `live → '/a/replay/s1'` (was `null`).
- `apps/root/src/discovery/SeeReplayLink.test.tsx` — "renders for a live row" case added (replacing "renders nothing for a live row"); lobby-null case kept.
- `apps/root/src/routes/MySessionsRoute.tsx` — stale "exactly one (D6)" comment corrected.
- `apps/root/src/routes/MySessionsRoute.test.tsx` — live row now asserts BOTH join-live + see-replay links; lobby row asserts join-live only + no see-replay; ended row unchanged.
- `apps/root/src/routes/PublicSessionsRoute.tsx` — stale "exactly one (D6)" comment corrected.
- `apps/root/src/routes/PublicSessionsRoute.test.tsx` — live public row now asserts both affordances.
