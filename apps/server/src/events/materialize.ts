// `materializeEntityRow` — the event → relational materialization seam
// for natively-created entities.
//
// Refinement: tasks/refinements/solo_prep/sp_e2e.md (cite step)
// ADRs:        docs/adr/0020-postgres-write-path-locking-and-event-ordering.md,
//              docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0027-propose-emits-entity-events.md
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
// **Scope: nodes only.** This materializes the node FK-chain
// (`nodes` ← `session_nodes`) — the chain the cross-session *node*
// citation path needs. Edge / annotation materialization
// (`session_edges` / `session_annotations` and their parent tables) is
// the same shape but is left as a follow-up: nothing reads those join
// tables for natively-created entities today, and keeping the slice
// narrow avoids writing a `session_edges` row whose parent `edges` row
// is not materialized (which would FK-violate). Edge `entity-included`
// events are intentionally NOT materialized here. See the
// `xsession_native_edge_annotation_materialization` follow-up.
//
// **FK ordering + idempotency.** Within a `propose` transaction the
// engine emits `node-created` before its paired `entity-included` (ADR
// 0027), and the append loop is sequential, so the `nodes` row is
// written before the `session_nodes` row that references it. Both
// inserts are `ON CONFLICT DO NOTHING` so re-delivery / replay is a
// no-op and the existing `/include` endpoint (which writes
// `session_nodes` itself) stays consistent. `created_by`/`included_by`
// are the proposing actor's id, which is an authenticated `users` row
// by construction (the WS connection auth gate), so the
// `nodes.created_by → users(id)` and `session_nodes.included_by →
// users(id)` FKs are satisfied.

import type { Event } from '@a-conversa/shared-types';
import type { SessionEventAppendClient } from './append.js';

/**
 * Materialize the relational index rows implied by an appended event.
 *
 * Call this AFTER `appendSessionEvent(client, event)` for the same
 * event, inside the same transaction, so the `session_events` row and
 * its index rows commit atomically.
 *
 * A no-op for every event kind except `node-created` (writes `nodes`)
 * and `entity-included` with `entity_kind === 'node'` (writes
 * `session_nodes`).
 *
 * @param client a transaction-bound client (the propose handler's
 *               `withTransaction` callback client).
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

  if (event.kind === 'entity-included' && event.payload.entity_kind === 'node') {
    const payload = event.payload;
    await client.query(
      `INSERT INTO session_nodes (session_id, node_id, included_by, included_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [event.sessionId, payload.entity_id, payload.included_by, payload.included_at],
    );
  }
}
