// In-memory graph projection — storage layer.
//
// Refinement: tasks/refinements/data-and-methodology/projection_data_structure.md
// TaskJuggler: data_and_methodology.projection.projection_data_structure
//
// Holds a single session's projected graph state plus the indices
// downstream tasks (`project_from_log`, `project_incrementally`,
// `per_facet_status_derivation`, `active_firing_computation`,
// `projection_caching`) read and write. This module owns the storage
// invariants only — event-handling and per-facet derivation rules
// live in those downstream tasks.

import type {
  CommittedProposalRecord,
  EdgeShape,
  FacetState,
  NewAnnotationInput,
  NewEdgeInput,
  NewNodeInput,
  ParticipantRecord,
  PendingProposal,
  ProjectedAnnotation,
  ProjectedEdge,
  ProjectedNode,
  SessionMode,
  SessionState,
  SnapshotRecord,
  UnresolvedMetaDisagreement,
} from './types.js';

export class ProjectionInvariantError extends Error {
  override readonly name = 'ProjectionInvariantError';
}

function emptyFacet<TValue>(): FacetState<TValue> {
  return {
    status: 'proposed',
    value: null,
    candidateValue: null,
    candidateProposalEventId: null,
    perParticipant: new Map(),
    committedProposalEventId: null,
    committedAt: null,
    committedCandidateValue: null,
    withdrawals: new Set(),
    metaDisagreement: false,
  };
}

function buildNode(input: NewNodeInput): ProjectedNode {
  // Per ADR 0030 §4: wording lives inline on `node-created`. The wording
  // facet enters life with the captured text as its `candidateValue` —
  // no proposal supplied it (`candidateProposalEventId: null`). The
  // `classification` and `substance` facets enter life with
  // `candidateValue: null` (the `'awaiting-proposal'` state per ADR 0030
  // §10) — they wait for the moderator to run a `classify-node` /
  // `set-node-substance` proposal against them.
  return {
    id: input.id,
    wording: input.wording,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
    visible: true,
    wordingFacet: { ...emptyFacet<string>(), value: input.wording, candidateValue: input.wording },
    classificationFacet: emptyFacet(),
    substanceFacet: emptyFacet(),
    axiomMarks: new Map(),
  };
}

function buildEdge(input: NewEdgeInput): ProjectedEdge {
  // Per ADR 0030 §5: edge shape (role + endpoints) is an inline
  // candidate on `edge-created`. The shape facet enters life with the
  // carriage as its `candidateValue` (no proposal supplied it; the
  // matching `candidateProposalEventId` is `null`). The substance
  // facet enters life `awaiting-proposal` (no candidate yet) until a
  // `set-edge-substance` proposal lands.
  //
  // Per `projection_edge_annotation_endpoint`, each endpoint pair is
  // polymorphic — exactly one of (sourceNodeId, sourceAnnotationId)
  // must be set; same for target. The wire schema's `.refine()` already
  // enforces this at validation time; the check below is defense-in-
  // depth for any direct `addEdge` from a future code site. Mirrors the
  // `buildAnnotation` precedent below.
  if ((input.sourceNodeId === null) === (input.sourceAnnotationId === null)) {
    throw new ProjectionInvariantError(
      `edge ${input.id}: exactly one of sourceNodeId / sourceAnnotationId must be set`,
    );
  }
  if ((input.targetNodeId === null) === (input.targetAnnotationId === null)) {
    throw new ProjectionInvariantError(
      `edge ${input.id}: exactly one of targetNodeId / targetAnnotationId must be set`,
    );
  }
  const shape: EdgeShape = {
    role: input.role,
    sourceNodeId: input.sourceNodeId,
    sourceAnnotationId: input.sourceAnnotationId,
    targetNodeId: input.targetNodeId,
    targetAnnotationId: input.targetAnnotationId,
  };
  return {
    id: input.id,
    role: input.role,
    sourceNodeId: input.sourceNodeId,
    sourceAnnotationId: input.sourceAnnotationId,
    targetNodeId: input.targetNodeId,
    targetAnnotationId: input.targetAnnotationId,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
    visible: true,
    shapeFacet: { ...emptyFacet<EdgeShape>(), value: shape, candidateValue: shape },
    substanceFacet: emptyFacet(),
  };
}

// Resolve the polymorphic endpoint slot to the id used as the index
// key — node id OR annotation id, whichever is non-null. The
// `buildEdge` XOR check guarantees exactly one is set, so the `??`
// always resolves to a string at this seam.
function edgeSourceKey(edge: {
  sourceNodeId: string | null;
  sourceAnnotationId: string | null;
}): string {
  const key = edge.sourceNodeId ?? edge.sourceAnnotationId;
  if (key === null) {
    throw new ProjectionInvariantError('edge: both sourceNodeId and sourceAnnotationId are null');
  }
  return key;
}

function edgeTargetKey(edge: {
  targetNodeId: string | null;
  targetAnnotationId: string | null;
}): string {
  const key = edge.targetNodeId ?? edge.targetAnnotationId;
  if (key === null) {
    throw new ProjectionInvariantError('edge: both targetNodeId and targetAnnotationId are null');
  }
  return key;
}

function buildAnnotation(input: NewAnnotationInput): ProjectedAnnotation {
  if ((input.targetNodeId === null) === (input.targetEdgeId === null)) {
    throw new ProjectionInvariantError(
      `annotation ${input.id}: exactly one of targetNodeId / targetEdgeId must be set`,
    );
  }
  return {
    id: input.id,
    kind: input.kind,
    content: input.content,
    targetNodeId: input.targetNodeId,
    targetEdgeId: input.targetEdgeId,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
    visible: true,
    wordingFacet: {
      ...emptyFacet<string>(),
      value: input.content,
      candidateValue: input.content,
    },
    substanceFacet: emptyFacet(),
  };
}

export class Projection {
  readonly sessionId: string;

  readonly #nodes = new Map<string, ProjectedNode>();
  readonly #edges = new Map<string, ProjectedEdge>();
  readonly #annotations = new Map<string, ProjectedAnnotation>();

  readonly #edgesBySource = new Map<string, Set<string>>();
  readonly #edgesByTarget = new Map<string, Set<string>>();
  readonly #annotationsByNode = new Map<string, Set<string>>();
  readonly #annotationsByEdge = new Map<string, Set<string>>();

  readonly #pendingProposals = new Map<string, PendingProposal>();

  // Owned by `per_facet_status_derivation`. Records each commit so
  // `handleVote` can resolve `withdraw` votes that arrive after the
  // proposal has left `pendingProposals`, and so downstream readers
  // can inspect committed history without re-walking the log.
  readonly #committedProposals = new Map<string, CommittedProposalRecord>();

  // Per-userId: a list of historical participation rows. The
  // `session_participants` refinement settled that a participant who
  // leaves and rejoins gets a NEW row in persistence; the projection
  // mirrors that — multiple records per userId, ordered by `joinedAt`.
  // A userId with an open record (`leftAt === null`) at the tail is
  // currently joined.
  readonly #participants = new Map<string, ParticipantRecord[]>();

  readonly #snapshots = new Map<string, SnapshotRecord>();
  readonly #unresolvedMetaDisagreements = new Map<string, UnresolvedMetaDisagreement>();

  #sessionState: SessionState = 'open';

  // Per ADR 0028 — the current lobby/operate phase. Default `'lobby'`
  // on construction so the field reads honestly for a fresh projection
  // (or one rebuilt from an event log predating the new event kind);
  // flipped by the projector's `session-mode-changed` arm. The new
  // `POST /api/sessions/:id/start` endpoint reads this field as its
  // idempotency check — a re-POST against a session already in
  // `'operate'` returns the session row without emitting a second
  // event.
  #currentMode: SessionMode = 'lobby';

  // Per ADR 0049 / `sp_session_solo_flag` — whether this is a solo
  // (party-of-one) session. Defaults `false` on construction so the
  // field reads honestly for a fresh projection (or one rebuilt from an
  // event log whose `session-created` predates the flag); set by the
  // projector's `session-created` arm from `payload.solo`. Read by the
  // commit gate (`checkUnanimousAgreeFacet`/`checkUnanimousAgreeStructural`)
  // and the facet-status derivation (`deriveFacetStatusFromState` rule 7)
  // to make a one-person session's agreement satisfied-by-construction —
  // the write-side and read-side compute the same `solo`-gated predicate
  // by construction. Mirrors `sessionState`/`currentMode` exactly.
  #solo = false;

  // The sequence of the most recently applied event. `0` means
  // "no events yet"; the first valid event is sequence 1. The
  // `project_incrementally` task owns the contract around this
  // field — `applyEvent` advances it; `applyEventIncremental`
  // checks gaps / replay against it.
  #lastAppliedSequence = 0;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  get sessionState(): SessionState {
    return this.#sessionState;
  }

  setSessionState(state: SessionState): void {
    this.#sessionState = state;
  }

  get currentMode(): SessionMode {
    return this.#currentMode;
  }

  setCurrentMode(mode: SessionMode): void {
    this.#currentMode = mode;
  }

  get solo(): boolean {
    return this.#solo;
  }

  setSolo(solo: boolean): void {
    this.#solo = solo;
  }

  get lastAppliedSequence(): number {
    return this.#lastAppliedSequence;
  }

  setLastAppliedSequence(sequence: number): void {
    this.#lastAppliedSequence = sequence;
  }

  addNode(input: NewNodeInput): ProjectedNode {
    if (this.#nodes.has(input.id)) {
      throw new ProjectionInvariantError(`node ${input.id} already present`);
    }
    const node = buildNode(input);
    this.#nodes.set(node.id, node);
    return node;
  }

  removeNode(nodeId: string): void {
    if (!this.#nodes.has(nodeId)) return;
    const outgoing = this.#edgesBySource.get(nodeId);
    const incoming = this.#edgesByTarget.get(nodeId);
    const incidentEdgeIds = new Set<string>();
    if (outgoing) for (const id of outgoing) incidentEdgeIds.add(id);
    if (incoming) for (const id of incoming) incidentEdgeIds.add(id);
    for (const edgeId of incidentEdgeIds) this.removeEdge(edgeId);

    const annotationIds = this.#annotationsByNode.get(nodeId);
    if (annotationIds) {
      for (const annotationId of [...annotationIds]) this.removeAnnotation(annotationId);
    }

    this.#edgesBySource.delete(nodeId);
    this.#edgesByTarget.delete(nodeId);
    this.#annotationsByNode.delete(nodeId);
    this.#nodes.delete(nodeId);
  }

  addEdge(input: NewEdgeInput): ProjectedEdge {
    if (this.#edges.has(input.id)) {
      throw new ProjectionInvariantError(`edge ${input.id} already present`);
    }
    const edge = buildEdge(input);
    this.#edges.set(edge.id, edge);
    // Per `projection_edge_annotation_endpoint` D2: the index stores
    // whichever endpoint id is non-null (node id OR annotation id).
    // `getEdgesBySource(nodeId)` and `getEdgesBySource(annotationId)`
    // both work uniformly off the same string-keyed Map.
    addToIndex(this.#edgesBySource, edgeSourceKey(edge), edge.id);
    addToIndex(this.#edgesByTarget, edgeTargetKey(edge), edge.id);
    return edge;
  }

  removeEdge(edgeId: string): void {
    const edge = this.#edges.get(edgeId);
    if (!edge) return;

    const annotationIds = this.#annotationsByEdge.get(edgeId);
    if (annotationIds) {
      for (const annotationId of [...annotationIds]) this.removeAnnotation(annotationId);
    }

    removeFromIndex(this.#edgesBySource, edgeSourceKey(edge), edgeId);
    removeFromIndex(this.#edgesByTarget, edgeTargetKey(edge), edgeId);
    this.#annotationsByEdge.delete(edgeId);
    this.#edges.delete(edgeId);
  }

  addAnnotation(input: NewAnnotationInput): ProjectedAnnotation {
    if (this.#annotations.has(input.id)) {
      throw new ProjectionInvariantError(`annotation ${input.id} already present`);
    }
    const annotation = buildAnnotation(input);
    this.#annotations.set(annotation.id, annotation);
    if (annotation.targetNodeId !== null) {
      addToIndex(this.#annotationsByNode, annotation.targetNodeId, annotation.id);
    } else if (annotation.targetEdgeId !== null) {
      addToIndex(this.#annotationsByEdge, annotation.targetEdgeId, annotation.id);
    }
    return annotation;
  }

  removeAnnotation(annotationId: string): void {
    const annotation = this.#annotations.get(annotationId);
    if (!annotation) return;
    if (annotation.targetNodeId !== null) {
      removeFromIndex(this.#annotationsByNode, annotation.targetNodeId, annotationId);
    } else if (annotation.targetEdgeId !== null) {
      removeFromIndex(this.#annotationsByEdge, annotation.targetEdgeId, annotationId);
    }
    this.#annotations.delete(annotationId);
  }

  setNodeVisible(nodeId: string, visible: boolean): void {
    const node = this.#nodes.get(nodeId);
    if (!node) {
      throw new ProjectionInvariantError(`node ${nodeId} not present`);
    }
    node.visible = visible;
  }

  setEdgeVisible(edgeId: string, visible: boolean): void {
    const edge = this.#edges.get(edgeId);
    if (!edge) {
      throw new ProjectionInvariantError(`edge ${edgeId} not present`);
    }
    edge.visible = visible;
  }

  setAnnotationVisible(annotationId: string, visible: boolean): void {
    const annotation = this.#annotations.get(annotationId);
    if (!annotation) {
      throw new ProjectionInvariantError(`annotation ${annotationId} not present`);
    }
    annotation.visible = visible;
  }

  getNode(nodeId: string): ProjectedNode | undefined {
    return this.#nodes.get(nodeId);
  }

  getEdge(edgeId: string): ProjectedEdge | undefined {
    return this.#edges.get(edgeId);
  }

  getAnnotation(annotationId: string): ProjectedAnnotation | undefined {
    return this.#annotations.get(annotationId);
  }

  getEdgesBySource(nodeId: string): ProjectedEdge[] {
    return collectByIndex(this.#edgesBySource, this.#edges, nodeId);
  }

  getEdgesByTarget(nodeId: string): ProjectedEdge[] {
    return collectByIndex(this.#edgesByTarget, this.#edges, nodeId);
  }

  getAnnotationsByNode(nodeId: string): ProjectedAnnotation[] {
    return collectByIndex(this.#annotationsByNode, this.#annotations, nodeId);
  }

  getAnnotationsByEdge(edgeId: string): ProjectedAnnotation[] {
    return collectByIndex(this.#annotationsByEdge, this.#annotations, edgeId);
  }

  addPendingProposal(proposal: PendingProposal): void {
    if (this.#pendingProposals.has(proposal.proposalEventId)) {
      throw new ProjectionInvariantError(
        `pending proposal ${proposal.proposalEventId} already present`,
      );
    }
    this.#pendingProposals.set(proposal.proposalEventId, proposal);
  }

  removePendingProposal(proposalEventId: string): void {
    this.#pendingProposals.delete(proposalEventId);
  }

  getPendingProposal(proposalEventId: string): PendingProposal | undefined {
    return this.#pendingProposals.get(proposalEventId);
  }

  addCommittedProposal(record: CommittedProposalRecord): void {
    if (this.#committedProposals.has(record.proposalEventId)) {
      throw new ProjectionInvariantError(
        `committed proposal ${record.proposalEventId} already present`,
      );
    }
    this.#committedProposals.set(record.proposalEventId, record);
  }

  getCommittedProposal(proposalEventId: string): CommittedProposalRecord | undefined {
    return this.#committedProposals.get(proposalEventId);
  }

  committedProposals(): IterableIterator<CommittedProposalRecord> {
    return this.#committedProposals.values();
  }

  committedProposalCount(): number {
    return this.#committedProposals.size;
  }

  addParticipant(record: ParticipantRecord): void {
    let history = this.#participants.get(record.userId);
    if (!history) {
      history = [];
      this.#participants.set(record.userId, history);
    } else {
      const tail = history[history.length - 1];
      if (tail && tail.leftAt === null) {
        throw new ProjectionInvariantError(
          `participant ${record.userId} is already joined; expected a participant-left first`,
        );
      }
    }
    history.push(record);
  }

  markParticipantLeft(userId: string, leftAt: string): void {
    const history = this.#participants.get(userId);
    const tail = history?.[history.length - 1];
    if (!history || !tail || tail.leftAt !== null) {
      throw new ProjectionInvariantError(`participant ${userId} is not currently joined`);
    }
    tail.leftAt = leftAt;
  }

  getParticipantHistory(userId: string): readonly ParticipantRecord[] {
    return this.#participants.get(userId) ?? [];
  }

  currentParticipants(): ParticipantRecord[] {
    const out: ParticipantRecord[] = [];
    for (const history of this.#participants.values()) {
      const tail = history[history.length - 1];
      if (tail && tail.leftAt === null) out.push(tail);
    }
    return out;
  }

  participantCount(): number {
    return this.currentParticipants().length;
  }

  addSnapshot(record: SnapshotRecord): void {
    if (this.#snapshots.has(record.snapshotId)) {
      throw new ProjectionInvariantError(`snapshot ${record.snapshotId} already present`);
    }
    this.#snapshots.set(record.snapshotId, record);
  }

  getSnapshot(snapshotId: string): SnapshotRecord | undefined {
    return this.#snapshots.get(snapshotId);
  }

  snapshots(): IterableIterator<SnapshotRecord> {
    return this.#snapshots.values();
  }

  snapshotCount(): number {
    return this.#snapshots.size;
  }

  markMetaDisagreement(record: UnresolvedMetaDisagreement): void {
    if (this.#unresolvedMetaDisagreements.has(record.proposalEventId)) {
      throw new ProjectionInvariantError(
        `meta-disagreement for proposal ${record.proposalEventId} already recorded`,
      );
    }
    this.#unresolvedMetaDisagreements.set(record.proposalEventId, record);
  }

  getUnresolvedMetaDisagreement(proposalEventId: string): UnresolvedMetaDisagreement | undefined {
    return this.#unresolvedMetaDisagreements.get(proposalEventId);
  }

  unresolvedMetaDisagreements(): IterableIterator<UnresolvedMetaDisagreement> {
    return this.#unresolvedMetaDisagreements.values();
  }

  unresolvedMetaDisagreementCount(): number {
    return this.#unresolvedMetaDisagreements.size;
  }

  nodeCount(): number {
    return this.#nodes.size;
  }

  edgeCount(): number {
    return this.#edges.size;
  }

  annotationCount(): number {
    return this.#annotations.size;
  }

  pendingProposalCount(): number {
    return this.#pendingProposals.size;
  }

  nodes(): IterableIterator<ProjectedNode> {
    return this.#nodes.values();
  }

  edges(): IterableIterator<ProjectedEdge> {
    return this.#edges.values();
  }

  annotations(): IterableIterator<ProjectedAnnotation> {
    return this.#annotations.values();
  }

  pendingProposals(): IterableIterator<PendingProposal> {
    return this.#pendingProposals.values();
  }
}

export function createEmptyProjection(sessionId: string): Projection {
  return new Projection(sessionId);
}

function addToIndex(index: Map<string, Set<string>>, key: string, value: string): void {
  let bucket = index.get(key);
  if (!bucket) {
    bucket = new Set();
    index.set(key, bucket);
  }
  bucket.add(value);
}

function removeFromIndex(index: Map<string, Set<string>>, key: string, value: string): void {
  const bucket = index.get(key);
  if (!bucket) return;
  bucket.delete(value);
  if (bucket.size === 0) index.delete(key);
}

function collectByIndex<T>(
  index: Map<string, Set<string>>,
  store: Map<string, T>,
  key: string,
): T[] {
  const bucket = index.get(key);
  if (!bucket) return [];
  const out: T[] = [];
  for (const id of bucket) {
    const entry = store.get(id);
    if (entry !== undefined) out.push(entry);
  }
  return out;
}
