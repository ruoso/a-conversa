// `materializeEntityRow` — the event → relational materialization seam
// for natively-created entities.
//
// Refinement: tasks/refinements/solo_prep/sp_e2e.md (cite step)
// ADRs:        docs/adr/0020-postgres-write-path-locking-and-event-ordering.md,
//              docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0027-entity-and-facet-layers-strict-separation.md,
//              docs/adr/0046-interpretive-split-edge-inheritance-commit-time-carry.md
//
// **Why this exists.** The data model is event-sourced
// (`session_events`), but two relational tables are NOT pure
// projections — they are deliberate indexes into the event log that the
// cross-session reference machinery reads directly:
//
//   - `nodes` — the global node identity row. `migrations/0004_nodes.sql`
//     states a node has global identity referenced across sessions.
//   - `session_nodes` — the M-N join. `migrations/0007_session_nodes.sql`
//     is explicit: "A row is inserted when a session begins referencing
//     a node — *either because the node was just created in this session*
//     or because the session is importing it from another session." It
//     also names its two readers: bootstrapping the projection and the
//     cross-session permission check (`canReferenceNode` in
//     `sessions/references.ts`).
//
// The `entity-included` payload schema comment in
// `packages/shared-types/src/events.ts` likewise records the intent:
// "The server-side write path switches on `entity_kind` to insert into
// the matching join table." That write path was specified but never
// wired into `propose` — `propose` appended the `node-created` +
// `entity-included` *events* only, so a natively-created node never
// landed in `nodes` / `session_nodes`. The result: `canReferenceNode`
// returned false for every propose-created node, so citing real prep
// work into a new session 403'd (`entity-not-referenceable`). This
// helper closes that gap at the propose write-path.
//
// **Scope: natively-created nodes, edges, and annotations.** This
// materializes three FK-chains that the cross-session reference
// machinery reads directly:
//
//   - `nodes` ← `session_nodes` (node citation; `canReferenceNode`).
//   - `edges` ← `session_edges` (edge citation; `canReferenceEdge`).
//   - `annotations` ← `session_annotations` (annotation citation;
//     `canReferenceAnnotation`).
//
// `node-created` / `edge-created` / `annotation-created` write the
// parent identity row; the paired `entity-included` (switched on
// `entity_kind`) writes the M-N join row. Without these, a
// natively-authored edge or annotation never lands a `session_edges` /
// `session_annotations` row, so a second session that tries to
// `/include` it 403s (`entity-not-referenceable`). See refinement
// `tasks/refinements/backend/xsession_native_edge_annotation_materialization.md`.
//
// **FK ordering + idempotency.** Within a `propose` / `commit`
// transaction the engine emits an entity's `*-created` (and any
// endpoint node/annotation it references) before any event that
// depends on it, and `*-created` before its paired `entity-included`
// (ADR 0027 §1, ADR 0046 §3). The append loops are sequential, so each
// parent row is written before the row that references it — no reorder
// or defer logic is needed here. Parent-table inserts are
// `ON CONFLICT (id) DO NOTHING` (a replayed own-create is a no-op; a
// secondary-unique-index collision such as `edges_role_endpoints_key`
// still surfaces rather than being silently swallowed); join-table
// inserts are bare `ON CONFLICT DO NOTHING` on the composite PK. This
// keeps replay / re-delivery a no-op and stays consistent with the
// `/include` endpoint (which writes the join row itself).
// `created_by` / `included_by` are the proposing / committing actor's
// id, an authenticated `users` row by construction (the WS auth gate),
// so the `→ users(id)` FKs hold. Polymorphic endpoint columns are
// passed through verbatim (`?? null` for the absent side) so the
// per-table XOR CHECK constraints are satisfied.

import type { Event } from '@a-conversa/shared-types';
import type { SessionEventAppendClient } from './append.js';

/**
 * Materialize the relational index rows implied by an appended event.
 *
 * Call this AFTER `appendSessionEvent(client, event)` for the same
 * event, inside the same transaction, so the `session_events` row and
 * its index rows commit atomically.
 *
 * A no-op for every event kind except:
 *   - `node-created`       → `nodes`
 *   - `edge-created`       → `edges`
 *   - `annotation-created` → `annotations`
 *   - `entity-included` switched on `entity_kind`:
 *       - `'node'`       → `session_nodes`
 *       - `'edge'`       → `session_edges`
 *       - `'annotation'` → `session_annotations`
 *
 * @param client a transaction-bound client (the propose / commit
 *               handler's `withTransaction` callback client).
 * @param event  a fully-built, already-validated + already-appended
 *               event envelope.
 */
export async function materializeEntityRow(
  client: SessionEventAppendClient,
  event: Event,
): Promise<void> {
  if (event.kind === 'node-created') {
    const payload = event.payload;
    await client.query(
      `INSERT INTO nodes (id, wording, created_by, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [payload.node_id, payload.wording, payload.created_by, payload.created_at],
    );
    return;
  }

  if (event.kind === 'edge-created') {
    const payload = event.payload;
    await client.query(
      `INSERT INTO edges
         (id, role, source_node_id, source_annotation_id,
          target_node_id, target_annotation_id, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        payload.edge_id,
        payload.role,
        payload.source_node_id ?? null,
        payload.source_annotation_id ?? null,
        payload.target_node_id ?? null,
        payload.target_annotation_id ?? null,
        payload.created_by,
        payload.created_at,
      ],
    );
    return;
  }

  if (event.kind === 'annotation-created') {
    const payload = event.payload;
    await client.query(
      `INSERT INTO annotations
         (id, kind, content, target_node_id, target_edge_id, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        payload.annotation_id,
        payload.kind,
        payload.content,
        payload.target_node_id ?? null,
        payload.target_edge_id ?? null,
        payload.created_by,
        payload.created_at,
      ],
    );
    return;
  }

  if (event.kind === 'entity-included') {
    const payload = event.payload;
    if (payload.entity_kind === 'node') {
      await client.query(
        `INSERT INTO session_nodes (session_id, node_id, included_by, included_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [event.sessionId, payload.entity_id, payload.included_by, payload.included_at],
      );
      return;
    }
    if (payload.entity_kind === 'edge') {
      await client.query(
        `INSERT INTO session_edges (session_id, edge_id, included_by, included_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [event.sessionId, payload.entity_id, payload.included_by, payload.included_at],
      );
      return;
    }
    if (payload.entity_kind === 'annotation') {
      await client.query(
        `INSERT INTO session_annotations (session_id, annotation_id, included_by, included_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [event.sessionId, payload.entity_id, payload.included_by, payload.included_at],
      );
    }
  }
}
