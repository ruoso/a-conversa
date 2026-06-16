// `loadBorrowedEntities` — the read-side DB step of the cross-session
// cited-entity rendering loader.
//
// Refinement: tasks/refinements/backend/xsession_inclusion_edge_annotation_render_loader.md
//             (generalizing tasks/refinements/backend/xsession_inclusion_render_loader.md)
// TaskJuggler: backend.cross_session_permissions.xsession_inclusion_edge_annotation_render_loader
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md
//
// **Why this exists.** When a destination session cites a node / edge /
// annotation created in another session, its log carries an
// `entity-included(<kind> …)` event but no `<kind>-created` for that
// entity — so `projectFromLog` / `projectAtPosition` would throw in
// `handleEntityIncluded`. This loader resolves the missing content so the
// projection fold can seed it just-in-time at the citation point
// (Decision D1).
//
// **Pure / DB split** (refinement Constraints). The "which ids are
// borrowed" decision and the recursive guarded seed step are pure and
// live in the projection layer (`collectBorrowedEntityIds` /
// `seedBorrowedEntityForEvent` in `../projection/replay.ts`), keeping the
// fold testable without a database. This module owns only the batched
// `SELECT`s against the global `nodes` / `edges` / `annotations` tables
// and the transitive-closure walk, sitting next to the other event reads
// (`read.ts`, `materialize.ts`).
//
// **Transitive closure to a fixpoint** (Decision D2). A directly-cited
// edge/annotation is not self-contained: an edge needs its endpoint
// node(s)/annotation(s); an annotation needs its target node/edge; a
// target edge needs its own endpoints. These transitive dependencies
// carry no `entity-included` event, so the pure collector cannot see them
// — the resolver discovers them by reading the cited entity's global row
// and following its FK columns, iterating until no new ids appear. The FK
// graph is acyclic (every row references earlier-created rows), so the
// fixpoint terminates.
//
// **Resolve by id, not by joining the source log** (Decision D2 of the
// predecessor). The global rows (`migrations/0004_nodes.sql`,
// `0005_edges.sql` + `0017_edges_polymorphic_endpoints.sql`,
// `0006_annotations.sql`) are canonical — their columns *are* the
// `addNode` / `addEdge` / `addAnnotation` seeds. Batched
// `WHERE id = ANY($1)` per kind is simpler and cheaper than
// reconstructing each source session's log.
//
// **Loud, not silent, on an unresolvable id** (Decision D4). A
// *directly-cited* entity absent from its global table is simply omitted
// from the returned closure; the projection fold then leaves it unseeded
// and the existing `handleEntityIncluded` `ReplayError` fires — surfacing
// the gap rather than dropping the citation (parity with the node
// loader). An unresolvable *transitive* dependency has no such downstream
// guard; the seed step throws a referential-integrity error rather than
// seed a dangling edge/annotation (enforced in the pure layer).

import type { Event } from '@a-conversa/shared-types';

import {
  collectBorrowedEntityIds,
  type BorrowedAnnotation,
  type BorrowedEdge,
  type BorrowedEntities,
  type BorrowedNode,
} from '../projection/replay.js';

import type { SessionEventReadExecutor } from './read.js';

/**
 * Snake-case row shape from the global `nodes` table. The four columns
 * map exactly onto a `BorrowedNode` (the `addNode` seed shape).
 * `created_at` surfaces as a `Date` (pg) or an ISO string (pglite) —
 * normalized to ISO-8601 below, mirroring `rowToEvent`.
 */
interface NodeRow extends Record<string, unknown> {
  readonly id: string;
  readonly wording: string;
  readonly created_by: string;
  readonly created_at: Date | string;
}

/**
 * Snake-case row shape from the global `edges` table after the
 * polymorphic-endpoint widening (`0017_edges_polymorphic_endpoints.sql`).
 * Each source/target slot is a nullable node-ref XOR annotation-ref; the
 * non-null slots are the edge's transitive dependencies.
 */
interface EdgeRow extends Record<string, unknown> {
  readonly id: string;
  readonly role: string;
  readonly source_node_id: string | null;
  readonly source_annotation_id: string | null;
  readonly target_node_id: string | null;
  readonly target_annotation_id: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
}

/**
 * Snake-case row shape from the global `annotations` table. The target is
 * a nullable node-ref XOR edge-ref (the XOR CHECK in
 * `0006_annotations.sql`); the non-null slot is the annotation's
 * transitive dependency.
 */
interface AnnotationRow extends Record<string, unknown> {
  readonly id: string;
  readonly kind: string;
  readonly content: string;
  readonly target_node_id: string | null;
  readonly target_edge_id: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function drain(set: Set<string>): string[] {
  const ids = Array.from(set);
  set.clear();
  return ids;
}

/**
 * Resolve the content of every node/edge/annotation a log *borrows* from
 * another session (per `collectBorrowedEntityIds`) plus the full
 * transitive closure of their dependencies, keyed by entity id per kind,
 * ready to hand to `projectFromLog` / `projectAtPosition` as their
 * `borrowed` argument.
 *
 * A log with nothing borrowed (the common single-session case) runs no
 * query and returns an empty closure.
 *
 * The executor is the same structural `query<TRow>(text, params?)`
 * surface the other event reads use — a `pg.Pool`, a transaction-bound
 * client, or a pglite adapter.
 */
export async function loadBorrowedEntities(
  executor: SessionEventReadExecutor,
  events: readonly Event[],
): Promise<BorrowedEntities> {
  const cited = collectBorrowedEntityIds(events);
  const nodes = new Map<string, BorrowedNode>();
  const edges = new Map<string, BorrowedEdge>();
  const annotations = new Map<string, BorrowedAnnotation>();

  if (cited.nodes.size === 0 && cited.edges.size === 0 && cited.annotations.size === 0) {
    return { nodes, edges, annotations };
  }

  // Per-kind worklists of ids still to resolve. Seeded from the
  // directly-cited ids; grown as edge/annotation rows reveal their FK
  // dependencies. A dependency is only enqueued if it is not already
  // resolved (the `!map.has(id)` guard), so the loop converges.
  const pendingNodes = new Set<string>(cited.nodes);
  const pendingEdges = new Set<string>(cited.edges);
  const pendingAnnotations = new Set<string>(cited.annotations);

  const enqueueNode = (id: string | null): void => {
    if (id !== null && !nodes.has(id)) pendingNodes.add(id);
  };
  const enqueueEdge = (id: string | null): void => {
    if (id !== null && !edges.has(id)) pendingEdges.add(id);
  };
  const enqueueAnnotation = (id: string | null): void => {
    if (id !== null && !annotations.has(id)) pendingAnnotations.add(id);
  };

  // Fixpoint: drain the worklists round by round until no kind has any
  // pending id left. Edges and annotations are resolved before nodes so a
  // freshly-discovered endpoint/target is enqueued in the same round it
  // surfaces; the acyclic FK graph guarantees termination.
  while (pendingEdges.size > 0 || pendingAnnotations.size > 0 || pendingNodes.size > 0) {
    const edgeBatch = drain(pendingEdges);
    const annotationBatch = drain(pendingAnnotations);
    const nodeBatch = drain(pendingNodes);

    if (edgeBatch.length > 0) {
      const result = await executor.query<EdgeRow>(
        `SELECT id, role, source_node_id, source_annotation_id,
                target_node_id, target_annotation_id, created_by, created_at
         FROM edges
         WHERE id = ANY($1)`,
        [edgeBatch],
      );
      for (const row of result.rows) {
        if (edges.has(row.id)) continue;
        edges.set(row.id, {
          id: row.id,
          role: row.role as BorrowedEdge['role'],
          sourceNodeId: row.source_node_id,
          sourceAnnotationId: row.source_annotation_id,
          targetNodeId: row.target_node_id,
          targetAnnotationId: row.target_annotation_id,
          createdBy: row.created_by,
          createdAt: toIso(row.created_at),
        });
        enqueueNode(row.source_node_id);
        enqueueNode(row.target_node_id);
        enqueueAnnotation(row.source_annotation_id);
        enqueueAnnotation(row.target_annotation_id);
      }
    }

    if (annotationBatch.length > 0) {
      const result = await executor.query<AnnotationRow>(
        `SELECT id, kind, content, target_node_id, target_edge_id, created_by, created_at
         FROM annotations
         WHERE id = ANY($1)`,
        [annotationBatch],
      );
      for (const row of result.rows) {
        if (annotations.has(row.id)) continue;
        annotations.set(row.id, {
          id: row.id,
          kind: row.kind as BorrowedAnnotation['kind'],
          content: row.content,
          targetNodeId: row.target_node_id,
          targetEdgeId: row.target_edge_id,
          createdBy: row.created_by,
          createdAt: toIso(row.created_at),
        });
        enqueueNode(row.target_node_id);
        enqueueEdge(row.target_edge_id);
      }
    }

    if (nodeBatch.length > 0) {
      const result = await executor.query<NodeRow>(
        `SELECT id, wording, created_by, created_at
         FROM nodes
         WHERE id = ANY($1)`,
        [nodeBatch],
      );
      for (const row of result.rows) {
        if (nodes.has(row.id)) continue;
        nodes.set(row.id, {
          id: row.id,
          wording: row.wording,
          createdBy: row.created_by,
          createdAt: toIso(row.created_at),
        });
      }
    }
  }

  return { nodes, edges, annotations };
}
