# Cross-session cited-node rendering loader for the destination operate console

**TaskJuggler entry**: [tasks/20-backend.tji](../../20-backend.tji) — task
`backend.cross_session_permissions.xsession_inclusion_render_loader`.

**Effort estimate**: 1d.

## Inherited dependencies

- `backend.cross_session_permissions.entity_inclusion_endpoint` — **settled**.
  Ships `POST /sessions/:id/include`, which appends an `entity-included`
  event to the **destination** session log and writes the `session_nodes`
  join-table row inside the include transaction. See
  [tasks/refinements/backend/entity_inclusion_endpoint.md](entity_inclusion_endpoint.md).
- `backend.cross_session_permissions.reference_permission_check` — **settled**
  (transitive). The `canReference*` predicates were already run inside the
  include transaction, so an `entity-included` event in the destination log
  is a *durable, already-authorized* grant. See
  [tasks/refinements/backend/reference_permission_check.md](reference_permission_check.md).
- `data_and_methodology.*.session_nodes_join_table` — **settled** (transitive).
  Establishes the monotonic-inclusion model: `session_nodes` has no
  `removed_at`; a citation, once made, is permanent (R10). See
  [tasks/refinements/data-and-methodology/session_nodes_join_table.md](../data-and-methodology/session_nodes_join_table.md).
- `data_and_methodology.*.entity_inclusion_events` — **settled** (transitive).
  Defines the single `entity-included` payload with the `entity_kind`
  discriminator (`'node' | 'edge' | 'annotation'`). See
  [tasks/refinements/data-and-methodology/entity_inclusion_events.md](../data-and-methodology/entity_inclusion_events.md).

Pending: none. The seam this task needs (the `entity-included` event, the
global `nodes` row written by `materializeEntityRow`, the `session_nodes`
grant) is all in place. The only thing missing is the **read-side loader**
that lets the destination's projection resolve a borrowed node.

## What this task is

When a session cites a node that was created in *another* session, the
destination session log contains an `entity-included(node …)` event but **no**
`node-created` event for that node — the `node-created` event lives in the
*source* session's log. The projection replay path
([`apps/server/src/projection/replay.ts:358-403`](../../../apps/server/src/projection/replay.ts),
`handleEntityIncluded`) requires the node to already be in the projection and
throws a `ReplayError` otherwise:

```
entity-included(node <id>): not in projection — loader must inject the
matching node-created event first
```

This task builds that loader: a read-side step that, before projecting a
destination session log, resolves each *borrowed* node (one referenced by an
`entity-included` event but not created earlier in the same log) from the
global `nodes` table and seeds it into the projection at the citation point,
so `projectFromLog` / `projectAtPosition` succeed and the operate console
renders the cited node on its canvas.

Scope is **node** inclusions — the live debt from `solo_prep.sp_e2e`. Edge and
annotation inclusion-rendering is deferred (see Decisions D5).

## Why it needs to be done

`solo_prep.sp_e2e` ([tasks/refinements/solo_prep/sp_e2e.md](../solo_prep/sp_e2e.md))
pinned the cite step at the event-log seam (its Decision D2: drive
`POST /include` via `page.request.post()` and assert at `GET /events`),
because **canvas rendering of the cited node could not be verified** — the
destination projection throws the moment its log contains a cross-session
inclusion. That refinement's Status block registered this task as the place
the canvas-rendering debt is repaid. Until this loader exists:

- the destination operate console's WS catch-up snapshot
  ([`apps/server/src/ws/handlers/catch-up.ts:542-551`](../../../apps/server/src/ws/handlers/catch-up.ts))
  throws when building the projection, so the operator never sees the cited
  node;
- the replay routes `GET /sessions/:id/state` and `…/diagnostics`
  ([`apps/server/src/replay/routes.ts:913-918`, `1042-1049`](../../../apps/server/src/replay/routes.ts))
  500 on any session that has cited a foreign node;
- every write handler that rebuilds prior state via `projectFromLog`
  (propose/vote/commit/…) would throw on the next write into a citing
  session.

`m_solo_prep` (M13, [tasks/99-milestones.tji](../../99-milestones.tji) line
142) depends on this task; it gates the solo-prep → live-session citation
story end to end.

## Inputs / context

- [`apps/server/src/projection/replay.ts:358-403`](../../../apps/server/src/projection/replay.ts)
  — `handleEntityIncluded`. Its own comment names the contract: *"the loader
  is responsible for synthesizing the global-creation event ahead of
  `entity-included` (joining `session_events` against `nodes` / `edges` /
  `annotations`); if it didn't, the entity is missing and we surface a clean
  failure rather than silently dropping it."* For nodes it checks
  `projection.getNode(payload.entity_id) === undefined` and throws.
- [`apps/server/src/projection/replay.ts:209-224`](../../../apps/server/src/projection/replay.ts)
  — `handleNodeCreated`: guards `getNode(…) !== undefined` then
  `projection.addNode({ id, wording, createdBy, createdAt })`. The loader
  seeds through the **same** `addNode` shape.
- [`apps/server/src/projection/replay.ts:1438-1542`](../../../apps/server/src/projection/replay.ts)
  — `applyEvent` + `projectFromLog`. **Load-bearing constraint**: `applyEvent`
  enforces a *dense* sequence invariant (`event.sequence === lastApplied + 1`,
  line 1449-1451) and sets `projection.lastAppliedSequence` from the real
  event sequence (line 1534). `projectFromLog` is a synchronous fold with no
  DB access.
- [`apps/server/src/projection/at-position.ts:35-49`](../../../apps/server/src/projection/at-position.ts)
  — `projectAtPosition`: the same fold, stopping at a position; the read
  routes use it.
- [`apps/server/src/events/materialize.ts:77-101`](../../../apps/server/src/events/materialize.ts)
  — `materializeEntityRow`: on `node-created` writes the **global** `nodes`
  row (`INSERT … ON CONFLICT (id) DO NOTHING`); on `entity-included` /
  `entity_kind === 'node'` writes the `session_nodes` row. This is what
  guarantees the global `nodes` row exists for any borrowed node — the
  loader's source of truth.
- [`apps/server/src/events/read.ts:60-72`, `168-181`](../../../apps/server/src/events/read.ts)
  — `rowToEvent` and `readSessionEventLog` (the `SELECT … FROM session_events
  … ORDER BY sequence ASC` the read paths use). The loader takes the produced
  `Event[]` as input.
- [`apps/server/migrations/0004_nodes.sql`](../../../apps/server/migrations/0004_nodes.sql)
  — `nodes(id, wording, created_by, created_at)`: the exact columns the loader
  selects to reconstruct an `addNode` seed.
- [`apps/server/migrations/0007_session_nodes.sql`](../../../apps/server/migrations/0007_session_nodes.sql)
  — `session_nodes(session_id, node_id, included_by, included_at)`, composite
  PK; the durable grant.
- [`packages/shared-types/src/events.ts`](../../../packages/shared-types/src/events.ts)
  — `NodeCreatedPayload` (`node_id, wording, created_by, created_at`) and
  `EntityIncludedPayload` (`entity_kind, entity_id, included_by, included_at`).
- ADR [0021](../../../docs/adr/0021-event-envelope-discriminated-union-with-zod.md) (event envelope),
  ADR [0022](../../../docs/adr/0022-no-throwaway-verifications.md) (every
  empirical verification is a committed test).

## Constraints / requirements

- **Do not violate the dense-sequence invariant.** The loader must not splice
  synthetic sequence-numbered events into the stream fed to `applyEvent`
  (that breaks `sequence === lastApplied + 1`) and must not renumber the log
  (that would inflate `projection.lastAppliedSequence`, corrupting the
  catch-up cursor the client reconnects with). See Decision D1.
- **Seed only borrowed nodes.** A node created by an earlier `node-created`
  event in the *same* log is native — `handleNodeCreated` already added it;
  the loader must leave it alone (re-seeding would trip `addNode`'s
  already-present invariant). Borrowed = referenced by `entity-included(node)`
  with no in-log `node-created`.
- **Resolve from the global `nodes` table by id.** A single batched
  `SELECT id, wording, created_by, created_at FROM nodes WHERE id = ANY($1)`
  yields exactly the `addNode` seed for every borrowed id. No join against the
  source session's `session_events` is needed (the global row is canonical).
- **No source-visibility re-check at render time** (Decision D3).
- **Loud, not silent, on an unresolvable id.** If a borrowed id is absent from
  `nodes` (a should-never-happen, since `materializeEntityRow` writes it on
  creation), the loader leaves it unseeded and lets the existing
  `handleEntityIncluded` `ReplayError` fire — surfacing the gap, never
  dropping the citation.
- **Pure/DB split.** The pure "which ids are borrowed" + the seed step live in
  the projection layer (no DB); the `SELECT` lives next to the other event
  reads (`apps/server/src/events/`). Keeps the projection fold testable
  without a database, consistent with ADR 0022's Vitest layer.
- **Wire every full-log projection site that runs over a persisted session
  log**, not just the operate-console snapshot — a half-wired loader leaves a
  write-time landmine (proposing into a citing session would throw). See
  Decision D4.

## Acceptance criteria

Referencing ADR 0022 (no throwaway verifications) — every claim below lands as
a committed test, no ad-hoc probes.

1. **Loader seam (new code).**
   - A pure `collectBorrowedNodeIds(events): Set<string>` in the projection
     layer ([`apps/server/src/projection/replay.ts`](../../../apps/server/src/projection/replay.ts)
     or a sibling module) returning the node ids referenced by an
     `entity-included(node)` event with no earlier in-log `node-created`.
   - `projectFromLog` and `projectAtPosition` accept an optional pre-resolved
     `borrowed: ReadonlyMap<string, BorrowedNode>` argument and seed each
     borrowed node (via the `addNode` shape, guarded by `getNode(…) ===
     undefined`) immediately **before** applying its `entity-included` event —
     so the node appears at the citation point, not from sequence 0. Omitting
     the argument preserves today's behavior exactly (the throw).
   - An async `loadBorrowedNodes(executor, events): Promise<Map<string,
     BorrowedNode>>` in [`apps/server/src/events/`](../../../apps/server/src/events/)
     (sibling to `read.ts` / `materialize.ts`) that runs
     `collectBorrowedNodeIds`, batch-selects the global `nodes` rows, and
     returns the map.
2. **Rendering paths wired.** The operate-console catch-up snapshot
   ([catch-up.ts:551](../../../apps/server/src/ws/handlers/catch-up.ts)) and
   both replay routes ([routes.ts:918, :1049](../../../apps/server/src/replay/routes.ts))
   resolve borrowed nodes before projecting; a destination session that has
   cited a foreign node renders it instead of 500-ing.
3. **Write/broadcast/cache paths wired (landmine closure).** The remaining
   full-log projection sites are routed through the loader so building on a
   citing session does not throw:
   [propose.ts:269](../../../apps/server/src/ws/handlers/propose.ts),
   [vote.ts:223](../../../apps/server/src/ws/handlers/vote.ts),
   [commit.ts:211](../../../apps/server/src/ws/handlers/commit.ts),
   [meta-disagreement.ts:235](../../../apps/server/src/ws/handlers/meta-disagreement.ts),
   [withdraw.ts:284](../../../apps/server/src/ws/handlers/withdraw.ts),
   [withdraw-agreement.ts:261](../../../apps/server/src/ws/handlers/withdraw-agreement.ts),
   [snapshot.ts:179](../../../apps/server/src/ws/handlers/snapshot.ts),
   [proposal-status.ts:513](../../../apps/server/src/ws/broadcast/proposal-status.ts),
   [cache.ts:103](../../../apps/server/src/projection/cache.ts).
   (Each is a one-line `await loadBorrowedNodes(exec, events)` + pass-through;
   the executor is already in scope at each.)
4. **Vitest** (pure layer, memory shim per ADR 0022): `collectBorrowedNodeIds`
   distinguishes native vs. borrowed (native-only log → empty set;
   borrowed-node log → the borrowed id; mixed → only the borrowed);
   `projectFromLog` with a borrowed map projects a destination log containing
   `entity-included(node)` without throwing and the node is present with the
   correct wording/createdBy; `projectAtPosition` seeds the borrowed node only
   once its `entity-included` position is reached (not before); an empty
   borrowed map reproduces the existing `ReplayError`.
5. **Cucumber + pglite** (system seam, real schema per ADR 0022): a scenario
   in which session A creates a public node and session B includes it (via the
   real `entity-included` event + `session_nodes` row), then projecting B's log
   at the `GET /sessions/:id/state` seam returns B's projection **with** the
   borrowed node — no `ReplayError`. This pins the cross-protocol/replay
   behavior the way the backend/WS test policy requires.
6. **Playwright** (repays the `sp_e2e` deferred canvas-rendering debt):
   a spec that creates a source session, builds a node, makes the session
   public, cites the node into a destination session (driving the endpoints at
   the seam, per `sp_e2e` D2), opens the **destination** operate console, and
   asserts the cited node **renders on the canvas**. This is the user-visible
   behavior the loader unlocks; `sp_e2e`'s Status block points its deferred
   canvas assertion here.
7. **Gates** (per [tasks/refinements/README.md](../README.md) and the global
   build-before-commit rule): `pnpm --filter @a-conversa/server run build`
   succeeds; `pnpm run test:smoke` (Vitest) green with the new cases;
   `pnpm run test:behavior:smoke` (Cucumber) green with the new scenario;
   `make test` green (Playwright); no regression in the existing projection /
   replay / handler suites. Task-completion ritual: `complete 100` on the
   `.tji` task, `## Status` block appended here, `tj3 project.tjp 2>&1 |
   grep -iE "error|fatal"` silent.

**Deferred follow-up** (closer registers in the WBS under milestone
`m_solo_prep` / M13):

- `backend.cross_session_permissions.xsession_inclusion_edge_annotation_render_loader`
  (~1d) — extend the loader to resolve borrowed **edges** (and their endpoint
  nodes) and **annotations** (and their target node/edge), seeding the
  transitive dependencies in FK order before the cited entity. Not yet
  reachable: no flow cites an edge or annotation today (Decision D5), so
  `handleEntityIncluded`'s edge/annotation arms cannot fire in practice; this
  task's collect→resolve→seed seam is built to extend to those kinds.

## Decisions

- **D1 — Seed borrowed nodes into projection storage just-in-time; do *not*
  inject synthetic sequence-numbered events.** The projector enforces a dense
  sequence (`event.sequence === lastAppliedSequence + 1`,
  [replay.ts:1449-1451](../../../apps/server/src/projection/replay.ts)) and
  derives `lastAppliedSequence` from the real event stream. Splicing a
  synthetic `node-created` with a real sequence breaks the density check;
  renumbering the whole in-memory log to make room inflates
  `lastAppliedSequence`, which catch-up returns to the client as its
  reconnect cursor — corrupting the incremental `sinceSequence` contract.
  Seeding the borrowed node directly into projection storage (the same
  `addNode` mutation `handleNodeCreated` performs) immediately before its
  `entity-included` event touches no sequence numbers, keeps
  `lastAppliedSequence` truthful, and is temporally faithful for
  position-based replay (the node appears exactly at the citation, not from
  position 0). *Rejected:* a `synthetic: true` flag on the `Event` type with a
  bypass branch in `applyEvent` — pollutes the wire type and the hot-path
  dispatcher for a load-once concern, and still has to answer the
  `lastAppliedSequence` question D1's seed avoids entirely. The
  `handleEntityIncluded` comment frames the loader as "synthesizing the
  global-creation event"; D1 satisfies that *semantically* (it reconstructs
  the creation effect) without manufacturing a sequence-bearing envelope.

- **D2 — Resolve from the global `nodes` table by id, not by joining the
  source session's `session_events`.** A borrowed node's content is canonical
  in the global `nodes` table (`materializeEntityRow` writes it on creation,
  [materialize.ts:81-89](../../../apps/server/src/events/materialize.ts)); its
  columns *are* the `addNode` seed. The destination `entity-included` payload
  already carries `entity_id`. A single `WHERE id = ANY($1)` is simpler and
  cheaper than reconstructing the source log. *Rejected:* replaying the source
  session's `node-created` event — needless coupling to another session's log
  and sequence space.

- **D3 — The loader does not re-check source-session visibility at render
  time.** Inclusion is a *durable grant*: `entity_inclusion_endpoint` ran the
  `canReference*` predicate inside the include transaction, and `session_nodes`
  is monotonic with no `removed_at` (session_nodes_join_table R10). Once an
  `entity-included` event is in the destination log, the destination
  legitimately renders the cited node; a later source-privacy flip does not
  retroactively unwind a completed citation. Who may see the *destination*
  session at all is still governed by `canSeeSession` at the catch-up gate-2
  re-check ([catch_up_revoked_visibility_pin](../backend-hardening/catch_up_revoked_visibility_pin.md)).
  *Rejected:* per-borrowed-node visibility re-check at render time — contradicts
  the monotonic-inclusion model and would make already-cited content blink out
  of an operator's canvas / a replay-of-record, breaking reproducibility.

- **D4 — Wire every full-log projection site, not only the operate-console
  snapshot.** The task's title is "rendering loader," but a loader wired only
  into catch-up + replay routes leaves a write-time landmine: the next
  propose/vote/commit into a citing session rebuilds prior state via
  `projectFromLog` and throws. Because the loader is a single reusable
  resolve + an optional projection argument, each remaining site is a
  one-line change (the executor is already in scope where the log was just
  read), so closing the landmine now is cheap and avoids shipping a
  known-broken write path. *Rejected:* deferring write/broadcast/cache wiring
  to a separate task — it would register a sharp edge (render works, the next
  write 500s) for no real scope saving.

- **D5 — Scope to node inclusions; defer edge/annotation inclusion-rendering.**
  The `sp_e2e` debt is specifically a *cited node* ("cited-node rendering
  loader"). Citing an edge or annotation drags in transitive dependency
  resolution (an edge needs its two endpoint nodes seeded first; an annotation
  its target node/edge), and **no flow cites an edge or annotation today** —
  `handleEntityIncluded`'s edge/annotation arms are unreachable in practice.
  Deferring them to the named follow-up keeps this task at its 1d budget and
  matches the WBS split from `xsession_native_edge_annotation_materialization`
  (the *source*-side join-table sibling). The seam built here
  (collect → batch-resolve → seed-before-citation) extends to those kinds
  directly. *Rejected:* implementing all three kinds now — speculative
  (unreachable code paths), and the transitive FK-ordered seeding is enough
  extra surface to warrant its own pinned task.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-15.

- Added `BorrowedNode`, `collectBorrowedNodeIds`, and `seedBorrowedNodeForEvent` to `apps/server/src/projection/replay.ts`; `projectFromLog` accepts an optional `borrowed: ReadonlyMap<string, BorrowedNode>` and seeds each borrowed node just-in-time before its `entity-included` event.
- Extended `apps/server/src/projection/at-position.ts`: `projectAtPosition` accepts the same optional `borrowed` map; borrowed node is seeded only at its citation position, not before.
- New module `apps/server/src/events/borrowed-nodes.ts`: `loadBorrowedNodes(executor, events)` — calls `collectBorrowedNodeIds`, runs a single batched `SELECT … FROM nodes WHERE id = ANY($1)`, and returns the resolved map; loud (throws) on unresolvable id.
- Wired all 11 full-log projection sites to resolve and pass the borrowed map before projecting: `ws/handlers/{propose,vote,commit,meta-disagreement,withdraw,withdraw-agreement,snapshot,catch-up}.ts`, `replay/routes.ts` (×2), `ws/broadcast/proposal-status.ts`; also `projection/cache.ts` (optional `borrowedLoader` argument).
- Vitest coverage in `apps/server/src/projection/replay.test.ts` and `at-position.test.ts`: `collectBorrowedNodeIds` (native-only / borrowed / mixed), `projectFromLog` borrowed-seed (renders, native-untouched, empty-map throws), `projectAtPosition` position-fidelity check.
- New Vitest file `apps/server/src/events/borrowed-nodes.test.ts` (pglite-backed): resolves from `nodes`; no query when nothing borrowed; omits unresolvable id.
- Cucumber scenario in `tests/behavior/backend/get-session-state.feature` / `backend-get-session-state.steps.ts`: destination session citing a foreign node renders the borrowed node at `GET /sessions/:id/state` with no `ReplayError`.
- Playwright criterion 6 (cited node renders on destination canvas) deferred — canvas is rendered client-side from the WS event log; `projectNodes` does not handle `entity-included`; `applySnapshot` discards the server projection. Repaid by follow-up task `xsession_inclusion_destination_canvas_render`.
