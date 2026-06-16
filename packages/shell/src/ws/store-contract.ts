// Shell-side base WS store contract.
//
// Refinement: tasks/refinements/shell-package/shell_substrate_extraction.md
//   (Decisions §"WsStore extraction shape" — the original base shape.
//   Path (b): per-app extension via `WsSessionState extends
//   BaseWsSessionState`, deferred canonicalization until a third caller
//   materialized.)
// Refinement: tasks/refinements/shell-package/shell_diagnostic_highlights_extract.md
//   (Decision §4 — the third caller materialized; `activeDiagnostics`
//   becomes canonical on `BaseWsSessionState` and the three per-app
//   widenings collapse.)
//
// The WS client (`./client.ts`) dispatches inbound envelopes into a
// store via the `WsStoreLike` handle. `BaseWsStoreState` is the single
// source of truth for the surface the client consumes. Adding a new
// method here means the client expects every store to implement it.

import type {
  DiagnosticPayload,
  ErrorPayload,
  Event,
  EventAppliedBorrowedAnnotation,
  EventAppliedBorrowedEdge,
  EventAppliedBorrowedEntities,
  EventAppliedBorrowedNode,
  ProposalStatusPayload,
} from '@a-conversa/shared-types';

import type { FacetStatus } from '../facet-status/facet-status.js';

/**
 * Connection-level status for the WS surface. UI affordances (a reconnect
 * banner, a "live" badge) switch on this.
 */
export type WsConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * The per-session server-state the client maintains. `events` is the full
 * dedup'd event log received over the wire (live + replay merged).
 *
 * `activeDiagnostics` is the canonical per-session active-set of
 * fired-but-not-cleared diagnostics, keyed by
 * `diagnosticIdentityKey(payload)` (see
 * `packages/shell/src/diagnostics/diagnostic-highlights.ts`). The
 * `applyDiagnostic` reducer dispatches on `payload.status`: `'fired'`
 * sets/replaces the entry; `'cleared'` deletes it. The slot
 * canonicalized here in `shell_diagnostic_highlights_extract` (Decision
 * §4) after the moderator + participant + audience converged on the
 * same widening shape.
 *
 * `lastDiagnostic` remains the "last envelope seen" slot (including
 * cleared envelopes) for backward compat with existing readers.
 */
export interface BaseWsSessionState {
  /** High-water mark of `event.sequence` seen for this session. */
  lastAppliedSequence: number;
  /** Dedup'd event log, in arrival order. */
  events: Event[];
  /**
   * Per-`(entityKind, entityId, facetName)` server-derived facet status
   * cell-keyed by `${entityKind}:${entityId}:${facetName}`. Populated
   * by `applyProposalStatus` from each `proposal-status` envelope that
   * carries explicit `entityKind` + `entityId` fields (per
   * `migrate_off_compute_facet_statuses_onto_proposal_status_broadcast`
   * D1). For multi-component sub-kinds (`decompose`,
   * `interpretive-split`) the server emits N envelopes — one per
   * component — and each populates its own cell so receivers don't
   * have to disambiguate the components via the proposal payload.
   *
   * On `entity-removed` events `applyEvent` calls
   * `clearProposalFacetStatusForEntity(entityKind, entityId)` to drop
   * every matching `${entityKind}:${entityId}:*` cell — the predecessor
   * `ws_proposal_status_broadcast`'s D3 "no terminal envelope on
   * withdraw" contract pins the receive-side cleanup to the
   * `entity-removed` event-applied frame.
   */
  pendingProposalFacetStatus: ReadonlyMap<string, FacetStatus>;
  /**
   * Active-set of fired-but-not-cleared diagnostics keyed by the
   * canonical `diagnosticIdentityKey(payload)`.
   */
  activeDiagnostics: ReadonlyMap<string, DiagnosticPayload>;
  /** Latest diagnostic snapshot envelope, if any. */
  lastDiagnostic?: DiagnosticPayload;
  /**
   * Resolved content for cross-session nodes cited into this session (or
   * borrowed as the endpoint of a cited edge / the target of a cited
   * annotation), keyed by `entity_id`. Populated by `applyEvent` from the
   * optional `borrowedEntities.nodes` closure array on an `event-applied`
   * frame (the WS egress hydrates it from the global `nodes` row — the
   * canonical `entity-included` event itself carries no wording). The
   * moderator projector reads this map to render a borrowed node through
   * the same `StatementNode` component native nodes use; the raw
   * `entity-included` event still lands verbatim in `events`. Empty when
   * nothing has been cited into the session. Refinements:
   * tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md
   * (node task, Decision D2) and
   * tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render_edge_annotation.md
   * (Decision D2).
   */
  borrowedNodeContent: ReadonlyMap<string, EventAppliedBorrowedNode>;
  /**
   * Resolved content for cross-session edges cited into this session,
   * keyed by `entity_id`. Populated by `applyEvent` from the optional
   * `borrowedEntities.edges` closure array on an `event-applied` frame.
   * The moderator edge projector reads this map (alongside
   * `borrowedNodeContent` for endpoint resolution) to render a borrowed
   * edge through the same `StatementEdge` component native edges use.
   * Empty when no edge has been cited. Refinement:
   * tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render_edge_annotation.md
   * (Decision D2).
   */
  borrowedEdgeContent: ReadonlyMap<string, EventAppliedBorrowedEdge>;
  /**
   * Resolved content for cross-session annotations cited into this
   * session, keyed by `entity_id`. Populated by `applyEvent` from the
   * optional `borrowedEntities.annotations` closure array on an
   * `event-applied` frame. The moderator annotation projector reads this
   * map to render a borrowed annotation through the same `AnnotationBadge`
   * / `AnnotationHostEdge` components native annotations use. Empty when
   * no annotation has been cited. Refinement:
   * tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render_edge_annotation.md
   * (Decision D2).
   */
  borrowedAnnotationContent: ReadonlyMap<string, EventAppliedBorrowedAnnotation>;
}

/**
 * Base WS store contract — the methods the shell's `client.ts` invokes.
 * The shell client is parameterized over this interface so callers can
 * supply their own store (with extra projections or middleware) and
 * future surfaces can supply their own.
 *
 * `applyEvent` returns `boolean` so the client can tell whether the
 * dedupe path was hit (replay-vs-live overlap). The other writers
 * return `void`.
 */
export interface BaseWsStoreState {
  /** Connection-level status. */
  connectionStatus: WsConnectionStatus;
  /** `connectionId` from the latest `hello`. */
  connectionId: string | undefined;
  /** Session ids the consumer asked to follow (used as resume list). */
  subscriptions: ReadonlySet<string>;
  /** Per-session server-state. */
  sessionState: Record<string, BaseWsSessionState>;
  /** Latest UNSOLICITED error envelope (no `inResponseTo`). */
  lastError: ErrorPayload | undefined;

  // ── client-side writers (called by `client.ts` only) ─────────────────

  setConnectionStatus: (status: WsConnectionStatus) => void;
  setConnectionId: (id: string | undefined) => void;
  /** Track a session in the resume list. Returns `true` if newly added. */
  trackSubscription: (sessionId: string) => boolean;
  /** Drop a session from the resume list. */
  untrackSubscription: (sessionId: string) => void;
  /**
   * Apply an `event-applied` payload's event. Idempotent — duplicates
   * (replay-vs-live overlap) are dropped silently. Returns `true` when
   * the event was actually applied, `false` when it was deduped.
   *
   * `borrowedEntities` is the optional resolved-content closure sidecar
   * from the `event-applied` frame: when present (a cross-session
   * `entity-included` citation of a node / edge / annotation), each
   * per-kind array is folded into the matching `borrowed*Content` map
   * keyed by entity id, so the projectors can render the borrowed entity
   * and its closure. Absent for every other frame, leaving the maps
   * untouched. The raw `event` is stored in `events` verbatim either way.
   */
  applyEvent: (event: Event, borrowedEntities?: EventAppliedBorrowedEntities) => boolean;
  /** Replace per-session state from a `snapshot-state` payload. */
  applySnapshot: (sessionId: string, sequence: number) => void;
  /** Record a `proposal-status` envelope. */
  applyProposalStatus: (payload: ProposalStatusPayload) => void;
  /**
   * Drop every per-`(entityKind, entityId, facet)` cell in
   * `pendingProposalFacetStatus` matching the named entity. Called by
   * `applyEvent` on `entity-removed` so a retracted entity's
   * server-derived facet statuses don't linger on the receiving client.
   * No-op when the session is absent or no matching cells exist.
   */
  clearProposalFacetStatusForEntity: (
    sessionId: string,
    entityKind: 'node' | 'edge' | 'annotation',
    entityId: string,
  ) => void;
  /** Record a `diagnostic` envelope. */
  applyDiagnostic: (payload: DiagnosticPayload) => void;
  /** Record an unsolicited `error` envelope. */
  recordError: (payload: ErrorPayload | undefined) => void;
  /** Hard reset — used on logout / unmount. */
  reset: () => void;
}

/**
 * A Zustand-like store handle. The shell's `client.ts` only needs
 * `getState()` — it does not subscribe (UI components subscribe via the
 * underlying store's `useStore` selector hook).
 *
 * Zustand's `UseBoundStore` shape satisfies this interface naturally.
 */
export interface WsStoreLike<TState extends BaseWsStoreState> {
  getState: () => TState;
}
