// Store-derived selectors that translate the WS event log into the
// ReactFlow node / edge / annotation shapes the canvas consumes.
//
// Refinement: tasks/refinements/moderator-ui/mod_axiom_mark_decoration.md
// (prior:     tasks/refinements/moderator-ui/mod_proposed_state_styling.md,
//             tasks/refinements/moderator-ui/mod_annotation_rendering.md,
//             tasks/refinements/moderator-ui/mod_edge_rendering.md,
//             tasks/refinements/moderator-ui/mod_annotation_of_annotation_overlay_chain.md)
//
// `selectEdgesForSession` walks the per-session event log in `useWsStore`
// and projects every `edge-created` event into a ReactFlow `Edge<{ role,
// annotations }>`. `selectAnnotations` does the same for
// `annotation-created` events, returning a camelCased `Annotation[]` for
// downstream consumers (the node / edge projections enrich their per-
// target `data.annotations` from this list via `groupAnnotationsByNode`
// / `groupAnnotationsByEdge`).
//
// Every selector here is a pure function over `WsState`; none subscribes
// to the store itself (the consuming component decides how to subscribe).
// Pure means fully unit-testable without a React render.
//
// Sibling selector `selectNodesForSession` may land later; today the
// node projection lives in `GraphCanvasPane.tsx` as `projectNodes` so
// it can do the per-target annotation enrichment in a single pass.

import { MarkerType, type Edge, type EdgeMarker, type Node } from 'reactflow';
import type {
  EdgeRole,
  Event,
  EventAppliedBorrowedAnnotation,
  EventAppliedBorrowedEdge,
  EventAppliedBorrowedNode,
} from '@a-conversa/shared-types';

import { ANNOTATION_HOST_EDGE_TYPE, type AnnotationHostEdgeData } from './AnnotationHostEdge.js';
import {
  ANNOTATION_HOST_MIDPOINT_NODE_TYPE,
  ANNOTATION_HOST_MIDPOINT_NODE_WIDTH,
  ANNOTATION_HOST_MIDPOINT_NODE_HEIGHT,
  type AnnotationHostMidpointNodeData,
} from './AnnotationHostMidpointNode.js';
import {
  ANNOTATION_NODE_TYPE,
  ANNOTATION_NODE_WIDTH,
  ANNOTATION_NODE_HEIGHT,
  type AnnotationNodeData,
} from './AnnotationNode.js';
// `Vote` is imported from the shell after the `extract_facet_pill` lift
// (refinement Decision §3 — the in-pill render-dependency chain ships
// with `<FacetPill>` in `@a-conversa/shell`). The annotation projection
// trio (`Annotation` / `EMPTY_ANNOTATIONS` / `projectAnnotations` /
// `groupAnnotationsBy{Node,Edge}`) also lives in the shell after the
// `shell_package.extract_cytoscape_projectors` lift; the per-(entity,
// facet) vote projectors (`projectVotesByFacet` / `projectOtherVotesByFacet`)
// live in the shell after `shell_package.extract_votes_by_facet_projector_v2`.
// The remaining selector exports (pending axiom-marks projector,
// per-proposal-id vote projector) stay here as moderator-graph-specific.
import {
  EMPTY_ANNOTATIONS,
  EMPTY_DIAGNOSTIC_HIGHLIGHTS,
  EMPTY_FACET_STATUSES,
  computeFacetStatuses,
  computeSupersededNodeIds,
  groupAnnotationsByEdge,
  projectAnnotations,
  type Annotation,
  type DiagnosticHighlight,
  type DiagnosticHighlightIndex,
  type FacetName,
  type FacetStatus,
  type Vote,
} from '@a-conversa/shell';

import type { WsState } from '../ws/wsStore.js';

/**
 * Stable empty borrowed-entity closure maps — the back-compat default
 * for every projector argument so existing call sites and unit fixtures
 * (which never received a cross-session citation sidecar) are unaffected.
 * Refinement: xsession_inclusion_destination_canvas_render_edge_annotation
 * (Decision D2 — the closure rides in as optional projector arguments).
 */
const EMPTY_BORROWED_NODES: ReadonlyMap<string, EventAppliedBorrowedNode> = new Map();
const EMPTY_BORROWED_EDGES: ReadonlyMap<string, EventAppliedBorrowedEdge> = new Map();
const EMPTY_BORROWED_ANNOTATIONS: ReadonlyMap<string, EventAppliedBorrowedAnnotation> = new Map();

/**
 * Discriminator for an edge endpoint — whether the id on the carriage
 * (`sourceId` / `targetId`) names a statement node or a promoted
 * annotation.
 *
 * Refinement:
 * `tasks/refinements/moderator-ui/mod_hover_popover_endpoint_kind_disambiguation.md`
 * (prior: `mod_render_annotation_endpoint_edges`).
 *
 * Derived in `selectEdgesForSession` from which polymorphic payload
 * field carried the endpoint id — `source_node_id` present →
 * `'node'`; `source_annotation_id` present → `'annotation'` (and
 * symmetric for the target side). The wire schema's per-endpoint XOR
 * guarantees exactly one of each pair is set, so the discriminator is
 * always derivable; the carriage fields on `StatementEdgeData` are
 * declared non-optional accordingly.
 *
 * Read by `<HoverPopover>` to localize the kind suffix on the edge
 * popover's endpoint-references row (`<id> (node|annotation)`); future
 * surfaces (per-kind edge styling) may consume the same fields without
 * reaching back to the events log.
 */
export type EdgeEndpointKind = 'node' | 'annotation';

/** Payload carried on each rendered edge — the role drives the label and (later) the per-state styling. */
export interface StatementEdgeData {
  role: EdgeRole;
  /**
   * The annotations targeting this edge. Empty when no `annotation-
   * created` event references the edge. Read by `<StatementEdge>` to
   * render the badge row beneath the role label.
   */
  annotations: readonly Annotation[];
  /**
   * Per-facet `FacetStatus` for this edge. Read by `<StatementEdge>` to
   * apply the proposed / agreed / disputed state styling (refinement
   * `mod_proposed_state_styling` and siblings). Empty when no facet-
   * targeting proposal references the edge — the styling falls back to
   * the solid-stroke default. Edges carry only the `substance` facet
   * in v1; this record's shape allows the sibling per-facet-state
   * task to add more facets without changing the contract.
   */
  facetStatuses: Readonly<Partial<Record<FacetName, FacetStatus>>>;
  /**
   * Per-entity diagnostic highlight from the active-diagnostic set, or
   * `undefined` when no active diagnostic touches this edge. Read by
   * `<StatementEdge>` to compose the amber halo onto the role-label
   * pill. Refinement:
   * `tasks/refinements/moderator-ui/mod_diagnostic_highlighting.md`.
   */
  diagnosticHighlight?: DiagnosticHighlight;
  /**
   * Source-node id, copied verbatim from the `edge-created` event's
   * `source_node_id` payload field. Read by `<HoverPopover>` to render
   * the edge popover's endpoint-references row — the canvas-stable
   * canonical handle for cross-referencing an edge endpoint with the
   * matching `data-testid="statement-node-<id>"` card. Refinement:
   * `tasks/refinements/moderator-ui/mod_edge_popover_full_target_wording.md`.
   *
   * Non-optional: every `edge-created` event carries the id by wire
   * contract, so the selector always projects a string here.
   */
  sourceId: string;
  /**
   * Target-node id, copied verbatim from the `edge-created` event's
   * `target_node_id` payload field. Same semantics as `sourceId`.
   * Refinement: `tasks/refinements/moderator-ui/mod_edge_popover_full_target_wording.md`.
   */
  targetId: string;
  /**
   * Discriminator for whether `sourceId` names a node or a promoted
   * annotation. Derived in `selectEdgesForSession` from which
   * polymorphic payload field carried the source id
   * (`source_node_id` → `'node'`, `source_annotation_id` →
   * `'annotation'`). Read by `<HoverPopover>` to localize the kind
   * suffix on the endpoint-references row. Refinement:
   * `tasks/refinements/moderator-ui/mod_hover_popover_endpoint_kind_disambiguation.md`.
   *
   * Non-optional: the wire schema's per-endpoint XOR guarantees the
   * discriminator is always derivable, so the selector always projects
   * one of `'node'` / `'annotation'` here.
   */
  sourceKind: EdgeEndpointKind;
  /**
   * Discriminator for whether `targetId` names a node or a promoted
   * annotation. Same semantics, derivation, and consumers as
   * `sourceKind`. Refinement:
   * `tasks/refinements/moderator-ui/mod_hover_popover_endpoint_kind_disambiguation.md`.
   */
  targetKind: EdgeEndpointKind;
  /**
   * Wording of this edge's source node, as projected from the per-session
   * `node-created` payloads. Refinements:
   * `tasks/refinements/moderator-ui/mod_hover_details.md`,
   * `tasks/refinements/moderator-ui/mod_edge_popover_full_target_wording.md`.
   *
   * Non-optional: every edge the selector emits carries a string value.
   * When the source-node id has not yet been seen in the events log
   * (a wire-protocol violation but defensible), the value is the
   * documented `'—'` em-dash fallback rather than `undefined` — keeps
   * the renderer's null-check surface small.
   *
   * No longer consumed by `<HoverPopover>` after
   * `mod_edge_popover_full_target_wording` (Option C): the edge popover
   * now renders source/target *ids*, not wordings, to avoid duplicating
   * card content (`<StatementNode>` already renders the full wording
   * with measured dimensions per `mod_layout_measured_dimensions`).
   * The field is retained for future surfaces (per-edge sidebar
   * detail, audit log, diagnostic detail panel) that may want endpoint
   * wordings — the projection is cheap, the field is part of the
   * selector's stable surface, and removing it would force regression
   * sweeps across existing tests.
   *
   * Wording staleness caveat: the wording surfaced here is the
   * ORIGINAL value from the `node-created` payload. Committed
   * `edit-wording` proposals do NOT update this field today — mirrors
   * today's `projectNodes` semantics. A future refinement
   * (`mod_capture_flow.mod_edit_wording_flow`) will update both
   * projections to consume committed wording edits in lockstep.
   */
  sourceWording: string;
  /**
   * Wording of this edge's target node, as projected from the per-session
   * `node-created` payloads. Same semantics, fallback, retention
   * rationale, and staleness caveat as `sourceWording`. Refinements:
   * `tasks/refinements/moderator-ui/mod_hover_details.md`,
   * `tasks/refinements/moderator-ui/mod_edge_popover_full_target_wording.md`.
   */
  targetWording: string;
}

/**
 * Moderator-side render carrier wrapping the shell's wire-shaped
 * `Annotation` with an optional per-facet `FacetStatus` record. The
 * field rides on this carrier — NOT on `Annotation` itself — to keep the
 * shell projection (which the audience / replay surfaces also consume)
 * pure to the wire payload (per `mod_meta_move_disputed_visibility`
 * Decision §1).
 *
 * `<AnnotationBadge>` reads `facetStatuses` to dispatch on
 * `cardRollupStatus(facetStatuses)`: `'disputed'` /
 * `'meta-disagreement'` activate the rose-marker styling; everything
 * else falls back to the baseline amber pill.
 *
 * Today's selectors always emit the carrier with `facetStatuses ===
 * undefined` (no engine path populates the index — see
 * `enrichAnnotationsWithFacetStatuses` below). The future
 * `data_and_methodology.methodology_engine.annotation_facet_status_logic`
 * task is the planned populator.
 */
export type AnnotationRenderData = Annotation & {
  readonly facetStatuses?: Readonly<Partial<Record<FacetName, FacetStatus>>>;
};

/**
 * Per-annotation facet-status lookup index. The future engine-side
 * `annotation_facet_status_logic` task populates this map from the
 * methodology engine's per-participant vote aggregation; the moderator
 * render layer joins on annotation id without re-implementing the
 * computation (per `mod_meta_move_disputed_visibility` Decision §2).
 */
export type AnnotationFacetStatusIndex = ReadonlyMap<
  string,
  Readonly<Partial<Record<FacetName, FacetStatus>>>
>;

/**
 * Module-scope shared empty annotation facet-status index. Hands a
 * stable reference to `selectAnnotations` so React / ReactFlow
 * memoization downstream of `enrichAnnotationsWithFacetStatuses`
 * doesn't see a fresh `Map` identity on every selector tick (per
 * `mod_meta_move_disputed_visibility` Decision §7).
 */
export const EMPTY_ANNOTATION_FACET_STATUS_INDEX: AnnotationFacetStatusIndex = new Map();

/**
 * Pure join: enrich each annotation with its per-facet `FacetStatus`
 * record from the index, producing the render carrier
 * `AnnotationRenderData`. Annotations with no entry in the index pass
 * through unchanged (the carrier is structurally compatible because
 * `facetStatuses` is optional).
 *
 * Pure / total / referentially stable: same input → same output array,
 * no mutation of either input. Per
 * `mod_meta_move_disputed_visibility` Decision §2, the function is
 * deliberately ignorant of where the index comes from — the future
 * `annotation_facet_status_logic` engine task is the planned populator;
 * today's `selectAnnotations` passes the
 * `EMPTY_ANNOTATION_FACET_STATUS_INDEX` singleton so no annotation
 * receives `facetStatuses`.
 */
export function enrichAnnotationsWithFacetStatuses(
  annotations: readonly Annotation[],
  index: AnnotationFacetStatusIndex,
): readonly AnnotationRenderData[] {
  if (index.size === 0) return annotations;
  const out: AnnotationRenderData[] = [];
  for (const annotation of annotations) {
    const statuses = index.get(annotation.id);
    if (statuses === undefined) {
      out.push(annotation);
    } else {
      out.push({ ...annotation, facetStatuses: statuses });
    }
  }
  return out;
}

/**
 * Project the per-session WS event log into the camelCased annotation
 * render-carrier list. Walks `state.sessionState[sessionId]?.events`
 * once via `projectAnnotations` and threads the result through
 * `enrichAnnotationsWithFacetStatuses` so the
 * `mod_meta_move_disputed_visibility` selector seam is in place even
 * though today's index is always empty.
 *
 * Thin moderator-internal wrapper around the shell-lifted
 * `projectAnnotations` that adds the null-safe session lookup off
 * `WsState`. The projector itself lives in `@a-conversa/shell` after
 * the `shell_package.extract_cytoscape_projectors` lift; this wrapper
 * stays here because its `WsState` coupling is moderator-internal (per
 * refinement Decision §4).
 *
 * Empty for an unknown `sessionId` or an empty event log.
 */
export function selectAnnotations(
  state: WsState,
  sessionId: string,
): readonly AnnotationRenderData[] {
  const session = state.sessionState[sessionId];
  if (!session) return [];
  // The engine's `.annotations` bucket is value-shape-identical to
  // `AnnotationFacetStatusIndex`, so it drops straight into the join.
  // When no annotation carries a routed status, fall back to the stable
  // empty singleton so the memoization contract from
  // `mod_meta_move_disputed_visibility` Decision §7 holds (no fresh `Map`
  // identity on every selector tick).
  const annotationFacetStatuses = computeFacetStatuses(session.events).annotations;
  return enrichAnnotationsWithFacetStatuses(
    projectAnnotations(session.events),
    annotationFacetStatuses.size === 0
      ? EMPTY_ANNOTATION_FACET_STATUS_INDEX
      : annotationFacetStatuses,
  );
}

/**
 * Resolve the current wording for a single node by id from a session's
 * event log.
 *
 * Refinement: tasks/refinements/moderator-ui/mod_target_auto_suggest.md
 *
 * Walks the events linearly, picks every `node-created` envelope for
 * the requested id, and returns the *last* one seen (mirrors the rest
 * of the projection rules' "last-write-wins" semantics; duplicate
 * `node-created` events for the same id would be a wire-protocol
 * violation but the selector is deterministic regardless). Returns
 * `null` when no `node-created` event for the id exists in the slice.
 *
 * The cost is one O(N) scan per call. The single consumer
 * (`<CaptureTargetChip>`) calls this once per render when the staged
 * target is non-null; for sessions with thousands of events the cost
 * is trivial compared to the React render the chip already pays.
 *
 * Pure function over `Event[]`; reuses the events slice the consumer
 * already has via `useWsStore`.
 */
export function selectNodeWordingById(events: readonly Event[], nodeId: string): string | null {
  let wording: string | null = null;
  for (const event of events) {
    if (event.kind !== 'node-created') continue;
    if (event.payload.node_id !== nodeId) continue;
    wording = event.payload.wording;
  }
  return wording;
}

/**
 * Resolve the current content for a single annotation by id from a
 * session's event log. Mirrors `selectNodeWordingById`'s shape — one
 * O(N) scan over events, last-write-wins on duplicates (a wire-
 * protocol violation but the selector stays deterministic regardless),
 * returns `null` when no `annotation-created` event for the id exists.
 *
 * Refinement:
 * `tasks/refinements/moderator-ui/mod_propose_annotation_endpoint_gestures.md`
 * (chip wording-label dispatch for annotation-staged targets per
 * Decision §7).
 */
export function selectAnnotationContentById(
  events: readonly Event[],
  annotationId: string,
): string | null {
  let content: string | null = null;
  for (const event of events) {
    if (event.kind !== 'annotation-created') continue;
    if (event.payload.annotation_id !== annotationId) continue;
    content = event.payload.content;
  }
  return content;
}

/**
 * Max characters of each endpoint's wording/content rendered inside a
 * staged-edge chip label before truncation kicks in. The label format
 * is `<role>: <source-snippet> → <target-snippet>`; both snippets get
 * their own (shorter) budget so the full label fits one strip cell
 * alongside the chip's role prefix.
 */
const EDGE_ENDPOINT_SNIPPET_MAX = 12;

function truncateSnippet(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

/**
 * Resolve a single-line display label for a staged edge by id, from a
 * session's event log. Returns `<role>: <source-snippet> → <target-snippet>`
 * with each snippet truncated to a short fixed length so the label fits
 * the bottom-strip chip's single-line height invariant. Falls back to
 * `null` when no `edge-created` event for the id exists; the caller
 * (the `<CaptureTargetChip>`) then renders the raw (truncated) edge id
 * defensively.
 *
 * Refinement:
 * `tasks/refinements/moderator-ui/mod_meta_move_edge_target_gesture.md`
 * (Decision §2 — edge chip label format).
 *
 * Resolution rules:
 *   - The latest `edge-created` event for the id wins (last-write-wins,
 *     mirroring `selectNodeWordingById` / `selectAnnotationContentById`).
 *   - Each endpoint resolves via the polymorphic FK encoding: if
 *     `source_node_id` is set, the source snippet comes from the node's
 *     wording (`selectNodeWordingById`); if `source_annotation_id` is
 *     set, it comes from the annotation's content
 *     (`selectAnnotationContentById`). Target endpoint mirrors source.
 *   - When an endpoint's projection lookup misses (e.g. the staged
 *     `edge-created` references an entity not in the session's event
 *     slice), that endpoint renders as the raw id (truncated).
 */
export function selectEdgeLabelById(events: readonly Event[], edgeId: string): string | null {
  let role: string | null = null;
  let sourceNodeId: string | undefined;
  let sourceAnnotationId: string | undefined;
  let targetNodeId: string | undefined;
  let targetAnnotationId: string | undefined;
  let found = false;
  for (const event of events) {
    if (event.kind !== 'edge-created') continue;
    if (event.payload.edge_id !== edgeId) continue;
    found = true;
    role = event.payload.role;
    sourceNodeId = event.payload.source_node_id;
    sourceAnnotationId = event.payload.source_annotation_id;
    targetNodeId = event.payload.target_node_id;
    targetAnnotationId = event.payload.target_annotation_id;
  }
  if (!found || role === null) return null;
  const sourceLabel =
    sourceNodeId !== undefined
      ? (selectNodeWordingById(events, sourceNodeId) ?? sourceNodeId)
      : sourceAnnotationId !== undefined
        ? (selectAnnotationContentById(events, sourceAnnotationId) ?? sourceAnnotationId)
        : '';
  const targetLabel =
    targetNodeId !== undefined
      ? (selectNodeWordingById(events, targetNodeId) ?? targetNodeId)
      : targetAnnotationId !== undefined
        ? (selectAnnotationContentById(events, targetAnnotationId) ?? targetAnnotationId)
        : '';
  return `${role}: ${truncateSnippet(sourceLabel, EDGE_ENDPOINT_SNIPPET_MAX)} → ${truncateSnippet(targetLabel, EDGE_ENDPOINT_SNIPPET_MAX)}`;
}

/**
 * Camel-cased projection of one **pending** (proposed-but-not-yet-
 * committed) axiom-mark on a node.
 *
 * Refinement: tasks/refinements/moderator-ui/mod_axiom_mark_pending_render.md
 *
 * Parallel to `AxiomMark` (the committed-side projection) but keyed on
 * the proposal-event id rather than the commit-event id. A node may
 * carry multiple pending records (one per uncommitted axiom-mark
 * proposal targeting it); each renders as a separate dashed-faded
 * dot on the moderator's canvas.
 *
 * `proposalEventId` is the stable join key back to the proposal
 * envelope — future per-mark vote / tooltip-detail tasks can resolve
 * it via the events log without re-walking everything. `proposedAt`
 * carries the proposal envelope's `createdAt` so per-mark sorting
 * has the timestamp without re-walking the log (same rationale as
 * `AxiomMark.committedAt`).
 */
export interface PendingAxiomMark {
  readonly proposalEventId: string;
  readonly nodeId: string;
  readonly participantId: string;
  readonly proposedAt: string;
}

/**
 * Module-scope shared empty pending-axiom-mark array. Hands a stable
 * reference to consumers (the node projection's `data.pendingAxiomMarks`
 * default) so React / ReactFlow memoization doesn't see a fresh array
 * on every projection pass. Same rationale as `EMPTY_AXIOM_MARKS`.
 */
export const EMPTY_PENDING_AXIOM_MARKS: readonly PendingAxiomMark[] = Object.freeze([]);

/**
 * Pure projection from a session's event log to the `PendingAxiomMark[]`
 * shape — i.e. the in-flight axiom-mark proposals that have not yet been
 * committed or escalated to meta-disagreement.
 *
 * Walks `events` once. For each `proposal` event whose inner proposal is
 * `axiom-mark`, records the (nodeId, participantId, proposedAt) tuple
 * against the proposal envelope id. For each `commit` or
 * `meta-disagreement-marked` event whose `proposal_id` matches a
 * recorded axiom-mark proposal, removes the entry (mirrors
 * `derivePendingProposals`'s two-terminator handling per Decision §1 of
 * the pending-render refinement).
 *
 * The surviving entries are emitted in proposal-arrival order — the
 * typical debate scenario "A proposes axiom-mark on N9 first, then B
 * proposes theirs" renders A's pending dot before B's.
 *
 * Per Decision §2, the selector does NOT enforce per-participant
 * uniqueness: two pending axiom-mark proposals from the same
 * `(node, participant)` pair both surface as separate entries. The
 * propose-side validator's rule 4 only rejects when a *committed*
 * duplicate exists; the rendering must handle the pre-engine-validation
 * transient gracefully (two dots, both dashed-faded, until one commits).
 */
export function projectPendingAxiomMarks(events: readonly Event[]): PendingAxiomMark[] {
  // Map from proposal envelope id → the pending record. Linked-Map
  // iteration preserves proposal-arrival order so the emitted output
  // tracks the proposal sequence (NOT terminator sequence — pending
  // means "not yet terminated").
  const pending = new Map<string, PendingAxiomMark>();
  for (const event of events) {
    if (event.kind === 'proposal') {
      const inner = event.payload.proposal;
      if (inner.kind === 'axiom-mark') {
        pending.set(event.id, {
          proposalEventId: event.id,
          nodeId: inner.node_id,
          participantId: inner.participant,
          proposedAt: event.createdAt,
        });
      }
      continue;
    }
    if (event.kind === 'commit') {
      // Per ADR 0030 §2 + §9: commit payloads are a `target`-
      // discriminated union. The `pending` map tracks axiom-mark
      // proposals (a structural sub-kind per ADR 0030 §9); their
      // commits ride the proposal-keyed arm. The facet-keyed arm
      // targets facet-valued sub-kinds (classify-node /
      // set-node-substance / set-edge-substance / edit-wording) and
      // does not terminate axiom-mark proposals.
      if (event.payload.target !== 'proposal') continue;
      pending.delete(event.payload.proposal_id);
      continue;
    }
    if (event.kind === 'meta-disagreement-marked') {
      // Per ADR 0030 §2 + §9: meta-disagreement-marked payloads are a
      // `target`-discriminated union. The `pending` map tracks axiom-mark
      // proposals (a structural sub-kind per ADR 0030 §9); their marks
      // ride the proposal-keyed arm. The facet-keyed arm targets
      // facet-valued sub-kinds (classify-node / set-node-substance /
      // set-edge-substance / edit-wording) and does not terminate
      // axiom-mark proposals.
      if (event.payload.target !== 'proposal') continue;
      pending.delete(event.payload.proposal_id);
      continue;
    }
  }
  return Array.from(pending.values());
}

/**
 * Bucket pending axiom-marks by their target node id. Same `Map`-vs-
 * `Object` rationale as `groupAxiomMarksByNode` — UUID keys + `O(1)`
 * `get` lookups during the per-node enrichment pass in `projectNodes`.
 */
export function groupPendingAxiomMarksByNode(
  marks: readonly PendingAxiomMark[],
): Map<string, PendingAxiomMark[]> {
  const out = new Map<string, PendingAxiomMark[]>();
  for (const mark of marks) {
    const existing = out.get(mark.nodeId);
    if (existing) {
      existing.push(mark);
    } else {
      out.set(mark.nodeId, [mark]);
    }
  }
  return out;
}

// `AxiomMarkColor` interface, `AXIOM_MARK_PALETTE`, `AXIOM_MARK_PALETTE_SIZE`,
// and the `axiomMarkColorFor` deterministic per-participant color hash
// lifted into `@a-conversa/shell/facet-pill/participant-color.ts` per the
// `extract_facet_pill` refinement Decision §3. Consumers (the moderator's
// `<AxiomMarkBadge>` / `<PendingAxiomMarkBadge>` / `<HoverPopover>` /
// `<VoteIndicator>` / tests) import directly from `@a-conversa/shell`.

/**
 * Camel-cased projection of one `snapshot-created` event — the named
 * event-log marker minted by F10 ("Snapshot a segment").
 *
 * Refinement: tasks/refinements/moderator-ui/mod_snapshot_visual_marker.md
 *
 * Snapshots are immutable once minted (no terminator events, no
 * amendment); the projection is a straight 1:1 mapping from each
 * `snapshot-created` envelope to a `Snapshot` record.
 */
export interface Snapshot {
  readonly snapshotId: string;
  readonly label: string;
  readonly logPosition: number;
  readonly createdAt: string;
}

/**
 * Pure projection from a session's event log to the `Snapshot[]` shape —
 * one record per `snapshot-created` envelope, emitted in event-log
 * (chronological) order. Consumers reverse for newest-first display.
 *
 * `O(events)`; pure; no React, no store reads.
 */
export function projectSnapshots(events: readonly Event[]): Snapshot[] {
  const out: Snapshot[] = [];
  for (const event of events) {
    if (event.kind !== 'snapshot-created') continue;
    out.push({
      snapshotId: event.payload.snapshot_id,
      label: event.payload.label,
      logPosition: event.payload.log_position,
      createdAt: event.createdAt,
    });
  }
  return out;
}

/**
 * Moderator-local annotation projection: `projectAnnotations` output with
 * any annotation retracted by an `entity-removed` event
 * (`entity_kind: 'annotation'`) dropped.
 *
 * This is the moderator-canvas seam every annotation rendering flows
 * through — per-edge badge buckets (`selectEdgesForSession`), per-node
 * badge buckets, annotation host edges, and midpoint nodes all read it.
 * Filtering here keeps a withdrawn annotation off the moderator canvas
 * (badge, promoted node, host edge, and midpoint) the same way the node
 * and edge projectors honor their own `entity-removed` kinds.
 *
 * §D2 (refinement `mod_withdraw_proposal_canvas_edge_annotation_removal`):
 * this is a forward-looking guard, not a live bug. No producer emits
 * `entity-removed(annotation)` today — `annotate` proposals create no
 * propose-time structural event, so nothing is ever retracted on withdraw.
 * The guard lives at the moderator layer (a local filter over the shared
 * `projectAnnotations` output) rather than in the shared
 * `@a-conversa/shell` projector, so the participant / audience surfaces are
 * untouched by this moderator-only correctness fix. Pinned by a unit test
 * against a synthesized event.
 */
export function projectModeratorAnnotations(
  events: readonly Event[],
  borrowedAnnotations: ReadonlyMap<
    string,
    EventAppliedBorrowedAnnotation
  > = EMPTY_BORROWED_ANNOTATIONS,
): Annotation[] {
  const removedAnnotationIds = new Set<string>();
  for (const event of events) {
    if (event.kind === 'entity-removed' && event.payload.entity_kind === 'annotation') {
      removedAnnotationIds.add(event.payload.entity_id);
    }
  }
  const annotations = projectAnnotations(events);
  // Borrowed-annotation arm (cross-session citation render): an
  // `entity-included{annotation}` event names only the annotation id; its
  // kind / content / target live in the global `annotations` row, resolved
  // at the WS egress and delivered via the `borrowedAnnotations` closure
  // map. With the id present, append a synthesized `Annotation` (rendered
  // identically to a native one once its target is present) so the badge /
  // host-edge projectors pick it up. Empty map (the back-compat default,
  // or a native inclusion) → nothing is appended, mirroring the node arm
  // in `projectNodes`. `createdBy` / `createdAt` are absent from the
  // minimal wire shape and unused by the badge renderer, so they carry the
  // empty string. Refinement:
  // xsession_inclusion_destination_canvas_render_edge_annotation (D4).
  if (borrowedAnnotations.size > 0) {
    const seen = new Set(annotations.map((annotation) => annotation.id));
    for (const event of events) {
      if (event.kind !== 'entity-included' || event.payload.entity_kind !== 'annotation') continue;
      const id = event.payload.entity_id;
      if (seen.has(id)) continue;
      const borrowed = borrowedAnnotations.get(id);
      if (borrowed === undefined) continue;
      annotations.push({
        id: borrowed.id,
        kind: borrowed.kind,
        content: borrowed.content,
        targetNodeId: borrowed.targetNodeId,
        targetEdgeId: borrowed.targetEdgeId,
        createdBy: '',
        createdAt: '',
      });
      seen.add(id);
    }
  }
  if (removedAnnotationIds.size === 0) return annotations;
  return annotations.filter((annotation) => !removedAnnotationIds.has(annotation.id));
}

/**
 * Project the per-session WS event log into the ReactFlow edge list.
 *
 * Walks `state.sessionState[sessionId]?.events` once, picks every
 * `edge-created` envelope, and maps each to a ReactFlow `Edge` with
 * `type: 'statement'` (the single entry in `edgeTypes`), the role
 * stashed on `data` so `<StatementEdge>` can render the localized label,
 * and the matching annotations bucketed in via
 * `groupAnnotationsByEdge`. Downstream state-styling tasks can still
 * read `data.role` as the stable discriminator.
 *
 * Empty for an unknown `sessionId` or an empty event log — the consuming
 * component renders no edges in that case, which is the expected idle
 * state before the WS catch-up replay lands the first events.
 */
export function selectEdgesForSession(
  state: WsState,
  sessionId: string,
  highlights: DiagnosticHighlightIndex = EMPTY_DIAGNOSTIC_HIGHLIGHTS,
  borrowedEdges: ReadonlyMap<string, EventAppliedBorrowedEdge> = EMPTY_BORROWED_EDGES,
  borrowedNodes: ReadonlyMap<string, EventAppliedBorrowedNode> = EMPTY_BORROWED_NODES,
  borrowedAnnotations: ReadonlyMap<
    string,
    EventAppliedBorrowedAnnotation
  > = EMPTY_BORROWED_ANNOTATIONS,
): Edge<StatementEdgeData>[] {
  const session = state.sessionState[sessionId];
  if (!session) return [];
  const annotations = projectModeratorAnnotations(session.events, borrowedAnnotations);
  const promotedAnnotationIds = computeAnnotationsAsEndpoints(session.events);
  const annotationsByEdge = groupAnnotationsByEdge(
    promotedAnnotationIds.size === 0
      ? annotations
      : annotations.filter((annotation) => !promotedAnnotationIds.has(annotation.id)),
  );
  // Per-edge per-facet `FacetStatus` index — computed once over the same
  // events array so the projection stays a single pass-effort over the
  // log. Refinement: `mod_proposed_state_styling`.
  const facetStatusIndex = computeFacetStatuses(session.events);
  // Per-node wording index built up from every `node-created` event in
  // the session's log. Read for each emitted edge to populate
  // `data.sourceWording` / `data.targetWording`. Refinement:
  // `mod_hover_details`. Wording is the ORIGINAL `node-created` payload
  // value — committed `edit-wording` proposals do not yet feed this
  // index (matches today's `projectNodes` semantics; a future task
  // updates both projections together).
  const wordingByNodeId = new Map<string, string>();
  for (const event of session.events) {
    if (event.kind === 'node-created') {
      wordingByNodeId.set(event.payload.node_id, event.payload.wording);
    }
  }
  // Removed-edge set — every edge id retracted by an `entity-removed`
  // event (`entity_kind: 'edge'`). Withdrawing a still-pending proposal
  // emits one `entity-removed` per propose-time-created entity
  // (`apps/server/src/ws/handlers/withdraw.ts`); a `set-edge-substance`
  // or connecting `capture-node` withdrawal retracts its minted edge, so
  // the projection must drop the matching edge so the proposed edge
  // leaves the canvas. The original `edge-created` event stays in the
  // immutable log (ADR 0021), so the removal can only be honored here, at
  // projection time. Up-front pass: `entity-removed` always follows its
  // `edge-created` in the log, so collecting the removed ids first lets
  // the main loop skip them in one pass. Mirrors the node-projector pass
  // in `GraphCanvasPane.tsx`. Refinement:
  // `mod_withdraw_proposal_canvas_edge_annotation_removal`.
  const removedEdgeIds = new Set<string>();
  for (const event of session.events) {
    if (event.kind === 'entity-removed' && event.payload.entity_kind === 'edge') {
      removedEdgeIds.add(event.payload.entity_id);
    }
  }
  // Superseded-node set — nodes hidden by a committed `decompose` /
  // `interpretive-split` / `edit-wording.restructure`, derived
  // client-side via the shared shell walk (ADR 0047). An edge incident
  // to a superseded node drops by the missing-endpoint rule
  // (`docs/data-model.md`): `projectNodes` never emits the superseded
  // node, so the edge would dangle. ADR 0046 inherited edges are
  // unaffected — their endpoints are the reading nodes, not the
  // parent. Refinement: `mod_decompose_split_parent_visibility`.
  const supersededNodeIds = computeSupersededNodeIds(session.events);
  const out: Edge<StatementEdgeData>[] = [];
  // Edge ids already emitted by the native `edge-created` arm — the
  // borrowed-edge arm below skips an id a native edge already rendered
  // (first emission wins, mirroring the node projector's dedup).
  const emittedEdgeIds = new Set<string>();
  // Shared `StatementEdge` emitter for the native `edge-created` arm and
  // the borrowed `entity-included{edge}` arm — both render through the SAME
  // `<StatementEdge>` component (Decision D3), the only difference being
  // where the role / endpoint refs come from (the `edge-created` payload
  // vs. the borrowed-edge sidecar). Closes over the up-front enrichment
  // indices (annotations-by-edge, facet statuses, diagnostic highlights).
  const pushEdge = (
    edgeId: string,
    role: EdgeRole,
    sourceId: string,
    targetId: string,
    sourceKind: EdgeEndpointKind,
    targetKind: EdgeEndpointKind,
    sourceWording: string,
    targetWording: string,
  ): void => {
    const annotations = annotationsByEdge.get(edgeId) ?? EMPTY_ANNOTATIONS;
    const facetStatuses = facetStatusIndex.edges.get(edgeId) ?? EMPTY_FACET_STATUSES;
    const diagnosticHighlight = highlights.edges.get(edgeId);
    const data: StatementEdgeData =
      diagnosticHighlight === undefined
        ? {
            role,
            annotations,
            facetStatuses,
            sourceId,
            targetId,
            sourceKind,
            targetKind,
            sourceWording,
            targetWording,
          }
        : {
            role,
            annotations,
            facetStatuses,
            diagnosticHighlight,
            sourceId,
            targetId,
            sourceKind,
            targetKind,
            sourceWording,
            targetWording,
          };
    // Directional arrow marker. Edges in the methodology are inherently
    // directional ("statement A `supports` statement B" reads source →
    // target); the moderator canvas must surface that direction visually
    // so the role label is not parsed as a symmetric label. ReactFlow
    // only auto-generates `<marker>` defs for the values it finds on
    // `edge.markerEnd`, so the field is attached here on the projection
    // (the consuming `<StatementEdge>` threads it into `<BaseEdge>`).
    //
    // Arrow color matches the per-state stroke override in
    // `<StatementEdge>` so the arrowhead reads as the same signal as the
    // stroke (`#e11d48` for disputed, `#7c3aed` for meta-disagreement);
    // every other substance state uses the default arrow color.
    const markerEnd: EdgeMarker =
      facetStatuses.substance === 'disputed'
        ? { type: MarkerType.ArrowClosed, color: '#e11d48' }
        : facetStatuses.substance === 'meta-disagreement'
          ? { type: MarkerType.ArrowClosed, color: '#7c3aed' }
          : { type: MarkerType.ArrowClosed };
    out.push({
      id: edgeId,
      source: sourceId,
      target: targetId,
      type: 'statement',
      markerEnd,
      data,
    });
    emittedEdgeIds.add(edgeId);
  };
  for (const event of session.events) {
    if (event.kind !== 'edge-created') continue;
    // Skip edges retracted by a later `entity-removed` (a withdrawn
    // proposal's propose-time edge). The edge never reaches the ReactFlow
    // array — and no annotation-badge / facet-status enrichment is
    // computed for it — so it leaves the canvas. Match keys solely on
    // `entity_kind === 'edge'` against `edge_id`, never on endpoint ids
    // (§D3): the server emits an explicit `entity-removed(edge)` for every
    // edge it retracts, so committed edges sharing an endpoint with a
    // withdrawn node are not over-retracted.
    if (removedEdgeIds.has(event.payload.edge_id)) continue;
    // Annotation-endpoint edges (per `edge_target_annotation_schema_extension`
    // + `projection_edge_annotation_endpoint`) render via the new
    // `annotation` ReactFlow node-type per
    // `mod_render_annotation_endpoint_edges`. The endpoint resolution
    // below accepts whichever of `source_node_id` / `source_annotation_id`
    // is present (XOR-enforced by the wire schema); ReactFlow's graph
    // space is a flat string-keyed namespace so a node id and a
    // promoted annotation id read uniformly as `source` / `target`.
    const sourceId = event.payload.source_node_id ?? event.payload.source_annotation_id;
    const targetId = event.payload.target_node_id ?? event.payload.target_annotation_id;
    if (sourceId === undefined || targetId === undefined) {
      // Defensive: the wire schema's XOR refines guarantee one of each
      // pair is present. Skip otherwise rather than emitting an edge
      // with `undefined` endpoints.
      continue;
    }
    // Skip edges incident to a superseded node (missing-endpoint rule —
    // the node projector never emits the superseded endpoint).
    if (supersededNodeIds.has(sourceId) || supersededNodeIds.has(targetId)) {
      continue;
    }
    // Endpoint-kind discriminator. Derived from "which polymorphic
    // payload field carried the endpoint id" — same one-shot
    // resolution as the `sourceId` / `targetId` lookups above. The
    // wire schema's per-endpoint XOR guarantees exactly one of each
    // pair is set, so the `!== undefined` check is unambiguous; the
    // defensive guard above already filters edges where neither is
    // set. Refinement:
    // `mod_hover_popover_endpoint_kind_disambiguation`.
    const sourceKind: EdgeEndpointKind =
      event.payload.source_node_id !== undefined ? 'node' : 'annotation';
    const targetKind: EdgeEndpointKind =
      event.payload.target_node_id !== undefined ? 'node' : 'annotation';
    // Edge endpoint wordings. Refinement: `mod_hover_details`. The
    // `'—'` em-dash fallback is the documented behaviour for an
    // endpoint id whose node-created event hasn't been seen yet — or
    // (post `mod_render_annotation_endpoint_edges`) an annotation
    // endpoint that has no wording in the node-wording sense. Both
    // fields are non-optional on the emitted `StatementEdgeData` so
    // the popover renderer's null-check surface stays small.
    const sourceWording = wordingByNodeId.get(sourceId) ?? '—';
    const targetWording = wordingByNodeId.get(targetId) ?? '—';
    pushEdge(
      event.payload.edge_id,
      event.payload.role,
      sourceId,
      targetId,
      sourceKind,
      targetKind,
      sourceWording,
      targetWording,
    );
  }
  // Borrowed-edge arm (cross-session citation render, Decision D3): an
  // `entity-included{edge}` event names only the edge id; its role and
  // polymorphic endpoint refs live in the global `edges` row, resolved at
  // the WS egress and delivered via the `borrowedEdges` closure map. With
  // the id present AND both endpoints renderable (a native node — seen in
  // `wordingByNodeId` — or a borrowed node present in `borrowedNodes`), the
  // borrowed edge renders through the SAME `<StatementEdge>` component as a
  // native edge. Empty map (the back-compat default, or a native
  // inclusion) → nothing emitted, exactly as today. An unresolvable
  // endpoint → nothing emitted (Constraint 6): the node projector never
  // emits that endpoint, so the edge would dangle.
  if (borrowedEdges.size > 0) {
    const isRenderableNode = (id: string): boolean =>
      wordingByNodeId.has(id) || borrowedNodes.has(id);
    for (const event of session.events) {
      if (event.kind !== 'entity-included' || event.payload.entity_kind !== 'edge') continue;
      const edgeId = event.payload.entity_id;
      if (removedEdgeIds.has(edgeId)) continue;
      if (emittedEdgeIds.has(edgeId)) continue;
      const borrowed = borrowedEdges.get(edgeId);
      if (borrowed === undefined) continue;
      const sourceId = borrowed.sourceNodeId ?? borrowed.sourceAnnotationId;
      const targetId = borrowed.targetNodeId ?? borrowed.targetAnnotationId;
      if (sourceId === null || targetId === null) continue;
      // Only node endpoints are resolvable on the destination canvas for a
      // borrowed edge (Constraint 6); an annotation-endpoint borrowed edge
      // resolves to neither a native nor a borrowed node and is skipped.
      if (!isRenderableNode(sourceId) || !isRenderableNode(targetId)) continue;
      if (supersededNodeIds.has(sourceId) || supersededNodeIds.has(targetId)) continue;
      const sourceKind: EdgeEndpointKind = borrowed.sourceNodeId !== null ? 'node' : 'annotation';
      const targetKind: EdgeEndpointKind = borrowed.targetNodeId !== null ? 'node' : 'annotation';
      // Borrowed-endpoint wording falls back to the borrowed-node map when
      // the endpoint is not a native `node-created` in this session's log.
      const sourceWording =
        wordingByNodeId.get(sourceId) ?? borrowedNodes.get(sourceId)?.wording ?? '—';
      const targetWording =
        wordingByNodeId.get(targetId) ?? borrowedNodes.get(targetId)?.wording ?? '—';
      pushEdge(
        edgeId,
        borrowed.role,
        sourceId,
        targetId,
        sourceKind,
        targetKind,
        sourceWording,
        targetWording,
      );
    }
  }
  return out;
}

/**
 * Walk the session's event log once and collect every annotation id
 * referenced as an edge endpoint (`source_annotation_id` or
 * `target_annotation_id` on any `edge-created` payload). The returned
 * set is the *promotion set* — annotations whose id is in the set are
 * promoted from `<AnnotationBadge>` to `<AnnotationNode>` on the
 * canvas; the rest stay as badges. Mutual exclusion per
 * `mod_render_annotation_endpoint_edges` Decision §1 + §3.
 *
 * Pure function over the events array; safe to call without a React
 * tree. Returns an empty set when no annotation-endpoint edges have
 * landed (the steady-state pre-`edge_target_annotation_schema_extension`
 * shape).
 */
export function computeAnnotationsAsEndpoints(events: readonly Event[]): Set<string> {
  const promoted = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'edge-created') continue;
    if (event.payload.source_annotation_id !== undefined) {
      promoted.add(event.payload.source_annotation_id);
    }
    if (event.payload.target_annotation_id !== undefined) {
      promoted.add(event.payload.target_annotation_id);
    }
  }
  return promoted;
}

/**
 * Deterministic synthetic-id helper for the midpoint node that tethers
 * an edge-hosted annotation's host pseudo-edge. Stable across renders
 * (layout-cache safe) and 1-per-host-edge (annotations sharing the
 * same `targetEdgeId` share one midpoint node — Decision §4 of
 * `mod_annotation_node_edge_host_midpoint`).
 *
 * Exported as a top-level utility so the projectors, the post-layout
 * placement helper, and downstream tests all read the same id shape.
 */
export function midpointIdFor(edgeId: string): string {
  return `annotation-host-midpoint-${edgeId}`;
}

/**
 * Resolve each promoted annotation's host id — the entity the
 * annotation is *about*. Two cases per `mod_render_annotation_endpoint_edges`
 * Decision §4 (edge-hosted case updated per
 * `mod_annotation_node_edge_host_midpoint`):
 *
 *   1. `targetNodeId` set → host is a node; the resolved host id is
 *      the node id when that node has been seen as `node-created` in
 *      the events log.
 *   2. `targetEdgeId` set → host is an edge; resolves to the synthetic
 *      midpoint node id (`annotation-host-midpoint-<edge-id>`) ONLY
 *      when both the host edge's source AND target endpoints are
 *      resolvable in the index (so the post-layout pass can compute
 *      the centroid). The midpoint node itself is emitted in parallel
 *      by `projectAnnotationHostMidpointNodes`.
 *
 * Returns `null` when neither case resolves — the caller surfaces
 * that as `data-host-missing` on the annotation node and omits the
 * host pseudo-edge.
 *
 * Internal helper shared by `projectAnnotationNodes` and
 * `projectAnnotationHostEdges` so the two stay consistent about
 * which annotations have resolvable hosts.
 */
function resolveAnnotationHostId(
  annotation: Annotation,
  knownNodeIds: ReadonlySet<string>,
  edgeSources: ReadonlyMap<string, string>,
  edgeTargets: ReadonlyMap<string, string>,
): string | null {
  if (annotation.targetNodeId !== null && knownNodeIds.has(annotation.targetNodeId)) {
    return annotation.targetNodeId;
  }
  if (annotation.targetEdgeId !== null) {
    const hostSource = edgeSources.get(annotation.targetEdgeId);
    const hostTarget = edgeTargets.get(annotation.targetEdgeId);
    if (hostSource !== undefined && hostTarget !== undefined) {
      return midpointIdFor(annotation.targetEdgeId);
    }
  }
  return null;
}

/**
 * Build the `(knownNodeIds, edgeSources, edgeTargets)` resolution
 * context for the host lookup. Single pass over the events log; cheap
 * to share across the node + pseudo-edge + midpoint-node projectors.
 *
 * `edgeTargets` was added by `mod_annotation_node_edge_host_midpoint`
 * so the midpoint pass can compute the centroid of the host edge's
 * two endpoint nodes — the v1 lookup only kept the source side.
 */
function buildAnnotationHostIndex(events: readonly Event[]): {
  knownNodeIds: Set<string>;
  edgeSources: Map<string, string>;
  edgeTargets: Map<string, string>;
} {
  const knownNodeIds = new Set<string>();
  const edgeSources = new Map<string, string>();
  const edgeTargets = new Map<string, string>();
  for (const event of events) {
    if (event.kind === 'node-created') {
      knownNodeIds.add(event.payload.node_id);
      continue;
    }
    if (event.kind === 'edge-created') {
      const sourceId = event.payload.source_node_id ?? event.payload.source_annotation_id;
      if (sourceId !== undefined) {
        edgeSources.set(event.payload.edge_id, sourceId);
      }
      const targetId = event.payload.target_node_id ?? event.payload.target_annotation_id;
      if (targetId !== undefined) {
        edgeTargets.set(event.payload.edge_id, targetId);
      }
      continue;
    }
  }
  return { knownNodeIds, edgeSources, edgeTargets };
}

/**
 * Project the promoted-annotation subset onto ReactFlow nodes. One
 * `Node<AnnotationNodeData>` per promoted annotation, at the
 * placeholder origin `(0, 0)` (dagre overwrites in the layout pass —
 * same pattern as `projectNodes`).
 *
 * Per Decision §4, annotations whose host cannot be resolved still
 * render as nodes but carry `data.hostMissing === true` so the
 * moderator sees the orphaned entity rather than encountering a
 * silent drop.
 *
 * `data.annotations` is sourced from
 * `nodeAnnotationIndex.get(annotation.id) ?? EMPTY_ANNOTATIONS` —
 * when another annotation A2 targets this promoted annotation A1
 * (A1's id appears in A2's `targetNodeId`), A2 surfaces in A1's
 * `data.annotations` array and `<AnnotationNode>` renders the badge
 * row over A1's card. Refinement:
 * `mod_annotation_of_annotation_overlay_chain`.
 *
 * Pure function — no React, no store, no DOM.
 */
export function projectAnnotationNodes(
  annotations: readonly Annotation[],
  promotedSet: ReadonlySet<string>,
  events: readonly Event[],
  nodeAnnotationIndex: ReadonlyMap<string, readonly Annotation[]>,
): Node<AnnotationNodeData>[] {
  if (promotedSet.size === 0) return [];
  const { knownNodeIds, edgeSources, edgeTargets } = buildAnnotationHostIndex(events);
  const out: Node<AnnotationNodeData>[] = [];
  for (const annotation of annotations) {
    if (!promotedSet.has(annotation.id)) continue;
    const hostId = resolveAnnotationHostId(annotation, knownNodeIds, edgeSources, edgeTargets);
    const propagatedAnnotations = nodeAnnotationIndex.get(annotation.id) ?? EMPTY_ANNOTATIONS;
    const data: AnnotationNodeData =
      hostId === null
        ? {
            kind: annotation.kind,
            content: annotation.content,
            annotations: propagatedAnnotations,
            hostMissing: true,
          }
        : {
            kind: annotation.kind,
            content: annotation.content,
            annotations: propagatedAnnotations,
          };
    out.push({
      id: annotation.id,
      type: ANNOTATION_NODE_TYPE,
      position: { x: 0, y: 0 },
      data,
    });
  }
  return out;
}

/**
 * Project one synthetic host pseudo-edge per promoted annotation,
 * tethering the annotation node to its resolved host (the node it
 * targets, or the source endpoint of the edge it targets — Decision §4).
 *
 * The pseudo-edge is a UI artifact, not a methodology entity: dashed,
 * no marker, `pointer-events: none` (Decision §7). It restores the
 * spatial association the badge currently provides so dagre places the
 * annotation node near its host.
 *
 * Promoted annotations whose host cannot be resolved produce no
 * pseudo-edge (paired with `data-host-missing` on the annotation node
 * itself — Decision §4 defensive case).
 *
 * Pure function — no React, no store, no DOM.
 */
export function projectAnnotationHostEdges(
  annotations: readonly Annotation[],
  promotedSet: ReadonlySet<string>,
  events: readonly Event[],
): Edge<AnnotationHostEdgeData>[] {
  if (promotedSet.size === 0) return [];
  const { knownNodeIds, edgeSources, edgeTargets } = buildAnnotationHostIndex(events);
  const out: Edge<AnnotationHostEdgeData>[] = [];
  for (const annotation of annotations) {
    if (!promotedSet.has(annotation.id)) continue;
    const hostId = resolveAnnotationHostId(annotation, knownNodeIds, edgeSources, edgeTargets);
    if (hostId === null) continue;
    out.push({
      id: `annotation-host-${annotation.id}`,
      source: hostId,
      target: annotation.id,
      type: ANNOTATION_HOST_EDGE_TYPE,
      data: { annotationId: annotation.id },
    });
  }
  return out;
}

/**
 * Project one synthetic midpoint node per (promoted, edge-hosted,
 * host-edge-resolvable) annotation. Each midpoint node is the tether
 * endpoint for the corresponding `AnnotationHostEdge` (Decision §1 of
 * `mod_annotation_node_edge_host_midpoint`).
 *
 * Per Decision §4, midpoints deduplicate by host edge id — two
 * annotations sharing the same `targetEdgeId` share one midpoint node
 * (and both host pseudo-edges tether to it). Per Decision §6, an
 * annotation whose host edge id has not been projected (or whose
 * endpoints have been pruned) produces no midpoint; the matching
 * annotation node carries `data-host-missing="true"` via the parallel
 * defensive case in `resolveAnnotationHostId`.
 *
 * Position is `(0, 0)` at emit time; the post-layout pass
 * `placeAnnotationHostMidpoints` overwrites with the centroid of the
 * host edge's two endpoint node centers (Constraint §5).
 *
 * Pure function — no React, no store, no DOM.
 */
export function projectAnnotationHostMidpointNodes(
  annotations: readonly Annotation[],
  promotedSet: ReadonlySet<string>,
  events: readonly Event[],
): Node<AnnotationHostMidpointNodeData>[] {
  if (promotedSet.size === 0) return [];
  const { edgeSources, edgeTargets } = buildAnnotationHostIndex(events);
  const out: Node<AnnotationHostMidpointNodeData>[] = [];
  const emittedFor = new Set<string>();
  for (const annotation of annotations) {
    if (!promotedSet.has(annotation.id)) continue;
    if (annotation.targetEdgeId === null) continue;
    const hostEdgeId = annotation.targetEdgeId;
    if (emittedFor.has(hostEdgeId)) continue;
    if (!edgeSources.has(hostEdgeId) || !edgeTargets.has(hostEdgeId)) continue;
    emittedFor.add(hostEdgeId);
    out.push({
      id: midpointIdFor(hostEdgeId),
      type: ANNOTATION_HOST_MIDPOINT_NODE_TYPE,
      position: { x: 0, y: 0 },
      data: { hostEdgeId },
    });
  }
  return out;
}

/**
 * Build the `(edgeId → { sourceNodeId, targetNodeId })` anchor index
 * the post-layout midpoint-placement pass uses to look up the two
 * endpoint node ids for each midpoint node. Same single-pass-over-
 * events shape as `buildAnnotationHostIndex`; exposed as its own
 * helper so the GraphCanvasPane integration can build it once per
 * `useMemo` tick alongside the dagre layout call.
 */
export function buildAnnotationHostEdgeAnchorIndex(
  events: readonly Event[],
): Map<string, { sourceNodeId: string; targetNodeId: string }> {
  const out = new Map<string, { sourceNodeId: string; targetNodeId: string }>();
  const { edgeSources, edgeTargets } = buildAnnotationHostIndex(events);
  for (const [edgeId, sourceNodeId] of edgeSources) {
    const targetNodeId = edgeTargets.get(edgeId);
    if (targetNodeId === undefined) continue;
    out.set(edgeId, { sourceNodeId, targetNodeId });
  }
  return out;
}

/**
 * Per-node dimension lookup used by `placeAnnotationHostMidpoints` to
 * compute each endpoint's geometric center. Reads from (in order):
 *
 *   1. An optional caller-supplied dimensions map (the same
 *      `measurementCacheRef` the layout engine consumes), so the
 *      midpoint stays aligned with the actually-rendered footprint.
 *   2. `node.width` / `node.height` if set (the test seam — Vitest
 *      cases pin centroid math with explicit numbers via these
 *      fields).
 *   3. Type-based constants — `ANNOTATION_NODE_WIDTH`/`HEIGHT` for
 *      annotation nodes, the dagre default `(288, 90)` for everything
 *      else (matching `DEFAULT_LAYOUT_OPTIONS` so the centroid agrees
 *      with the layout pass's footprint when no measurement is
 *      available).
 */
function getNodeRect(
  node: Node,
  dimensions?: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
): { width: number; height: number } {
  const measured = dimensions?.get(node.id);
  if (measured !== undefined) return measured;
  if (node.width != null && node.height != null) {
    return { width: node.width, height: node.height };
  }
  if (node.type === ANNOTATION_NODE_TYPE) {
    return { width: ANNOTATION_NODE_WIDTH, height: ANNOTATION_NODE_HEIGHT };
  }
  if (node.type === ANNOTATION_HOST_MIDPOINT_NODE_TYPE) {
    return {
      width: ANNOTATION_HOST_MIDPOINT_NODE_WIDTH,
      height: ANNOTATION_HOST_MIDPOINT_NODE_HEIGHT,
    };
  }
  // Matches DEFAULT_LAYOUT_OPTIONS in layoutEngine.ts — keeping the two
  // sources in lockstep is the cheapest way to keep the centroid aligned
  // with the dagre placement when no measurement is available.
  return { width: 288, height: 90 };
}

/**
 * Post-layout pass that walks the midpoint subset of a `nodes` array
 * and overwrites each midpoint's position with the geometric centroid
 * of its host edge's two endpoint node centers (Constraint §5 of
 * `mod_annotation_node_edge_host_midpoint`):
 *
 *   center(N) = (N.position.x + N.width / 2, N.position.y + N.height / 2)
 *   midpoint  = ( (center(S).x + center(T).x) / 2,
 *                 (center(S).y + center(T).y) / 2 )
 *
 * Non-midpoint nodes pass through by referential identity. Defensive:
 * a midpoint node whose host edge id is missing from `hostEdgeAnchors`,
 * or whose endpoint ids are missing from the input `nodes` array,
 * passes through with its existing `(0, 0)` position (paired with the
 * defensive omission of the midpoint node in
 * `projectAnnotationHostMidpointNodes`; the case is a defensive
 * backstop, not a steady-state path).
 *
 * Pure function — no React, no store, no DOM. Returns a fresh array
 * (the mutated midpoint nodes get a fresh object reference so
 * ReactFlow's prop-diff picks up the position change; non-midpoint
 * nodes pass through by reference so memoization downstream is
 * undisturbed).
 */
export function placeAnnotationHostMidpoints(
  layoutedNodes: readonly Node[],
  hostEdgeAnchors: ReadonlyMap<string, { sourceNodeId: string; targetNodeId: string }>,
  dimensions?: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
): Node[] {
  if (layoutedNodes.length === 0) return [];
  const nodeById = new Map<string, Node>();
  for (const n of layoutedNodes) nodeById.set(n.id, n);
  return layoutedNodes.map((node) => {
    if (node.type !== ANNOTATION_HOST_MIDPOINT_NODE_TYPE) return node;
    const data = node.data as AnnotationHostMidpointNodeData | undefined;
    const hostEdgeId = data?.hostEdgeId;
    if (hostEdgeId === undefined) return node;
    const anchors = hostEdgeAnchors.get(hostEdgeId);
    if (anchors === undefined) return node;
    const sourceNode = nodeById.get(anchors.sourceNodeId);
    const targetNode = nodeById.get(anchors.targetNodeId);
    if (sourceNode === undefined || targetNode === undefined) return node;
    const sRect = getNodeRect(sourceNode, dimensions);
    const tRect = getNodeRect(targetNode, dimensions);
    const sCenterX = sourceNode.position.x + sRect.width / 2;
    const sCenterY = sourceNode.position.y + sRect.height / 2;
    const tCenterX = targetNode.position.x + tRect.width / 2;
    const tCenterY = targetNode.position.y + tRect.height / 2;
    return {
      ...node,
      position: {
        x: (sCenterX + tCenterX) / 2,
        y: (sCenterY + tCenterY) / 2,
      },
    };
  });
}

// -- Per-node per-facet votes shared-empty constant -----------------
//
// `projectVotesByFacet` + `projectOtherVotesByFacet` were lifted into
// `@a-conversa/shell/votes-by-facet/` per
// `tasks/refinements/shell-package/extract_votes_by_facet_projector_v2.md`.
// Callers import them directly from `@a-conversa/shell`. The per-node
// empty record below is the moderator-graph-local default for
// `StatementNodeData.votesByFacet` (the per-node `Partial<Record<FacetName,
// readonly Vote[]>>` shape, not the outer `VotesByFacetIndex` shape).

/**
 * Module-scope shared empty vote-by-facet record. Hands a stable
 * reference to consumers (the node projection's `data.votesByFacet`
 * default) so React / ReactFlow memoization doesn't see a fresh object
 * on every projection pass. Same rationale as `EMPTY_ANNOTATIONS` and
 * `EMPTY_FACET_STATUSES`.
 */
export const EMPTY_VOTES_BY_FACET: Readonly<Partial<Record<FacetName, readonly Vote[]>>> =
  Object.freeze({});

// ---------------------------------------------------------------------
// `projectVotesByProposal` — per-proposal-id vote bucket for the
// structural sub-kinds (`decompose`, `interpretive-split`, `axiom-mark`,
// `annotate`, etc.). Mirrors `projectVotesByFacet` for the four
// facet-targeting sub-kinds but keys on proposal id instead of
// `(entityId, facet)` — structural proposals don't have a
// `(entity, facet)` pair to bucket by; the unanimity walk is per
// proposal envelope id.
//
// **Methodology semantics**: a structural proposal is fully described
// by its envelope id; the participant's vote against it carries that
// id verbatim on the wire. The unanimity gate (`checkUnanimousAgreeStructural`
// per commit `421353f`) walks the pending proposal's `perParticipantVotes`
// map — this projection mirrors that map on the client so the
// moderator-side commit-gate predicate can evaluate the same shape.
//
// **Scope**: every proposal kind that is NOT facet-targeting. The
// projection records the entry, regardless of sub-kind, because a
// `vote` envelope's `proposal_id` is the canonical reference; the
// caller (the moderator commit-gate) filters by sub-kind / by the
// proposal's lifecycle state.
//
// **Latest-vote-wins, position-stable**: same arrival-order semantics
// as `projectVotesByFacet`. The first vote from each participant pins
// their position; subsequent arm-switches overwrite in place.
// ---------------------------------------------------------------------

/**
 * Pure projection from a session's event log to a per-proposal-id
 * `Vote[]` index. Single-pass over `events`.
 *
 * For each `proposal` event, records that the envelope id is a known
 * proposal. For each subsequent `vote` event referencing a known
 * proposal id, records the participant's latest vote
 * (last-write-wins per `(proposal, participant)`).
 *
 * Position semantics: the first vote on a proposal from each
 * participant pins their position; subsequent arm-switches overwrite
 * in place. Stable order matches the methodology-pinned wire-arrival
 * order on the server.
 *
 * Unknown / out-of-order votes (referencing a proposal id not yet seen
 * in the log) are silently dropped — the projection is forward-only.
 */
export function projectVotesByProposal(events: readonly Event[]): Map<string, Vote[]> {
  const knownProposals = new Set<string>();
  const out = new Map<string, Vote[]>();
  // per-(proposalId) participant → position map, mirroring the
  // `projectVotesByFacet` convention for in-place overwrite.
  const positionIndex = new Map<string, Map<string, number>>();

  for (const event of events) {
    if (event.kind === 'proposal') {
      knownProposals.add(event.id);
      continue;
    }
    if (event.kind === 'vote') {
      // Per ADR 0030 §2 + §9: this projection buckets per-proposal-id
      // votes for STRUCTURAL sub-kinds only — those still use the
      // proposal-keyed arm (`target === 'proposal'`). Facet-keyed
      // votes (`target === 'facet'`) attach to `(entity, facet)` and
      // have no proposal_id to bucket on — `projectVotesByFacet`
      // above is the corresponding facet-side projection. Skip the
      // facet-keyed arm here.
      if (event.payload.target !== 'proposal') continue;
      const proposalId = event.payload.proposal_id;
      if (!knownProposals.has(proposalId)) continue;

      let perProposal = out.get(proposalId);
      if (perProposal === undefined) {
        perProposal = [];
        out.set(proposalId, perProposal);
      }
      let perProposalPositions = positionIndex.get(proposalId);
      if (perProposalPositions === undefined) {
        perProposalPositions = new Map();
        positionIndex.set(proposalId, perProposalPositions);
      }
      const participantId = event.payload.participant;
      const choice = event.payload.choice;
      const priorIndex = perProposalPositions.get(participantId);
      if (priorIndex === undefined) {
        perProposalPositions.set(participantId, perProposal.length);
        perProposal.push({ participantId, choice });
      } else {
        perProposal[priorIndex] = { participantId, choice };
      }
      continue;
    }
    // commit / meta-disagreement-marked / node-created / etc. — same
    // posture as `projectVotesByFacet`: the historical vote record
    // remains surfaced after closure.
  }
  return out;
}
