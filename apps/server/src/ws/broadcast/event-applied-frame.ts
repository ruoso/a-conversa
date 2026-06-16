// Shared `event-applied` frame builder — the single seam where the WS
// egress attaches the optional borrowed-node content sidecar to a
// client-facing `event-applied` envelope.
//
// Refinement: tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md
//             (Decision D1)
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md
//
// **Why this exists.** Both client-facing egress paths emit the
// identical `{ type: 'event-applied', id, payload: { event } }` frame:
// the live broadcast (`broadcast/event-applied.ts`) and the catch-up
// slice replay (`handlers/catch-up.ts`). When the appended event is an
// `entity-included` citation of a *node* borrowed from another session,
// the canonical event carries no wording — the moderator client renders
// from the WS log and so cannot resolve it. This helper is the one place
// that, given the pre-resolved borrowed-entity closure for the frame's
// context, attaches the minimal resolved content as the optional
// `borrowedNode` sidecar (per the wire schema in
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

import type { Event, WsEnvelope } from '@a-conversa/shared-types';

import type { BorrowedEntities } from '../../projection/replay.js';

/**
 * Build the canonical `event-applied` frame for `event`, attaching the
 * resolved `borrowedNode` sidecar when `event` is an `entity-included`
 * citation of a node present in the `borrowed` closure (i.e. a borrowed
 * cross-session node). Returns a frame with a freshly-minted server
 * envelope `id`.
 *
 * `borrowed` is the closure resolved via `loadBorrowedEntities` over the
 * frame's context (the live event, or the catch-up slice). Omit it (or
 * pass a closure that lacks the id) to get the bare frame — the
 * back-compat default for every event that is not a borrowed-node
 * inclusion.
 */
export function buildEventAppliedFrame(
  event: Event,
  borrowed?: BorrowedEntities,
): WsEnvelope<'event-applied'> {
  const id = randomUUID();
  if (event.kind === 'entity-included' && event.payload.entity_kind === 'node') {
    const node = borrowed?.nodes.get(event.payload.entity_id);
    if (node !== undefined) {
      return {
        type: 'event-applied',
        id,
        payload: {
          event,
          // Classification follows the global row / server seed (today
          // `null`); the destination does not replay the source's
          // classification commits (Decision D5).
          borrowedNode: { wording: node.wording, kind: null },
        },
      };
    }
  }
  return { type: 'event-applied', id, payload: { event } };
}
