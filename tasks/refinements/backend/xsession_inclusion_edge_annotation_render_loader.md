# Extend the borrowed-entity loader to cross-session cited edges and annotations

**TaskJuggler entry**: [tasks/20-backend.tji](../../20-backend.tji) — task
`backend.cross_session_permissions.xsession_inclusion_edge_annotation_render_loader`.

**Effort estimate**: 1d.

## Inherited dependencies

- `backend.cross_session_permissions.xsession_inclusion_render_loader` —
  **settled** (declared `depends`). Built the node case of this loader: the
  pure `collectBorrowedNodeIds` + `seedBorrowedNodeForEvent` + `BorrowedNode`
  in [`apps/server/src/projection/replay.ts:1568-1650`](../../../apps/server/src/projection/replay.ts),
  the DB resolve step `loadBorrowedNodes` in
  [`apps/server/src/events/borrowed-nodes.ts`](../../../apps/server/src/events/borrowed-nodes.ts),
  the optional `borrowed` argument threaded through `projectFromLog` /
  `projectAtPosition`, and the wiring of all 11 full-log projection sites.
  Its Decision **D5** scoped itself to nodes and named **this** task as the
  place edge/annotation inclusion-rendering is repaid. See
  [tasks/refinements/backend/xsession_inclusion_render_loader.md](xsession_inclusion_render_loader.md).
- `backend.cross_session_permissions.entity_inclusion_endpoint` — **settled**
  (transitive). `POST /sessions/:id/include` already accepts
  `entityKind: 'node' | 'edge' | 'annotation'` and writes the matching
  `session_<kind>s` join row + an `entity-included` event whose payload carries
  the `entity_kind` discriminator. So an `entity-included(edge)` /
  `entity-included(annotation)` event in a destination log is a real,
  already-authorized shape — the loader's trigger. See
  [tasks/refinements/backend/entity_inclusion_endpoint.md](entity_inclusion_endpoint.md).
- `data_and_methodology.projection.projection_edge_annotation_endpoint` —
  **settled** (transitive). `ProjectedEdge` carries polymorphic endpoints —
  each source/target slot is a **node id OR an annotation id** (XOR), coerced
  at [replay.ts:241-244](../../../apps/server/src/projection/replay.ts). The
  loader's transitive resolution must therefore follow an edge endpoint to a
  node *or* an annotation, not only a node.

Pending (does **not** block this task's implementation or its tests, but gates
the end-to-end live flow):

- `backend.cross_session_permissions.xsession_native_edge_annotation_materialization`
  — **pending**. Today
  [`materializeEntityRow`](../../../apps/server/src/events/materialize.ts) writes
  only the global `nodes` row + `session_nodes` (its comment, materialize.ts:35-44,
  states "nodes only"). Until edge/annotation materialization lands, no
  natively-created edge/annotation produces a global `edges`/`annotations` row or
  a `session_edges`/`session_annotations` grant, so the include endpoint's
  `canReferenceEdge`/`canReferenceAnnotation` finds nothing and a *live*
  cross-session edge citation cannot be created. **This loader is the read side**
  — it resolves borrowed edges/annotations from the global `edges`/`annotations`
  tables (migrations [0005](../../../apps/server/migrations/0005_edges.sql) /
  [0006](../../../apps/server/migrations/0006_annotations.sql), already in
  place), so it is independently implementable and testable by seeding those
  global rows + an `entity-included` event directly (exactly the
  predecessor's Cucumber pattern). Both tasks converge at milestone
  `m_solo_prep` (M13, [tasks/99-milestones.tji:142](../../99-milestones.tji)).

## What this task is

When a session cites an **edge** or **annotation** created in another session,
the destination log contains an `entity-included(edge …)` /
`entity-included(annotation …)` event but **no** `edge-created` /
`annotation-created` event for it — that lives in the *source* session's log.
The projection replay path
([`apps/server/src/projection/replay.ts:383-396`](../../../apps/server/src/projection/replay.ts),
`handleEntityIncluded`) throws a `ReplayError` for the `edge` and `annotation`
arms exactly as it did for `node` before the predecessor:

```
entity-included(edge <id>): not in projection — loader must inject the
matching edge-created event first
```

This task extends the borrowed-node loader the predecessor built so it also
resolves borrowed **edges** and **annotations**, plus their **transitive
dependencies** (an edge's endpoint nodes/annotations; an annotation's target
node/edge — and that edge's own endpoints), seeding the whole closure in
foreign-key-dependency order immediately before each `entity-included` event,
so `projectFromLog` / `projectAtPosition` succeed and the destination
projection contains the borrowed edge/annotation correctly connected.

Scope is the **server-side projection loader** — the same seam the predecessor
proved for nodes. Client-canvas rendering of borrowed edges/annotations is a
separate, not-yet-reachable surface and is deferred (Decisions D5, and the
named follow-up under Acceptance criteria).

## Why it needs to be done

The predecessor's Decision **D5**
([xsession_inclusion_render_loader.md](xsession_inclusion_render_loader.md))
deferred edge/annotation inclusion-rendering specifically because citing an
edge or annotation "drags in transitive dependency resolution … and **no flow
cites an edge or annotation today**." This task is that deferred work, picked
up because milestone `m_solo_prep` (M13,
[tasks/99-milestones.tji:142](../../99-milestones.tji)) depends on it. Doing it
now buys three things even before a UI affordance to cite an edge exists:

- **Loader symmetry.** `handleEntityIncluded` has three arms; the loader now
  covers all three. A destination log that cites a foreign edge/annotation
  renders it instead of throwing.
- **Landmine closure (predecessor D4 generalized).** The 11 full-log
  projection sites the predecessor already wired to `loadBorrowedNodes` get the
  generalized loader for free (the call site is unchanged — it resolves a
  superset). Without this, the moment an `entity-included(edge)` event lands in
  any session log, every write rebuild (`propose`/`vote`/`commit`/…) and the
  catch-up snapshot would 500 — the same sharp edge the predecessor closed for
  nodes, reopened for edges/annotations.
- **Behavior pinned by Cucumber** at the `GET /sessions/:id/state` seam, the
  way the backend/WS test policy requires for a change to projector output.

The *live* trigger (a real native edge cited through `POST /include` and
rendered on an operator's canvas) additionally awaits
`xsession_native_edge_annotation_materialization` (the global-row source) and
the canvas-render client work (deferred follow-up). This task delivers and
pins the read-side loader those flows will depend on.

## Inputs / context

- [`apps/server/src/projection/replay.ts:358-403`](../../../apps/server/src/projection/replay.ts)
  — `handleEntityIncluded`. The `edge` arm (383-388) throws unless
  `getEdge(entity_id) !== undefined`; the `annotation` arm (390-395) throws
  unless `getAnnotation(entity_id) !== undefined`. The comment (363-374) frames
  the loader's contract for all three kinds.
- [`apps/server/src/projection/replay.ts:226-264`](../../../apps/server/src/projection/replay.ts)
  — `handleEdgeCreated`: coerces the four polymorphic endpoint fields
  (`source_node_id`/`source_annotation_id`/`target_node_id`/`target_annotation_id`,
  `undefined → null`, 241-244) then `projection.addEdge({ id, role,
  sourceNodeId, sourceAnnotationId, targetNodeId, targetAnnotationId,
  createdBy, createdAt })`. The loader seeds an edge through the **same**
  `addEdge` shape.
- [`apps/server/src/projection/replay.ts:266-291`](../../../apps/server/src/projection/replay.ts)
  — `handleAnnotationCreated`: `projection.addAnnotation({ id, kind, content,
  targetNodeId, targetEdgeId, createdBy, createdAt })`. The loader seeds an
  annotation through the **same** `addAnnotation` shape.
- [`apps/server/src/projection/replay.ts:1568-1650`](../../../apps/server/src/projection/replay.ts)
  — the predecessor's `BorrowedNode`, `collectBorrowedNodeIds`,
  `seedBorrowedNodeForEvent`, and the `projectFromLog(events, sessionId,
  borrowed?)` signature this task generalizes. **Load-bearing**:
  `seedBorrowedNodeForEvent` touches no sequence numbers (D1) — the
  generalization must keep that invariant.
- [`apps/server/src/projection/at-position.ts:35-55`](../../../apps/server/src/projection/at-position.ts)
  — `projectAtPosition(events, sessionId, position, borrowed?)`: the same fold,
  stopping at a position; seeds just-in-time before the citation event.
- [`apps/server/src/events/borrowed-nodes.ts`](../../../apps/server/src/events/borrowed-nodes.ts)
  — `loadBorrowedNodes(executor, events)`: the predecessor's DB resolve step
  (one batched `SELECT … FROM nodes WHERE id = ANY($1)`, omit-on-unresolvable).
  This task generalizes it to also batch-select `edges`/`annotations` and walk
  the transitive closure.
- [`apps/server/migrations/0005_edges.sql`](../../../apps/server/migrations/0005_edges.sql)
  + [`0017_edges_polymorphic_endpoints.sql`](../../../apps/server/migrations/0017_edges_polymorphic_endpoints.sql)
  — `edges(id, role, source_node_id, source_annotation_id, target_node_id,
  target_annotation_id, created_by, created_at)` after the polymorphic-endpoint
  widening. Each source/target slot is a nullable node-ref XOR annotation-ref.
  These are the columns the loader selects to reconstruct an `addEdge` seed and
  to discover an edge's endpoint dependencies.
- [`apps/server/migrations/0006_annotations.sql`](../../../apps/server/migrations/0006_annotations.sql)
  — `annotations(id, kind, content, target_node_id, target_edge_id, created_by,
  created_at)` with the `CHECK ((target_node_id IS NOT NULL) <> (target_edge_id
  IS NOT NULL))` XOR. These columns reconstruct an `addAnnotation` seed and
  discover an annotation's target dependency.
- [`apps/server/src/events/materialize.ts:77-101`](../../../apps/server/src/events/materialize.ts)
  — `materializeEntityRow`: writes the global `nodes` row + `session_nodes`
  only (comment 35-44 names the edge/annotation gap). This is *why* the pending
  `xsession_native_edge_annotation_materialization` is the live-flow source of
  global edge/annotation rows; the loader reads those rows.
- [`packages/shared-types/src/events.ts:350-422`](../../../packages/shared-types/src/events.ts)
  — `EdgeCreatedPayload` (350-371), `AnnotationCreatedPayload` (382-399),
  `EntityIncludedPayload` (415-422, `entity_kind` discriminator per R26).
- [`apps/server/src/projection/projection.ts`](../../../apps/server/src/projection/projection.ts)
  — `Projection.addEdge` / `addAnnotation` / `getEdge` / `getAnnotation`; the
  in-memory model. `addEdge`/`addAnnotation` guard on already-present and index
  by endpoint id but do **not** FK-check endpoint presence (relevant to seed
  ordering — Decision D3).
- ADR [0021](../../../docs/adr/0021-event-envelope-discriminated-union-with-zod.md)
  (event envelope), ADR
  [0022](../../../docs/adr/0022-no-throwaway-verifications.md) (every empirical
  verification is a committed test).

## Constraints / requirements

- **Preserve D1 — seed into projection storage just-in-time, never inject
  synthetic sequence-numbered events.** The predecessor's no-sequence seed
  invariant carries over unchanged: seeding a borrowed edge/annotation (and its
  deps) touches no sequence numbers and keeps `lastAppliedSequence` truthful.
- **Seed only borrowed entities and their borrowed dependencies.** An
  edge/annotation created by an in-log `edge-created`/`annotation-created` is
  native — already added; re-seeding trips the already-present guard. A
  transitive dependency (an edge's endpoint node, an annotation's target edge)
  that is already present (native, or seeded by an earlier citation, or seeded
  earlier in the same closure) must be skipped via the `getX(…) === undefined`
  guard.
- **Resolve transitive dependencies in FK-dependency order.** A cited edge
  needs its endpoint node(s)/annotation(s) present before `addEdge`; a cited
  annotation needs its target node/edge present before `addAnnotation`; a
  target edge needs *its* endpoints first. Seed dependencies-first
  (Decision D2).
- **Resolve from the global `edges` / `annotations` / `nodes` tables by id**,
  not by joining any source session's log (predecessor D2). The global rows are
  canonical; their columns *are* the `addEdge` / `addAnnotation` / `addNode`
  seeds. Batched `WHERE id = ANY($1)` per kind.
- **Loud, not silent, on an unresolvable id.** For a directly-**cited** entity
  absent from its global table, omit it (as the node loader does) so the
  existing `handleEntityIncluded` `ReplayError` fires. For an unresolvable
  **transitive dependency** (a should-never-happen referential-integrity
  violation with *no* downstream guard to catch it), the loader throws a clear
  error rather than seeding a dangling edge/annotation (Decision D4).
- **Pure / DB split preserved.** The "which ids are borrowed + which deps they
  pull in" decision and the seed step stay pure in the projection layer
  (testable without a DB per ADR 0022); the batched `SELECT`s stay in
  `apps/server/src/events/`.
- **Call sites unchanged.** The 11 full-log projection sites the predecessor
  wired call the generalized loader by the same name/shape (a `Map`/structure
  keyed by entity id). Generalizing the resolve must not require touching those
  sites beyond, at most, a rename — and the node-only behavior must stay
  byte-identical (the predecessor's tests still pass).

## Acceptance criteria

Referencing ADR 0022 (no throwaway verifications) — every claim below lands as
a committed test, no ad-hoc probes.

1. **Generalized collect (pure layer).** A pure collector in the projection
   layer returns the borrowed ids per kind — node/edge/annotation referenced by
   an `entity-included(<kind>)` event with no earlier in-log
   `<kind>-created`. Native (in-log-created) entities are excluded. The
   predecessor's `collectBorrowedNodeIds` behavior is preserved (kept, or
   re-expressed so its existing node cases still hold).
2. **Generalized seed (pure layer).** `projectFromLog` / `projectAtPosition`
   accept the generalized pre-resolved `borrowed` structure and, immediately
   before applying an `entity-included(edge|annotation)` event, seed the cited
   entity's full transitive closure in FK-dependency order (endpoint
   nodes/annotations and target node/edge first, the cited entity last), each
   via the matching `addNode`/`addEdge`/`addAnnotation` shape guarded by
   `getX(…) === undefined`. Touches no sequence numbers. Omitting `borrowed`
   preserves today's throw exactly.
3. **Generalized resolve (DB layer).** An async loader in
   [`apps/server/src/events/`](../../../apps/server/src/events) (extending or
   superseding `loadBorrowedNodes`) collects borrowed ids per kind, batch-selects
   the global `edges` / `annotations` / `nodes` rows, walks the transitive
   closure to a fixpoint (an edge's endpoints, an annotation's target, that
   target edge's endpoints — until no new ids), and returns the structure keyed
   by entity id with each entity's dependency ids recorded for the seed step. A
   log with nothing borrowed runs no query.
4. **Rendering + write/broadcast/cache paths.** The 11 already-wired full-log
   projection sites (operate-console catch-up, both replay routes, the seven
   write handlers, the proposal-status broadcast, and the projection cache —
   per [xsession_inclusion_render_loader.md](xsession_inclusion_render_loader.md)
   criterion 2-3) resolve borrowed **edges/annotations** through the generalized
   loader with no call-site change beyond the loader name; a destination session
   that has cited a foreign edge/annotation projects it instead of 500-ing.
5. **Vitest** (pure layer, memory shim per ADR 0022): the collector
   distinguishes native vs. borrowed per kind; `projectFromLog` with a borrowed
   structure projects a destination log containing `entity-included(edge)` whose
   edge has two **borrowed** endpoint nodes — both nodes and the edge are present
   with correct shape after the citation, none before; an annotation cited with a
   **borrowed target edge** seeds the target edge (and its endpoints) before the
   annotation; an edge with an **annotation endpoint** (polymorphic) resolves the
   annotation dependency; `projectAtPosition` seeds the closure only once the
   citation position is reached; an empty/omitted borrowed structure reproduces
   the existing `ReplayError`; a missing transitive dependency throws the loader's
   integrity error (criterion 7's loud rule).
6. **Cucumber + pglite** (system seam, real schema per ADR 0022): a scenario
   seeding (directly, mirroring the predecessor's cross-session setup) a global
   `edges` row with two nodes, a `session_edges` grant in session B, and an
   `entity-included(edge)` event in B's log; then projecting B at the
   `GET /sessions/:id/state` seam returns B's projection **with** the borrowed
   edge and both endpoint nodes — no `ReplayError`. A second scenario does the
   same for an `annotation` cited with its target. This pins the
   cross-protocol/replay behavior the backend/WS test policy requires.
7. **Gates** (per [tasks/refinements/README.md](../README.md) and the global
   build-before-commit rule): `pnpm --filter @a-conversa/server run build`
   succeeds; `pnpm run test:smoke` (Vitest) green with the new cases;
   `pnpm run test:behavior:smoke` (Cucumber) green with the new scenarios;
   no regression in the existing projection / replay / handler / borrowed-node
   suites. Task-completion ritual: `complete 100` on the `.tji` task, `## Status`
   block appended here, `tj3 project.tjp 2>&1 | grep -iE "error|fatal"` silent.

**Playwright (e2e) — DEFERRED because the surface is not yet reachable.** No
route renders a borrowed edge/annotation on a canvas and no UI affordance cites
one: (a) there is no "include an existing entity" UI affordance for any kind
(citation is driven only at the HTTP seam, per `sp_e2e` D2); and (b) the
client canvas does not render *any* borrowed entity yet — `projectNodes` /
`applySnapshot` handle only `*-created` events and discard the server
projection, the exact gap the node-only follow-up
`moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render`
exists to close. The unit/component coverage that stands in for now is criteria
5-6 above (server projection is correct and pinned at the `GET
/sessions/:id/state` seam). The e2e is repaid by the named follow-up below,
whose refinement scopes the Playwright spec.

**Deferred follow-up** (closer registers in the WBS under milestone
`m_solo_prep` / M13):

- `moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render_edge_annotation`
  (~1.5d) — extend the destination operate-console canvas to render borrowed
  **edges and annotations** (and their endpoint nodes), seeding their wording /
  endpoint content into the client projection from the WS slice-replay (the same
  delivery gap the node task solves), and land the **Playwright spec** asserting
  a cross-session cited edge/annotation renders on the destination canvas.
  `depends` on
  `moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render`
  (the node-canvas seam it extends) **and** this task (the server loader it
  consumes). Not yet reachable until the node-canvas seam + a citation affordance
  exist; this task's server projection makes the borrowed edge/annotation present
  for that client work to render.

## Decisions

- **D1 — Generalize, do not fork.** Extend the predecessor's
  collect → resolve → seed seam to cover all three entity kinds rather than
  adding a parallel edge/annotation loader. The predecessor deliberately built
  the seam "to extend to those kinds directly" (its D5). One generalized
  loader keeps the 11 call sites unchanged, keeps the no-synthetic-sequence
  seed invariant (its D1) in one place, and avoids two divergent
  resolve/omit/throw policies. *Rejected:* a separate `loadBorrowedEdges` /
  `loadBorrowedAnnotations` pair — would re-wire every call site and duplicate
  the closure-walk and the loud-on-unresolvable logic.

- **D2 — Resolve the transitive closure to a fixpoint; seed
  dependencies-first.** A cited edge/annotation is not self-contained: an edge
  needs its endpoint node(s)/annotation(s), an annotation needs its target
  node/edge, and a target edge needs its own endpoints. These transitive deps
  carry **no** `entity-included` event of their own, so the collector cannot
  see them — the *resolver* must discover them by reading the cited entity's
  global row and following its FK columns, iterating until no new ids appear
  (the FK graph is acyclic — every row references earlier-created rows — so the
  fixpoint terminates). Seed dependencies-first so the closure is
  FK-consistent. The cleanest implementation is a **recursive, guarded,
  post-order seed**: to seed an entity, first recursively seed each of its
  dependency ids (skipping any already in the projection via `getX === undefined`),
  then add the entity itself. Post-order DFS yields a valid topological order
  automatically and the guard dedups shared dependencies — no explicit
  `created_at` sort needed. *Rejected:* a flat `created_at`-ordered seed list —
  works in the common case but relies on creation-time monotonicity as a proxy
  for FK order and is fragile on ties; the recursive guard is exact. *Rejected:*
  seeding only the cited entity and letting the canvas tolerate dangling
  endpoints — leaves the edge visually unconnected and contradicts "renders it
  correctly connected."

- **D3 — Seed order is enforced by the loader, not relied upon from the
  projection.** `addEdge` / `addAnnotation` index by endpoint id but do **not**
  verify the endpoint is present, so the projection would *accept* an
  out-of-order seed silently. The loader's post-order seed (D2) is therefore the
  sole guarantor of FK-consistent storage; the tests (criterion 5) assert the
  endpoints are present *before* the edge across the citation boundary, pinning
  the order observably rather than trusting an unchecked mutation. *Rejected:*
  adding FK presence-checks to `addEdge`/`addAnnotation` — widens a hot-path
  mutation for a load-once concern and would break the native-creation path,
  where an edge legitimately references a node added an event earlier.

- **D4 — Omit on unresolvable *cited* entity (parity with the node loader);
  throw on unresolvable *transitive* dependency.** A directly-cited entity
  missing from its global table is left out of the resolved structure, so the
  existing `handleEntityIncluded` `ReplayError` fires at the citation — exactly
  the node loader's "loud, not silent" behavior, preserved unchanged. But a
  transitive dependency (an edge's endpoint, an annotation's target) has **no**
  `entity-included` event and therefore **no** downstream guard; an unresolvable
  one would otherwise produce a silently dangling edge/annotation. The loader
  throws a clear referential-integrity error for that case. This asymmetry keeps
  the node path byte-identical while closing the only gap the generalization
  newly opens. *Rejected:* throw on every unresolvable id (changes the shipped
  node-omit behavior); *rejected:* omit transitive deps too (reintroduces silent
  dropping the predecessor's design explicitly forbids).

- **D5 — Scope to the server-side projection loader; defer client-canvas
  rendering.** This task makes the destination *projection* contain the borrowed
  edge/annotation. Rendering it on an operator's canvas is blocked by the same
  client gap that blocks borrowed *nodes* (`projectNodes`/`applySnapshot` ignore
  `entity-included` and discard the server projection), which the node-only task
  `xsession_inclusion_destination_canvas_render` exists to fix. Edge/annotation
  canvas rendering extends that client seam and adds endpoint-node delivery, so
  it is a distinct follow-up (named under Acceptance criteria), matching the
  node-vs-edge/annotation split used elsewhere in the WBS (e.g.
  `aud_annotation_rendering` vs `aud_annotation_rendering_edges`). *Rejected:*
  folding client edge/annotation rendering into this task — it is unreachable
  until the node-canvas seam lands, and bundling backend + client + Playwright
  here would blow the 1d budget and couple a backend loader to client-render
  work it does not need.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-15.

- Generalized `BorrowedNode` → `BorrowedEntities` / `BorrowedEdge` / `BorrowedAnnotation` types and `collectBorrowedEntityIds` (per-kind collect, native-vs-borrowed discrimination) in `apps/server/src/projection/replay.ts`.
- Renamed `events/borrowed-nodes.ts` → `apps/server/src/events/borrowed-entities.ts`; new `loadBorrowedEntities` does batched `SELECT … WHERE id = ANY($1)` per kind, transitive-closure fixpoint walk, and throws on unresolvable transitive deps (D4).
- Implemented recursive guarded post-order `seedBorrowedEntityForEvent` in `apps/server/src/projection/replay.ts` — seeds dependencies-first in FK order (D2/D3), touches no sequence numbers (D1).
- Threaded generalized loader through `apps/server/src/projection/at-position.ts` and `apps/server/src/projection/cache.ts` (`BorrowedEntityLoader`).
- Updated 9 call sites (rename-only): `apps/server/src/replay/routes.ts` + `apps/server/src/ws/broadcast/proposal-status.ts` + 7 ws handlers (`catch-up`, `commit`, `meta-disagreement`, `propose`, `snapshot`, `vote`, `withdraw-agreement`, `withdraw`).
- Vitest: `apps/server/src/events/borrowed-entities.test.ts` (borrowed-edge closure, annotation→edge closure, omit/empty); `apps/server/src/projection/replay.test.ts` (`collectBorrowedEntityIds` per-kind, edge w/ 2 borrowed endpoint nodes, annotation w/ borrowed target edge, polymorphic annotation endpoint, unresolvable-transitive-dep throws); `apps/server/src/projection/at-position.test.ts` (borrowed-edge closure seeded only at citation position).
- Cucumber: `tests/behavior/backend/get-session-state.feature` + `tests/behavior/steps/backend-get-session-state.steps.ts` — two new scenarios: borrowed edge renders with both endpoint nodes; borrowed annotation renders with its target.
