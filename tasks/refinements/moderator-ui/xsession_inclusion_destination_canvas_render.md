# Refinement: `moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render`

## TaskJuggler back-link

`task xsession_inclusion_destination_canvas_render` in
[tasks/30-moderator-ui.tji](../../30-moderator-ui.tji) (under
`task mod_graph_rendering`, line 395). Source-of-debt note recorded there
by the `xsession_inclusion_render_loader` closer (2026-06-15).

## Effort estimate

**1.5d** (from the `.tji` block). Touches one wire-schema field, two
server egress points, one client store slice, the moderator projector, and
lands Vitest + Cucumber + Playwright coverage.

## Inherited dependencies

- `!mod_node_rendering` (sibling, **settled** — done) —
  [tasks/refinements/moderator-ui/mod_node_rendering.md](mod_node_rendering.md).
  Built `StatementNode` (`apps/moderator/src/graph/StatementNode.tsx`),
  `StatementNodeData { wording: string; kind: StatementKind | null }`, and
  the pure projector `projectNodes(events, highlights?, facetStatusIndex?)`
  at `apps/moderator/src/graph/GraphCanvasPane.tsx:613`. `projectNodes`
  today handles `node-created` (emit), `proposal{classify-node}` (cache),
  and `commit` (flip `data.kind`); **every other event kind, including
  `entity-included`, is ignored.** This is the seam this task extends.
- `backend.cross_session_permissions.xsession_inclusion_render_loader`
  (**settled** — done 2026-06-15) —
  [tasks/refinements/backend/xsession_inclusion_render_loader.md](../backend/xsession_inclusion_render_loader.md).
  Proved the **server** projection renders borrowed nodes: added
  `collectBorrowedNodeIds`, `seedBorrowedNodeForEvent`, and the optional
  `borrowed` map argument on `projectFromLog` / `projectAtPosition`
  (`apps/server/src/projection/replay.ts`), plus
  `loadBorrowedNodes(executor, events)` resolving content from the global
  `nodes` table (`apps/server/src/events/borrowed-nodes.ts`). Its
  **criterion 6** — the Playwright "cited node renders on the destination
  canvas" assertion — was **deferred to this task** (verbatim quote under
  Acceptance criteria below).

**Pending dependency:** none — both predecessors are done.

## What this task is

When a destination session **cites** (borrows) a node from another public
session, the citation enters the destination's event log as a single
`entity-included` event carrying only `{ entity_kind, entity_id,
included_by, included_at }`
([packages/shared-types/src/events.ts:415-422](../../../packages/shared-types/src/events.ts))
— **no wording, no content.** The borrowed node's wording lives only in the
global `nodes` table. The `xsession_inclusion_render_loader` work made the
**server-side** projection correct (it resolves the global row and seeds
the node just-in-time), but the **moderator operate console renders
client-side** from the WS event log via `projectNodes`, which has no
`entity-included` case and no access to the borrowed wording. The cited
node therefore stays invisible on the destination canvas.

This task closes that client gap: deliver the borrowed node's content to
the moderator client over the WS stream and teach `projectNodes` to render
a borrowed node from an `entity-included` event. Scope is **cited *nodes*
only** — cited edges/annotations are the already-registered successor
`xsession_inclusion_destination_canvas_render_edge_annotation`
(tasks/30-moderator-ui.tji:401).

## Why it needs to be done

The cross-session citation feature (solo-prep / `m_solo_prep`, M13) is
end-to-end blank without it: a moderator who cites a node into the session
they are operating sees nothing on the canvas, even though the server holds
the correct projection and the join-table grant is durable. This is the
last hop that makes a cited node visible to a human operator, and it is the
task that **repays** the Playwright canvas-rendering debt deferred twice —
once by `sp_e2e` (which built the citation endpoints but could not assert
canvas render) and again by `xsession_inclusion_render_loader` criterion 6,
whose Status block points its deferred assertion here. The
edge/annotation successor (`..._edge_annotation`) depends on the node-canvas
seam this task establishes.

## Inputs / context

Real paths and line numbers (verified against the tree at refinement time):

**Client renderer (extend here):**
- `apps/moderator/src/graph/GraphCanvasPane.tsx:613` — `projectNodes(events, highlights?, facetStatusIndex?)`. The main loop (≈735–870) switches on event kind; add an `entity-included` arm. Consumed at `GraphCanvasPane.tsx:1399` via `projectNodes(events, diagnosticHighlights, facetStatusIndex)`.
- `apps/moderator/src/graph/StatementNode.tsx` — `StatementNode` + `StatementNodeData { wording; kind }`; the borrowed node renders through this same component (test ids `statement-node-<id>`, `statement-node-wording-<id>`).

**WS delivery (the wording-delivery seam):**
- `packages/shared-types/src/ws-envelope.ts` — `event-applied` frame payload is `{ event }` (schema region ≈881–885); the only existing "carry derived data" escape hatch on the wire is `snapshot-state`'s `projection: z.unknown()`.
- `apps/server/src/ws/broadcast/event-applied.ts:118-121` — live-broadcast egress: `const envelope = { type: 'event-applied', id, payload: { event } }`.
- `apps/server/src/ws/handlers/catch-up.ts:604-621` — **slice-replay** egress (Case 3, the default/common path): streams each historical event as `{ type: 'event-applied', payload: { event } }`. This is the path a freshly-opened destination console hits.
- `apps/server/src/ws/handlers/catch-up.ts:520-577` — snapshot-fallback (Case 2, gap > `WS_CATCHUP_MAX_EVENTS`, default 500): already calls `loadBorrowedEntities` (line 555) and ships a full `serializeProjectionForWire(projection)`, but the **client discards that projection** (see below).

**Client store (carry the wording):**
- `packages/shell/src/ws/client.ts:272-273` — `case 'snapshot-state'` → `applySnapshot(sessionId, sequence)`, **discarding `payload.projection`**.
- `packages/shell/src/ws/defaultStore.ts:98-147` — `applyEvent(event)` stores the raw `Event` in `session.events: Event[]` (sequence-dedup only); `applySnapshot` (≈149–160) only advances `lastAppliedSequence`.
- `packages/shell/src/ws/store-contract.ts:118` — `applyEvent: (event: Event) => boolean`.

**Server resolver (reuse, do not reinvent):**
- `apps/server/src/events/borrowed-nodes.ts` — `loadBorrowedNodes(executor, events): Promise<Map<id, BorrowedNode>>`.
- `apps/server/src/projection/replay.ts` — `collectBorrowedNodeIds(events): Set<string>` (a borrowed node id = referenced by `entity-included{node}` with no native `node-created` in this log).
- `apps/server/src/events/materialize.ts:81-89` — `materializeEntityRow` writes the global `nodes` row at creation (the canonical content `BorrowedNode` resolves from).

**Event type:** `packages/shared-types/src/events.ts:860-884,901-903` — `EventEnvelope<K>` / `Event` union; the canonical stored event has no slot for resolved content (by design).

## Constraints / requirements

1. **Do not mutate the canonical event log.** Mirror the server's D1
   decision in `xsession_inclusion_render_loader` (no synthetic
   sequence-bearing events). The borrowed wording is *resolved data*, not a
   log entry; it must travel as a sidecar, never as a forged `node-created`.
2. **Cover the two egress paths that carry events to the client renderer:**
   the live `event-applied` broadcast (console already open at citation
   time) and the catch-up **slice** replay (console opened after citation —
   the sp_e2e scenario). Both emit the identical `event-applied` frame
   shape, so share one hydration helper.
3. **The wire change is additive and optional** — the new sidecar field is
   `optional` on the `event-applied` payload schema so existing frames and
   existing clients validate unchanged (the `participant`/`audience`
   consumers that ignore it must not break).
4. **`projectNodes` stays pure and deterministic** over its inputs. The
   borrowed content arrives as an extra optional argument (the same pattern
   as the existing `facetStatusIndex` arg), defaulting to empty so every
   current call site and unit fixture is unaffected.
5. **A borrowed node renders through the existing `StatementNode`** with its
   wording and the same test ids; it receives a layout position the same
   way native nodes do (no special-case floating node).
6. **Classification (`kind`) for a borrowed node follows the global row /
   server seed** — the destination does not replay the source session's
   classification commits, so a borrowed node renders with whatever
   `loadBorrowedNodes` carries (today: `kind: null`). Pin the observed value
   with a test rather than asserting a specific classification.
7. **No source-visibility re-check at render time** — inclusion is a durable
   grant (server D3); the client renders any borrowed node the server
   hydrated for it.

## Acceptance criteria

Per **ADR 0022** (no throwaway verifications — every empirical check ships
as a committed test):

1. **Wire schema (Vitest).** `event-applied` payload in
   `packages/shared-types/src/ws-envelope.ts` gains an **optional** resolved
   borrowed-node sidecar (e.g. `borrowedNode?: { wording, kind, … }` — the
   minimal fields `StatementNodeData` needs). Vitest asserts: a frame
   without the field still parses; a frame with it parses and round-trips.
2. **Server hydration (Vitest, server pkg).** A shared helper builds the
   `event-applied` frame and, for an `entity-included` event with
   `entity_kind === 'node'` whose id is **borrowed** (per
   `collectBorrowedNodeIds`), attaches the content resolved via
   `loadBorrowedNodes`. Wired into both
   `apps/server/src/ws/broadcast/event-applied.ts` and the slice loop at
   `apps/server/src/ws/handlers/catch-up.ts:604-621`. Vitest: a native
   `entity-included` (id has a local `node-created`) gets **no** sidecar; a
   borrowed one gets the hydrated content; non-`entity-included` frames are
   untouched.
3. **Client carry (Vitest, shell pkg).** The store records the sidecar
   content in a per-session map keyed by `entity_id` when an `event-applied`
   frame carries it (alongside the existing `applyEvent`), exposed for the
   projector. Vitest: a frame with the sidecar populates the map; a frame
   without leaves it untouched; the raw `Event` is still stored verbatim in
   `session.events`.
4. **Projector (Vitest, moderator pkg).** `projectNodes` gains an optional
   borrowed-content argument and an `entity-included{node}` arm: with the id
   present in the borrowed map it emits a `StatementNode` (wording from the
   sidecar, `kind` per requirement 6); with the map empty it emits nothing
   for that event (back-compat); native `node-created` rendering is
   unchanged. `GraphCanvasPane` threads the store's borrowed map into the
   `projectNodes` call at line 1399.
5. **Cucumber + pglite (system seam, ADR 0022).** A scenario crossing the WS
   protocol boundary: a destination session citing a foreign public node,
   when caught up via the **slice** path, emits an `event-applied` frame for
   the `entity-included` event whose payload carries the hydrated
   borrowed-node content. This pins the wire-observable behavior the
   backend/WS test policy requires (the way `ws_withdraw_proposal_message`
   pinned its broadcast shape). Add to the destination-session catch-up
   feature alongside the existing borrowed-node coverage.
6. **Playwright e2e (repays `xsession_inclusion_render_loader` criterion 6
   and the `sp_e2e` deferred canvas debt).** The e2e is **in scope and
   reachable** — `sp_e2e` already built the citation endpoints. Verbatim
   from the predecessor (criterion 6):
   > "a spec that creates a source session, builds a node, makes the session
   > public, cites the node into a destination session (driving the
   > endpoints at the seam, per `sp_e2e` D2), opens the **destination**
   > operate console, and asserts the cited node **renders on the canvas**."

   The spec asserts the `statement-node-<id>` / `statement-node-wording-<id>`
   elements for the borrowed node are present on the destination canvas.
   This is **not** a deferred-e2e case: the surface is reachable today.
7. **Gates + ritual** (per [tasks/refinements/README.md](../README.md) and
   the build-before-commit rule): `pnpm run check` and the relevant package
   builds (`pnpm -F @a-conversa/moderator build`,
   `pnpm --filter @a-conversa/server run build`) succeed; `pnpm run
   test:smoke` (Vitest) green with the new cases; `pnpm run
   test:behavior:smoke` (Cucumber) green with the new scenario; `make test`
   (Playwright) green; no regression in projection / catch-up / store
   suites. Closer ritual: `complete 100` on the `.tji` task, `## Status`
   block appended here, `tj3 project.tjp 2>&1 | grep -iE "error|fatal"`
   silent.

## Decisions

- **D1 — Deliver borrowed-node content as an optional sidecar on the
  client-facing `event-applied` frame, hydrated at the WS egress; do *not*
  mutate the canonical event and do *not* make the client consume the
  snapshot projection.** Both the live broadcast
  (`broadcast/event-applied.ts:118-121`) and the catch-up slice replay
  (`catch-up.ts:604-621`) already emit the identical `{ type:
  'event-applied', payload: { event } }` frame and are where the server can
  resolve the borrowed row (executor in scope). Attaching the resolved
  content there — to the *frame*, not the stored event — gives the client
  the wording over the same channel that carries the `entity-included`
  event, satisfying the source note's "deliver borrowed-node wording through
  the WS catch-up slice-replay or a side-channel." This mirrors the server's
  own `xsession_inclusion_render_loader` D1 (resolved data is a side map,
  not a synthetic log entry). *Rejected — make the client consume the
  `snapshot-state` projection:* that path (Case 2) only fires for >500-event
  gaps and the client discards the projection for **native** nodes too, so
  it covers neither the common slice/live paths nor the e2e; fixing it would
  be a larger, separate "client consumes server projection" change with no
  bearing on the cited-node debt (see D3). *Rejected — a separate
  `entity-included-hydrated` frame kind:* widens the closed envelope
  discriminator and forces a second client reducer for what is one optional
  field on an existing frame.

- **D2 — Carry the sidecar in a parallel per-session map in the client
  store, keyed by `entity_id`, and pass it into `projectNodes` as a new
  optional argument.** This keeps the canonical `Event` type
  (`packages/shared-types/src/events.ts`) and the `session.events` array
  clean, and matches the existing `projectNodes(events, highlights?,
  facetStatusIndex?)` shape — the projector already takes derived-index
  side-channels. *Rejected — attach the resolved content onto the stored
  `Event` object (a client-only `_borrowed` field):* pollutes the shared
  wire type with a non-canonical field and breaks the "events array holds
  raw events verbatim" invariant the store relies on for sequence-dedup.

- **D3 — Scope to the live-broadcast + catch-up *slice* paths; treat the
  >500-event snapshot-fallback path as out of scope (pre-existing, not a
  regression).** On the snapshot path the client already discards the full
  projection — **native** nodes from before the snapshot boundary don't
  render either — so borrowed-node rendering on a >500-event catch-up is one
  facet of an existing, broader client limitation, not something this task
  introduced or should bear. The sp_e2e citation flow produces a small
  destination log → slice path, which this task covers. *Rejected — fix the
  snapshot path here:* it requires the client to consume `serializeProjection`
  output (a distinct architectural change) and is unrelated to the cited-node
  debt; folding it in would balloon a 1.5d task. (Surfaced in the return
  summary for the parking lot rather than encoded as a WBS task, since
  whether the client should ever consume the snapshot projection is a
  design call, not mechanical work.)

- **D4 — Nodes only; edges and annotations are the already-registered
  successor.** `xsession_inclusion_destination_canvas_render_edge_annotation`
  (tasks/30-moderator-ui.tji:401) already exists, depends on this task, and
  inherits the edge/annotation canvas debt. Citing an edge needs its two
  endpoint nodes hydrated first and an annotation its target — a transitive
  FK-ordered concern the server side split out the same way (backend D5).
  This task builds the node hydration seam those extend. *Rejected — do all
  three kinds now:* duplicates the backend's deliberate node-vs-edge/annotation
  split and over-runs the 1.5d budget.

- **D5 — A borrowed node renders with whatever content `loadBorrowedNodes`
  resolves from the global row, including `kind: null` when the destination
  has no classification; pin it with a test, not an asserted classification.**
  The destination does not replay the source session's classification
  commits, so re-deriving a `kind` client-side would invent state. Rendering
  the resolved wording with the row's `kind` is faithful to the server
  projection and keeps client and server in agreement. *Rejected — re-run
  classification inference on the destination:* fabricates facet state the
  destination never received and would diverge from `GET /sessions/:id/state`.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-16.

- `packages/shared-types/src/ws-envelope.ts` (+`.test.ts`) — added optional `borrowedNode` sidecar field on `event-applied` payload; 4 new Vitest assertions (round-trip, frame-without-field still parses).
- `apps/server/src/ws/broadcast/event-applied-frame.ts` (+`.test.ts`) — shared `buildEventAppliedFrame(event, borrowed?)` helper hydrating the sidecar from `loadBorrowedNodes` output; 6 Vitest cases (native entity-included gets no sidecar; borrowed gets hydrated content; non-entity-included untouched).
- `apps/server/src/ws/broadcast/event-applied.ts`, `bus.ts`, `handlers/catch-up.ts`, `sessions/routes.ts` — wired the helper into both live-broadcast egress and catch-up slice-replay egress; `loadBorrowedEntities` post-commit step drives `buildEventAppliedFrame`.
- `packages/shell/src/ws/store-contract.ts`, `defaultStore.ts` (+`.test.ts`), `client.ts` — per-session `borrowedNodeContent` side map carry; 3 new Vitest assertions (map populated from sidecar; map untouched on frame-without-sidecar; raw event stored verbatim).
- `apps/moderator/src/graph/GraphCanvasPane.tsx` (+`.test.tsx`) — `projectNodes` gains optional `borrowedNodeContent` arg and `entity-included{node}` arm rendering borrowed content as `StatementNode`; store selector threaded at call site (line 1399); 5 new Vitest cases.
- `apps/moderator/src/layout/CaptureTargetChip.test.tsx`, `apps/participant/src/proposals/useNewProposalArrival.test.ts` — fixture field adds for new required slice field; test infra fix in `apps/server/src/test-support/concurrent-write-pool.ts` and `apps/server/src/sessions/routes.test.ts` to recognize borrowed-entity SELECTs.
- `tests/behavior/backend/ws-catch-up.feature` (+steps) — new Cucumber scenario: destination session catch-up slice hydrates the cited node's borrowed content.
- `tests/e2e/solo-prep-flow.spec.ts` — extended to open destination operate console and assert `statement-node-<id>` / `statement-node-wording-<id>` on the destination canvas (repays `xsession_inclusion_render_loader` criterion 6 deferred assertion).
