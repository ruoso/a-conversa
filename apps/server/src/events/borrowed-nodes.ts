// `loadBorrowedNodes` — the read-side DB step of the cross-session
// cited-node rendering loader.
//
// Refinement: tasks/refinements/backend/xsession_inclusion_render_loader.md
// TaskJuggler: backend.cross_session_permissions.xsession_inclusion_render_loader
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md
//
// **Why this exists.** When a destination session cites a node created
// in another session, its log carries an `entity-included(node …)` event
// but no `node-created` for that node — so `projectFromLog` /
// `projectAtPosition` would throw in `handleEntityIncluded`. This loader
// resolves the missing content so the projection fold can seed it
// just-in-time at the citation point (Decision D1).
//
// **Pure / DB split** (refinement Constraints). The "which ids are
// borrowed" decision and the seed step are pure and live in the
// projection layer (`collectBorrowedNodeIds` /
// `seedBorrowedNodeForEvent` in `../projection/replay.ts`), keeping the
// fold testable without a database. This module owns only the single
// batched `SELECT` against the global `nodes` table, sitting next to the
// other event reads (`read.ts`, `materialize.ts`).
//
// **Resolve by id, not by joining the source log** (Decision D2). The
// global `nodes` row (`migrations/0004_nodes.sql`) is canonical —
// `materializeEntityRow` writes it on creation — and its columns *are*
// the `addNode` seed. A single `WHERE id = ANY($1)` is simpler and
// cheaper than reconstructing the source session's log.
//
// **Loud, not silent, on an unresolvable id** (refinement Constraints).
// A borrowed id absent from `nodes` is a should-never-happen; we simply
// omit it from the returned map. The projection fold then leaves it
// unseeded and the existing `handleEntityIncluded` `ReplayError` fires —
// surfacing the gap rather than dropping the citation.

import type { Event } from '@a-conversa/shared-types';

import { collectBorrowedNodeIds, type BorrowedNode } from '../projection/replay.js';

import type { SessionEventReadExecutor } from './read.js';

/**
 * Snake-case row shape returned from the global `nodes` table. The four
 * columns map exactly onto a `BorrowedNode` (the `addNode` seed shape).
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
 * Resolve the content of every node a log *borrows* from another session
 * (per `collectBorrowedNodeIds`), keyed by node id, ready to hand to
 * `projectFromLog` / `projectAtPosition` as their `borrowed` argument.
 *
 * A log with no borrowed nodes (the common single-session case) runs no
 * query and returns an empty map.
 *
 * The executor is the same structural `query<TRow>(text, params?)`
 * surface the other event reads use — a `pg.Pool`, a transaction-bound
 * client, or a pglite adapter.
 */
export async function loadBorrowedNodes(
  executor: SessionEventReadExecutor,
  events: readonly Event[],
): Promise<Map<string, BorrowedNode>> {
  const borrowedIds = collectBorrowedNodeIds(events);
  const resolved = new Map<string, BorrowedNode>();
  if (borrowedIds.size === 0) return resolved;

  const result = await executor.query<NodeRow>(
    `SELECT id, wording, created_by, created_at
     FROM nodes
     WHERE id = ANY($1)`,
    [Array.from(borrowedIds)],
  );

  for (const row of result.rows) {
    const createdAt =
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at);
    resolved.set(row.id, {
      id: row.id,
      wording: row.wording,
      createdBy: row.created_by,
      createdAt,
    });
  }
  return resolved;
}
