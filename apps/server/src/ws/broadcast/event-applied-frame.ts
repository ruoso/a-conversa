// Shared `event-applied` frame builder — the single seam where the WS
// egress attaches the optional borrowed-entity closure sidecar to a
// client-facing `event-applied` envelope. Generalized from nodes-only to
// the full node/edge/annotation FK closure.
//
// Refinements: tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md
//              (node task, Decision D1) and
//              tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render_edge_annotation.md
//              (Decision D1)
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md
//
// **Why this exists.** Both client-facing egress paths emit the
// identical `{ type: 'event-applied', id, payload: { event } }` frame:
// the live broadcast (`broadcast/event-applied.ts`) and the catch-up
// slice replay (`handlers/catch-up.ts`). When the appended event is an
// `entity-included` citation of a node / edge / annotation borrowed from
// another session, the canonical event carries no wording / role /
// content / endpoints — the moderator client renders from the WS log and
// so cannot resolve it. This helper is the one place that, given the
// pre-resolved borrowed-entity closure for the frame's context, walks the
// cited entity's FK closure and attaches the minimal resolved content as
// the optional `borrowedEntities` sidecar (per the wire schema in
// `packages/shared-types/src/ws-envelope.ts`). Sharing it keeps the two
// egress paths byte-for-byte consistent.
//
// **Pure over its inputs.** The borrowed closure is resolved by the
// caller (`loadBorrowedEntities`, which internally uses
// `collectBorrowedEntityIds` to decide which `entity-included` ids are
// borrowed vs. native). A native inclusion — one whose id has a local
// `node-created` and is therefore absent from the closure — gets no
// sidecar; a borrowed one gets the hydrated content; every
// non-`entity-included` frame is left untouched. The classification
// (`kind`) is `null`: the global `nodes` row carries no classification,
// matching the server projection's borrowed-node seed (Decision D5).

import { randomUUID } from 'node:crypto';

import type {
  Event,
  EventAppliedBorrowedAnnotation,
  EventAppliedBorrowedEdge,
  EventAppliedBorrowedEntities,
  EventAppliedBorrowedNode,
  WsEnvelope,
} from '@a-conversa/shared-types';

import type { BorrowedEntities } from '../../projection/replay.js';

/**
 * Accumulator for the borrowed-entity closure collected for a single
 * `entity-included` frame — the cited entity plus every borrowed member
 * of its FK closure the client renderers need. Per-kind maps keep the
 * walk dedup'd; serialized to the wire `borrowedEntities` arrays below.
 */
interface ClosureAccumulator {
  readonly nodes: Map<string, EventAppliedBorrowedNode>;
  readonly edges: Map<string, EventAppliedBorrowedEdge>;
  readonly annotations: Map<string, EventAppliedBorrowedAnnotation>;
}

/**
 * Walk the borrowed-entity FK closure reachable from the cited entity
 * `(kind, id)` within `borrowed` (the log-wide closure resolved by
 * `loadBorrowedEntities`), collecting every borrowed member into `acc`.
 *
 * Each step only follows ids that are actually *borrowed* (present in the
 * relevant `borrowed.*` map): a native endpoint/target has a local
 * `*-created` and renders from the log on its own, so it is not carried
 * on the wire. The closure is acyclic (every row references
 * earlier-created rows), and the `acc.*.has(id)` guard dedups shared
 * dependencies, so the recursion terminates.
 */
function collectClosure(
  borrowed: BorrowedEntities,
  kind: 'node' | 'edge' | 'annotation',
  entityId: string,
  acc: ClosureAccumulator,
): void {
  if (kind === 'node') {
    if (acc.nodes.has(entityId)) return;
    const node = borrowed.nodes.get(entityId);
    if (node === undefined) return;
    // Classification follows the global row / server seed (today `null`);
    // the destination does not replay the source's classification commits
    // (Decision D5 / D7).
    acc.nodes.set(entityId, { id: node.id, wording: node.wording, kind: null });
    return;
  }
  if (kind === 'edge') {
    if (acc.edges.has(entityId)) return;
    const edge = borrowed.edges.get(entityId);
    if (edge === undefined) return;
    acc.edges.set(entityId, {
      id: edge.id,
      role: edge.role,
      sourceNodeId: edge.sourceNodeId,
      sourceAnnotationId: edge.sourceAnnotationId,
      targetNodeId: edge.targetNodeId,
      targetAnnotationId: edge.targetAnnotationId,
    });
    if (edge.sourceNodeId !== null) collectClosure(borrowed, 'node', edge.sourceNodeId, acc);
    if (edge.targetNodeId !== null) collectClosure(borrowed, 'node', edge.targetNodeId, acc);
    if (edge.sourceAnnotationId !== null)
      collectClosure(borrowed, 'annotation', edge.sourceAnnotationId, acc);
    if (edge.targetAnnotationId !== null)
      collectClosure(borrowed, 'annotation', edge.targetAnnotationId, acc);
    return;
  }
  // annotation
  if (acc.annotations.has(entityId)) return;
  const annotation = borrowed.annotations.get(entityId);
  if (annotation === undefined) return;
  acc.annotations.set(entityId, {
    id: annotation.id,
    kind: annotation.kind,
    content: annotation.content,
    targetNodeId: annotation.targetNodeId,
    targetEdgeId: annotation.targetEdgeId,
  });
  if (annotation.targetNodeId !== null)
    collectClosure(borrowed, 'node', annotation.targetNodeId, acc);
  if (annotation.targetEdgeId !== null)
    collectClosure(borrowed, 'edge', annotation.targetEdgeId, acc);
}

/**
 * Build the canonical `event-applied` frame for `event`, attaching the
 * resolved `borrowedEntities` closure sidecar when `event` is an
 * `entity-included` citation of a node / edge / annotation present in the
 * `borrowed` closure (i.e. a borrowed cross-session entity). The sidecar
 * carries the cited entity AND every borrowed member of its FK closure
 * the client renderers need (an edge's borrowed endpoint nodes, an
 * annotation's borrowed target node/edge and that edge's endpoints).
 * Returns a frame with a freshly-minted server envelope `id`.
 *
 * `borrowed` is the closure resolved via `loadBorrowedEntities` over the
 * frame's context (the live event, or the catch-up slice). Omit it (or
 * pass a closure that lacks the cited id) to get the bare frame — the
 * back-compat default for every event that is not a borrowed-entity
 * inclusion. A native inclusion (id has a local `*-created`, so it is
 * absent from the closure) gets no sidecar.
 */
export function buildEventAppliedFrame(
  event: Event,
  borrowed?: BorrowedEntities,
): WsEnvelope<'event-applied'> {
  const id = randomUUID();
  if (borrowed !== undefined && event.kind === 'entity-included') {
    const acc: ClosureAccumulator = {
      nodes: new Map(),
      edges: new Map(),
      annotations: new Map(),
    };
    collectClosure(borrowed, event.payload.entity_kind, event.payload.entity_id, acc);
    if (acc.nodes.size > 0 || acc.edges.size > 0 || acc.annotations.size > 0) {
      const borrowedEntities: EventAppliedBorrowedEntities = {};
      if (acc.nodes.size > 0) borrowedEntities.nodes = Array.from(acc.nodes.values());
      if (acc.edges.size > 0) borrowedEntities.edges = Array.from(acc.edges.values());
      if (acc.annotations.size > 0)
        borrowedEntities.annotations = Array.from(acc.annotations.values());
      return { type: 'event-applied', id, payload: { event, borrowedEntities } };
    }
  }
  return { type: 'event-applied', id, payload: { event } };
}
