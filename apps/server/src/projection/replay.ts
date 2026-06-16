// Event-log replay — build / mutate a projection from typed events.
//
// Refinement: tasks/refinements/data-and-methodology/project_from_log.md
// Refinement: tasks/refinements/data-and-methodology/project_incrementally.md
// TaskJuggler: data_and_methodology.projection.project_from_log
// TaskJuggler: data_and_methodology.projection.project_incrementally
//
// Two entry points:
//
//   - `applyEvent(projection, event)` — per-event dispatcher; mutates
//     in place. Switches on `event.kind`, then on the proposal sub-
//     kind for `commit` events. Returns a `ProjectionChange[]` change
//     feed describing what the event touched. Reused by
//     `applyEventIncremental` (incremental.ts) for the single-event
//     apply path.
//
//   - `projectFromLog(events, sessionId)` — on-load entry point.
//     Creates an empty projection and iterates the events in the
//     order they were given (the caller is responsible for sorting
//     by `sequence` ascending — typically a single ORDER BY clause
//     in the loader's SQL). Discards the per-event change feeds —
//     the on-load path doesn't have a broadcaster to feed; the
//     incremental path is where the feed matters.
//
// **Sequence ordering**. `applyEvent` enforces the contract
// "the event's sequence is exactly `lastAppliedSequence + 1`."
// Anything else (gap, replay of an already-applied event, out-of-
// order) throws `OutOfOrderEventError`. This is the steady-state
// guarantee: a projection that has consumed events 1..N applies
// the event at sequence N+1, no other. Sequence advances only
// after every other handler step succeeds — a mid-application
// throw leaves the projection at its prior `lastAppliedSequence`
// so a retry of the same sequence is meaningful (the projection
// is otherwise corrupted by the partial mutation; the caller's
// recovery story is "rebuild from the log via projectFromLog,"
// not "try this single event again").
//
// **Validation discipline**. Events are expected to have already
// passed `validateEvent` (per ADR 0021). We do not re-validate
// payloads here — the dispatcher trusts the discriminated-union
// type. What we DO check: cross-event referential consistency
// (e.g. a commit's `proposal_id` references a proposal currently
// in `pendingProposals`), because that's the one thing payload
// validation can't see and it's cheap to surface here.
//
// **Methodology-engine boundary**. For `commit` events, this
// dispatcher applies the *structural* effect of each proposal
// sub-kind (set classification facet value; mark old node not-
// visible on decompose; etc.). The deeper methodology semantics —
// per-participant agreement-state transitions, axiom-mark
// invariants, decompose component-edge rebinding, meta-move
// rendering — live downstream in
// `data_and_methodology.methodology_engine.*`. TODO comments mark
// each such handoff.

import type {
  AnnotationCreatedPayload,
  AnnotationKind,
  EdgeCreatedPayload,
  EdgeRole,
  EntityIncludedPayload,
  EntityRemovedPayload,
  Event,
  NodeCreatedPayload,
  ParticipantJoinedPayload,
  ParticipantLeftPayload,
  ProposalEnvelopePayload,
  ProposalPayload,
  SessionCreatedPayload,
  SessionEndedPayload,
  SessionModeChangedPayload,
  SnapshotCreatedPayload,
  VotePayload,
  CommitPayload,
  ProposalCommitPayload,
  MetaDisagreementMarkedPayload,
  WithdrawAgreementPayload,
  ProposalWithdrawnEventPayload,
} from '@a-conversa/shared-types';

import { Projection, ProjectionInvariantError, createEmptyProjection } from './projection.js';
import type {
  FacetName,
  FacetState,
  PendingProposal,
  PerParticipantVote,
  ProjectionChange,
} from './types.js';

export class ReplayError extends Error {
  override readonly name = 'ReplayError';
}

export class OutOfOrderEventError extends Error {
  override readonly name = 'OutOfOrderEventError';
  readonly expectedSequence: number;
  readonly actualSequence: number;

  constructor(expectedSequence: number, actualSequence: number) {
    super(
      `out-of-order event: expected sequence ${expectedSequence}, got ${actualSequence}` +
        (actualSequence <= expectedSequence - 1
          ? ' (replay or out-of-order)'
          : actualSequence > expectedSequence
            ? ' (gap)'
            : ''),
    );
    this.expectedSequence = expectedSequence;
    this.actualSequence = actualSequence;
  }
}

// ---------------------------------------------------------------
// Per-event-kind handlers. Each handler appends to a shared
// `ProjectionChange[]` so the outer dispatcher can return the
// full change feed. The dispatcher narrows by `event.kind` so the
// handler sees the concrete payload type.
// ---------------------------------------------------------------

function handleSessionCreated(
  projection: Projection,
  payload: SessionCreatedPayload,
  changes: ProjectionChange[],
): void {
  // Session metadata only. The projection already knows its
  // sessionId; this event marks the log start. Re-affirm `open`
  // state defensively (the field defaults to `'open'` on
  // construction; setting it explicitly costs nothing and reads
  // honestly).
  projection.setSessionState('open');
  // Per ADR 0049 / `sp_agreement_satisfied` — capture the solo flag
  // from the first event of the log so the commit gate and the
  // facet-status derivation can read `projection.solo` identically on
  // the live wire and under replay.
  projection.setSolo(payload.solo);
  changes.push({ kind: 'session-state-changed', state: 'open' });
}

function handleSessionEnded(
  projection: Projection,
  _payload: SessionEndedPayload,
  changes: ProjectionChange[],
): void {
  projection.setSessionState('ended');
  changes.push({ kind: 'session-state-changed', state: 'ended' });
}

// Per sl_restart_endpoint D4 — restart reopens an ended session. The
// projected state returns to `open` (mirroring `handleSessionCreated`
// rather than inventing a third "reopened" state — a restarted session
// is behaviorally live again, and downstream consumers already
// understand open vs ended). The change-feed entry is `session-restarted`
// (not `session-state-changed`) so anything that wants to distinguish a
// reopen from a fresh creation can. The payload is empty (carries no
// state beyond the reopen's occurrence), so the handler takes none.
function handleSessionRestarted(projection: Projection, changes: ProjectionChange[]): void {
  projection.setSessionState('open');
  changes.push({ kind: 'session-restarted' });
}

// Per ADR 0028 — flips the projection's `currentMode` field to the
// event's `new_mode`. The participant lobby's auto-navigation
// `useEffect` reads the event off the per-session WS slice directly
// (the projection field is the projector's mirror, not the UI's
// trigger surface); the field's first read sites are the future
// replay surface and the new endpoint's idempotency check (read
// `currentMode`; if already the requested mode, return without
// emitting a second event).
function handleSessionModeChanged(
  projection: Projection,
  payload: SessionModeChangedPayload,
  changes: ProjectionChange[],
): void {
  const previousMode = projection.currentMode;
  projection.setCurrentMode(payload.new_mode);
  changes.push({
    kind: 'session-mode-changed',
    previousMode,
    newMode: payload.new_mode,
  });
}

function handleParticipantJoined(
  projection: Projection,
  payload: ParticipantJoinedPayload,
  changes: ProjectionChange[],
): void {
  projection.addParticipant({
    userId: payload.user_id,
    role: payload.role,
    screenName: payload.screen_name,
    joinedAt: payload.joined_at,
    leftAt: null,
  });
  changes.push({
    kind: 'participant-joined',
    userId: payload.user_id,
    role: payload.role,
  });
}

function handleParticipantLeft(
  projection: Projection,
  payload: ParticipantLeftPayload,
  changes: ProjectionChange[],
): void {
  projection.markParticipantLeft(payload.user_id, payload.left_at);
  changes.push({ kind: 'participant-left', userId: payload.user_id });
}

function handleNodeCreated(
  projection: Projection,
  payload: NodeCreatedPayload,
  changes: ProjectionChange[],
): void {
  if (projection.getNode(payload.node_id) !== undefined) {
    throw new ReplayError(`node-created: node ${payload.node_id} already present`);
  }
  projection.addNode({
    id: payload.node_id,
    wording: payload.wording,
    createdBy: payload.created_by,
    createdAt: payload.created_at,
  });
  changes.push({ kind: 'node-added', nodeId: payload.node_id });
}

function handleEdgeCreated(
  projection: Projection,
  payload: EdgeCreatedPayload,
  changes: ProjectionChange[],
): void {
  // Per `projection_edge_annotation_endpoint`, the projection layer's
  // `ProjectedEdge` carries polymorphic endpoint slots — each endpoint
  // is a node id OR an annotation id (`string | null` per slot, XOR
  // invariant enforced by `buildEdge`). The wire schema
  // (`edgeCreatedPayloadSchema`) carries the same shape as four
  // `.optional()` fields with two `.refine()` XOR blocks; here we
  // coerce `undefined` → `null` at the projection seam (per D2).
  if (projection.getEdge(payload.edge_id) !== undefined) {
    throw new ReplayError(`edge-created: edge ${payload.edge_id} already present`);
  }
  const sourceNodeId = payload.source_node_id ?? null;
  const sourceAnnotationId = payload.source_annotation_id ?? null;
  const targetNodeId = payload.target_node_id ?? null;
  const targetAnnotationId = payload.target_annotation_id ?? null;
  projection.addEdge({
    id: payload.edge_id,
    role: payload.role,
    sourceNodeId,
    sourceAnnotationId,
    targetNodeId,
    targetAnnotationId,
    createdBy: payload.created_by,
    createdAt: payload.created_at,
  });
  changes.push({
    kind: 'edge-added',
    edgeId: payload.edge_id,
    sourceNodeId,
    sourceAnnotationId,
    targetNodeId,
    targetAnnotationId,
    role: payload.role,
  });
}

function handleAnnotationCreated(
  projection: Projection,
  payload: AnnotationCreatedPayload,
  changes: ProjectionChange[],
): void {
  if (projection.getAnnotation(payload.annotation_id) !== undefined) {
    throw new ReplayError(
      `annotation-created: annotation ${payload.annotation_id} already present`,
    );
  }
  projection.addAnnotation({
    id: payload.annotation_id,
    kind: payload.kind,
    content: payload.content,
    targetNodeId: payload.target_node_id,
    targetEdgeId: payload.target_edge_id,
    createdBy: payload.created_by,
    createdAt: payload.created_at,
  });
  changes.push({
    kind: 'annotation-added',
    annotationId: payload.annotation_id,
    targetNodeId: payload.target_node_id,
    targetEdgeId: payload.target_edge_id,
  });
}

// `entity-removed` handler — symmetric counterpart to
// `entity-included`. Per ADR 0027: when a proposal-withdraw retracts
// a propose-time-minted entity, this event flips the entity's
// visibility off (so downstream projectors that walk `node.visible` /
// `edge.visible` skip it). The structural records remain on the
// projection (history is replay-authoritative); the visibility flag
// is the seam every renderer consults. For annotations, the
// visibility flag lives on the annotation record itself.
function handleEntityRemoved(
  projection: Projection,
  payload: EntityRemovedPayload,
  changes: ProjectionChange[],
): void {
  switch (payload.entity_kind) {
    case 'node': {
      const node = projection.getNode(payload.entity_id);
      if (node === undefined) {
        throw new ReplayError(
          `entity-removed(node ${payload.entity_id}): not in projection — the matching node-created event must have run earlier`,
        );
      }
      projection.setNodeVisible(payload.entity_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'node',
        entityId: payload.entity_id,
        visible: false,
      });
      return;
    }
    case 'edge': {
      const edge = projection.getEdge(payload.entity_id);
      if (edge === undefined) {
        throw new ReplayError(
          `entity-removed(edge ${payload.entity_id}): not in projection — the matching edge-created event must have run earlier`,
        );
      }
      projection.setEdgeVisible(payload.entity_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'edge',
        entityId: payload.entity_id,
        visible: false,
      });
      return;
    }
    case 'annotation': {
      const annotation = projection.getAnnotation(payload.entity_id);
      if (annotation === undefined) {
        throw new ReplayError(
          `entity-removed(annotation ${payload.entity_id}): not in projection — the matching annotation-created event must have run earlier`,
        );
      }
      projection.setAnnotationVisible(payload.entity_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'annotation',
        entityId: payload.entity_id,
        visible: false,
      });
      return;
    }
  }
}

function handleEntityIncluded(
  projection: Projection,
  payload: EntityIncludedPayload,
  changes: ProjectionChange[],
): void {
  // The session begins referencing a global entity. For an entity
  // the session itself created (the common single-session-log
  // case) the corresponding `node-created` / `edge-created` /
  // `annotation-created` event already added it to the projection
  // — this is a no-op on storage but still a change-feed entry
  // (the inclusion is information downstream consumers need).
  // For a cross-session inclusion, the loader is responsible for
  // synthesizing the global-creation event ahead of
  // `entity-included` (joining `session_events` against `nodes` /
  // `edges` / `annotations`); if it didn't, the entity is missing
  // and we surface a clean failure rather than silently dropping
  // it.
  switch (payload.entity_kind) {
    case 'node':
      if (projection.getNode(payload.entity_id) === undefined) {
        throw new ReplayError(
          `entity-included(node ${payload.entity_id}): not in projection — loader must inject the matching node-created event first`,
        );
      }
      break;
    case 'edge':
      if (projection.getEdge(payload.entity_id) === undefined) {
        throw new ReplayError(
          `entity-included(edge ${payload.entity_id}): not in projection — loader must inject the matching edge-created event first`,
        );
      }
      break;
    case 'annotation':
      if (projection.getAnnotation(payload.entity_id) === undefined) {
        throw new ReplayError(
          `entity-included(annotation ${payload.entity_id}): not in projection — loader must inject the matching annotation-created event first`,
        );
      }
      break;
  }
  changes.push({
    kind: 'entity-included',
    entityKind: payload.entity_kind,
    entityId: payload.entity_id,
  });
}

function handleProposal(
  projection: Projection,
  proposalEventId: string,
  proposer: string | null,
  proposedAt: string,
  payload: ProposalEnvelopePayload,
  changes: ProjectionChange[],
): void {
  const pending: PendingProposal = {
    proposalEventId,
    payload: payload.proposal,
    proposer,
    proposedAt,
    perParticipantVotes: new Map(),
  };
  projection.addPendingProposal(pending);
  changes.push({ kind: 'pending-proposal-added', proposalId: proposalEventId });

  // Per ADR 0030 §6 + §7 + `pf_projection_facet_status_refactor`:
  // a facet-valued proposal sets a new candidate value on the targeted
  // facet AND clears the prior per-participant vote map (the old votes
  // were votes against the *old* candidate; the new candidate is a
  // fresh proposal that needs fresh agreement). Withdrawals are NOT
  // cleared — a withdraw-agreement records a separate gesture against
  // the committed value; a new candidate landing doesn't change the
  // historical fact that the participant withdrew. The commit marker
  // is also left in place; the derivation reads
  // `committedCandidateValue !== candidateValue` as "the commit is
  // stale; the current candidate has not (yet) been committed."
  //
  // Structural proposals (`decompose`, `interpretive-split`,
  // `axiom-mark`, `meta-move`, `break-edge`, `amend-node`, `annotate`)
  // do not name a per-facet candidate value — `firstFacetTargetForVote`
  // returns `null` for them — and this branch leaves their facets
  // untouched. Multi-component sub-kinds (decompose / interpretive-
  // split) carry per-component classification values in their inline
  // payload that DO populate the per-component classification facet's
  // candidate; that fan-out is handled below.
  const proposal = payload.proposal;
  const facetTarget = firstFacetTargetForVote(proposal);
  if (facetTarget !== null) {
    const facet = facetStateForTarget(projection, facetTarget);
    if (facet !== null) {
      const candidate = proposalCandidateValue(proposal);
      facet.candidateValue = candidate;
      facet.candidateProposalEventId = proposalEventId;
      facet.perParticipant.clear();
      // The agreement-layer status is reset to `'proposed'` here so
      // the snapshot wire shape (which exposes `FacetState.status`
      // verbatim) reads honestly while the new candidate is gathering
      // votes. The derivation does NOT rely on this field for the
      // pre-commit states — it reads the per-participant map directly.
      facet.status = 'proposed';
    }
  }

  // Per-component classification candidate fan-out for `decompose` /
  // `interpretive-split` proposals. Each component carries its own
  // classification value inline; the facet enters life with that
  // value as its candidate (votes accrue against the parent proposal
  // per ADR 0030 §9, but the facet's `candidateValue` is populated
  // so the derivation does not surface `'awaiting-proposal'`).
  if (proposal.kind === 'decompose') {
    for (const component of proposal.components) {
      const node = projection.getNode(component.node_id);
      if (node) {
        node.classificationFacet.candidateValue = component.classification;
        node.classificationFacet.candidateProposalEventId = proposalEventId;
      }
    }
  } else if (proposal.kind === 'interpretive-split') {
    for (const reading of proposal.readings) {
      const node = projection.getNode(reading.node_id);
      if (node) {
        node.classificationFacet.candidateValue = reading.classification;
        node.classificationFacet.candidateProposalEventId = proposalEventId;
      }
    }
  } else if (proposal.kind === 'capture-node') {
    // Per ADR 0030 §1 + §4: `capture-node` names the wording-facet
    // candidate inline; the preceding `node-created` event already
    // populated `wordingFacet.candidateValue`. Stamp the proposal event
    // id onto `candidateProposalEventId` so the broadcast listener's
    // `resolveFacetKeyedProposalId` can address the proposal when
    // facet-keyed votes / commits land against the (node, wording)
    // target — without this, `proposal-status` broadcasts for
    // capture-node wording votes are silently skipped and the
    // moderator's broadcast-derived `pendingProposalFacetStatus` cell
    // stays pinned at the initial 'proposed' frame even after every
    // current participant has voted agree.
    const node = projection.getNode(proposal.node_id);
    if (node) {
      node.wordingFacet.candidateProposalEventId = proposalEventId;
    }
  }
}

// Extract the candidate value the proposal names on its facet target.
// Mirrors `firstFacetTargetForVote`'s coverage — the four single-target
// facet-valued sub-kinds. Returns `null` for everything else (structural
// sub-kinds and multi-component sub-kinds; multi-component fans out
// per-component candidates in `handleProposal`'s decompose /
// interpretive-split arms above).
function proposalCandidateValue(proposal: ProposalPayload): unknown {
  switch (proposal.kind) {
    case 'classify-node':
      return proposal.classification;
    case 'set-node-substance':
      return proposal.value;
    case 'set-edge-substance':
      return proposal.value;
    case 'edit-wording':
      return proposal.new_wording;
    default:
      return null;
  }
}

// Resolve the (entity, facet) target(s) of a proposal payload.
//
// Owned by `per_facet_status_derivation` +
// `replay_decompose_commit_marks_component_classification_committed`.
//
// Returns a `readonly FacetTarget[]`:
//
//   - A 1-element array for the four single-target sub-kinds
//     (`classify-node`, `set-node-substance`, `set-edge-substance`,
//     `edit-wording`).
//   - An N-element array for the two multi-component sub-kinds
//     (`decompose` — one per component; `interpretive-split` — one per
//     reading). Each per-component target addresses the component's
//     classification facet; per D6 of the
//     `replay_decompose_commit_marks_component_classification_committed`
//     refinement (mirroring the broadcast-side D6), wording + substance
//     facets are NOT included — wording is set at `node-created` time
//     directly, and substance has no value until a future
//     `set-node-substance` proposal commits against the component.
//   - An empty array for the five purely-structural sub-kinds
//     (`axiom-mark`, `meta-move`, `break-edge`, `amend-node`,
//     `annotate`).
//
// The plural-helper shape mirrors the broadcast-side
// `facetTargetsForProposal` at `apps/server/src/ws/broadcast/proposal-status.ts`;
// see D2 of the refinement for the rename rationale (single-call-site loop
// avoids per-sub-kind branching at three handlers).
//
// Per the refinement's D4, per-component stamping uses the parent proposal
// event's id (`payload.proposal_id` in `handleCommit`'s scope), NOT a
// synthesized per-component id. Per D5, `committedAt` uses the commit
// event's `committed_at`.
interface FacetTarget {
  entityKind: 'node' | 'edge' | 'annotation';
  entityId: string;
  facet: FacetName;
}

function facetTargetsForProposal(proposal: ProposalPayload): readonly FacetTarget[] {
  switch (proposal.kind) {
    case 'capture-node':
      // Per ADR 0030 §1 + §4 + `pf_mod_node_card_classification_affordance`:
      // `capture-node` names the wording-facet candidate inline. The
      // replay-time projection threads the wording target so a
      // facet-keyed commit walk against this proposal resolves cleanly
      // (symmetric with the vote / commit / mark handlers).
      return [{ entityKind: 'node', entityId: proposal.node_id, facet: 'wording' }];
    case 'classify-node':
      return [{ entityKind: 'node', entityId: proposal.node_id, facet: 'classification' }];
    case 'set-node-substance':
      return [{ entityKind: 'node', entityId: proposal.node_id, facet: 'substance' }];
    case 'set-edge-substance':
      return [{ entityKind: 'edge', entityId: proposal.edge_id, facet: 'substance' }];
    case 'edit-wording':
      return [{ entityKind: 'node', entityId: proposal.node_id, facet: 'wording' }];
    case 'decompose':
      return proposal.components.map((component) => ({
        entityKind: 'node' as const,
        entityId: component.node_id,
        facet: 'classification' as const,
      }));
    case 'interpretive-split':
      return proposal.readings.map((reading) => ({
        entityKind: 'node' as const,
        entityId: reading.node_id,
        facet: 'classification' as const,
      }));
    default:
      // axiom-mark, meta-move, break-edge, amend-node, annotate —
      // purely-structural sub-kinds with no facet target.
      return [];
  }
}

// Per D2 of the refinement: `handleVote` and
// `handleMetaDisagreementMarked` target only the four single-target
// sub-kinds — votes / meta-disagreement on a decompose / interpretive-
// split apply to the parent proposal as a whole, not per-component
// facets (per-component vote-recording would be a category error per
// `docs/methodology.md`). The wrapper returns the single target for
// those four sub-kinds and `null` for everything else (including the
// two multi-component sub-kinds and the five structural sub-kinds).
function firstFacetTargetForVote(proposal: ProposalPayload): FacetTarget | null {
  switch (proposal.kind) {
    case 'classify-node':
    case 'set-node-substance':
    case 'set-edge-substance':
    case 'edit-wording': {
      const targets = facetTargetsForProposal(proposal);
      return targets[0] ?? null;
    }
    default:
      return null;
  }
}

function facetStateForTarget(
  projection: Projection,
  target: FacetTarget,
): FacetState<unknown> | null {
  if (target.entityKind === 'node') {
    const node = projection.getNode(target.entityId);
    if (!node) return null;
    if (target.facet === 'classification') return node.classificationFacet;
    if (target.facet === 'substance') return node.substanceFacet;
    if (target.facet === 'wording') return node.wordingFacet;
    return null;
  }
  if (target.entityKind === 'edge') {
    const edge = projection.getEdge(target.entityId);
    if (!edge) return null;
    if (target.facet === 'substance') return edge.substanceFacet;
    // Per ADR 0030 §5 + `pf_shape_facet_wire_vote`: the edge `shape`
    // facet is a first-class `FacetName` value; facet-keyed votes /
    // commits / meta-disagreement marks / withdrawals targeting the
    // edge's shape resolve to `shapeFacet` here.
    if (target.facet === 'shape') return edge.shapeFacet;
    return null;
  }
  if (target.entityKind === 'annotation') {
    const ann = projection.getAnnotation(target.entityId);
    if (!ann) return null;
    if (target.facet === 'wording') return ann.wordingFacet;
    if (target.facet === 'substance') return ann.substanceFacet;
    return null;
  }
  return null;
}

function handleVote(
  projection: Projection,
  payload: VotePayload,
  changes: ProjectionChange[],
): void {
  // Per ADR 0030 §2 + §9 + `pf_projection_replay_updates`: vote payloads
  // are a `target`-discriminated union. The facet-keyed arm addresses
  // the `(entity_kind, entity_id, facet)` triple directly; the proposal-
  // keyed arm addresses a structural proposal id. Each arm writes to a
  // different store on the projection:
  //
  //   - facet arm → `FacetState.perParticipant` on the targeted facet.
  //   - proposal arm → `PendingProposal.perParticipantVotes` for
  //     structural sub-kinds; OR the facet's `perParticipant` map for
  //     facet-valued sub-kinds (the legacy proposal-keyed arm the
  //     methodology engine emits today per its own
  //     `pf_vote_handler_facet_keyed` TODO).
  //
  // The methodology engine's vote handler still emits the proposal-keyed
  // arm for ALL votes (per `pf_vote_handler_facet_keyed`); the facet arm
  // here is the projection-side complement that will accept the new
  // shape once the engine starts emitting it. Both arms are exercised
  // by replay.test.ts.
  if (payload.target === 'facet') {
    const target: FacetTarget = {
      entityKind: payload.entity_kind,
      entityId: payload.entity_id,
      facet: payload.facet,
    };
    const facet = facetStateForTarget(projection, target);
    if (facet === null) {
      throw new ReplayError(
        `vote(facet): target ${payload.entity_kind}:${payload.entity_id} facet ${payload.facet} not present`,
      );
    }
    facet.perParticipant.set(payload.participant, {
      vote: payload.choice,
      // The facet-keyed arm carries no `proposal_id`; record the
      // proposal that supplied the current candidate (or empty string
      // for inline-candidate facets — wording / shape on creation —
      // where no proposal supplied it). `PerParticipantFacetState`'s
      // `proposalEventId` field is informational on this arm; the
      // derivation reads `vote` only.
      proposalEventId: facet.candidateProposalEventId ?? '',
      votedAt: payload.voted_at,
    });
    // Change-feed widening for facet-keyed vote events lands in the
    // downstream change-feed task (the existing `VoteRecordedChange`
    // discriminator keys by `proposalId`, which the facet arm does not
    // carry). Snapshot consumers walk the projection directly and see
    // the updated `perParticipant` map; the derivation surfaces the
    // status flip on the next `deriveFacetStatus` call.
    return;
  }

  // Proposal-keyed arm — the legacy shape the methodology engine emits
  // for both structural sub-kinds AND facet-valued sub-kinds today.
  // Look up the proposal in pending OR committed (a withdraw-style
  // post-commit vote — kept for back-compat until the downstream
  // engine task migrates the facet-valued vote path).
  const pending = projection.getPendingProposal(payload.proposal_id);
  const committed = pending ? null : projection.getCommittedProposal(payload.proposal_id);
  if (pending === undefined && committed === undefined) {
    throw new ReplayError(
      `vote: proposal ${payload.proposal_id} is neither pending nor committed in this projection`,
    );
  }
  const proposalPayload: ProposalPayload = pending ? pending.payload : committed!.payload;

  // Per ADR 0030 §3 + `pf_facet_keyed_vote_payload`: the `vote.choice`
  // enum is `'agree' | 'dispute'`; withdrawal is its own first-class
  // event kind. `pf_unit_test_audit` retired the legacy `'withdraw'`
  // arm from the `PerParticipantVote` union, so this is now a same-type
  // assignment (the union narrowed to match the wire schema).
  const vote: PerParticipantVote = payload.choice;
  changes.push({
    kind: 'vote-recorded',
    proposalId: payload.proposal_id,
    participantId: payload.participant,
    vote,
  });

  // Project the vote into the affected facet's per-participant state
  // for the four facet-targeting proposal sub-kinds. Other sub-kinds
  // (axiom-mark, decompose, interpretive-split, meta-move,
  // break-edge, amend-node, annotate) are structural — their per-
  // participant agreement state is owned by their downstream
  // methodology-engine tasks; this dispatcher does not touch a
  // facet for them. Per D2 of
  // `replay_decompose_commit_marks_component_classification_committed`,
  // votes against decompose / interpretive-split target the parent
  // proposal as a whole, so the `firstFacetTargetForVote` wrapper
  // returns `null` for those sub-kinds even though the plural helper
  // returns N per-component targets.
  const target = firstFacetTargetForVote(proposalPayload);
  if (target !== null) {
    const facet = facetStateForTarget(projection, target);
    if (facet === null) {
      throw new ReplayError(
        `vote: target entity ${target.entityKind}:${target.entityId} for facet ${target.facet} not present`,
      );
    }
    facet.perParticipant.set(payload.participant, {
      vote,
      proposalEventId: payload.proposal_id,
      votedAt: payload.voted_at,
    });
    return;
  }
  // Structural sub-kind — no per-facet target. Record the vote on the
  // pending proposal's `perParticipantVotes` map so the commit handler's
  // unanimous-agree walk has a state to consult. The four facet-targeting
  // sub-kinds returned a non-null target above and never reach this branch.
  // Withdraw / dispute / re-vote all overwrite the entry in place, matching
  // the per-facet semantics on the four facet-targeting sub-kinds.
  if (pending !== undefined) {
    pending.perParticipantVotes.set(payload.participant, {
      vote,
      proposalEventId: payload.proposal_id,
      votedAt: payload.voted_at,
    });
  }
}

// Clear every pending proposal whose payload targets the given facet,
// emitting one `pending-proposal-cleared` change-feed entry per
// removal. Called from `handleCommit` / `handleMetaDisagreementMarked`
// after the targeted facet is stamped.
//
// Per ADR 0030 §2 + §7 + §9: a commit or meta-disagreement-marked
// landing on a facet resolves EVERY pending proposal whose payload
// names that facet — the methodology engine's `checkUnanimousAgreeFacet`
// (apps/server/src/methodology/handlers/commit.ts) would reject a
// subsequent commit attempt on any such proposal with
// `'proposal-already-committed'` / `'proposal-already-meta-disagreement'`,
// so leaving them in the `pendingProposals` bucket misleads downstream
// readers (notably the moderator's pending-proposals pane, which is
// hydrated from `snapshot.projection.pendingProposals`).
//
// Collect the ids before removing so the mutation does not invalidate
// the iterator. The sweep is a no-op when no pending proposal targets
// the facet (e.g. an inline-candidate wording facet committed without
// ever having a `proposal` event).
function clearPendingProposalsForFacet(
  projection: Projection,
  target: FacetTarget,
  reason: 'commit' | 'meta-disagreement',
  changes: ProjectionChange[],
): void {
  const matchingIds: string[] = [];
  for (const pending of projection.pendingProposals()) {
    for (const candidate of facetTargetsForProposal(pending.payload)) {
      if (
        candidate.entityKind === target.entityKind &&
        candidate.entityId === target.entityId &&
        candidate.facet === target.facet
      ) {
        matchingIds.push(pending.proposalEventId);
        break;
      }
    }
  }
  for (const id of matchingIds) {
    projection.removePendingProposal(id);
    changes.push({ kind: 'pending-proposal-cleared', proposalId: id, reason });
  }
}

function handleCommit(
  projection: Projection,
  payload: CommitPayload,
  changes: ProjectionChange[],
): void {
  // Per ADR 0030 §2 + §9 + `pf_projection_replay_updates`: commit
  // payloads are a `target`-discriminated union. Each arm writes to a
  // different store on the projection:
  //
  //   - facet arm → stamps `committedAt` + `committedCandidateValue` on
  //     the targeted `FacetState` and pins the agreement-layer mirror
  //     fields (`facet.value`, `facet.status`). NO `PendingProposal` to
  //     remove (the facet-keyed commit hangs off the facet itself, not
  //     a proposal id).
  //   - proposal arm → applies the structural commit effect via
  //     `applyCommittedProposal`, stamps per-target facets with the
  //     commit marker (the legacy proposal-keyed arm the methodology
  //     engine emits today per its own `pf_commit_handler_facet_keyed`
  //     TODO), removes the pending proposal, and records the
  //     committed-proposal record.
  //
  // The methodology engine's commit handler still emits the proposal-
  // keyed arm for ALL commits (per `pf_commit_handler_facet_keyed`); the
  // facet arm here is the projection-side complement ready to accept the
  // new shape once the engine starts emitting it. Both arms are
  // exercised by replay.test.ts.
  if (payload.target === 'facet') {
    const target: FacetTarget = {
      entityKind: payload.entity_kind,
      entityId: payload.entity_id,
      facet: payload.facet,
    };
    const facet = facetStateForTarget(projection, target);
    if (facet === null) {
      throw new ReplayError(
        `commit(facet): target ${payload.entity_kind}:${payload.entity_id} facet ${payload.facet} not present`,
      );
    }
    if (payload.carried_from_edge_id !== undefined) {
      // ADR 0046 substance carry — an interpretive-split commit minted
      // this edge as a mirror of a parent edge whose substance was
      // already committed. Resolve the referenced edge (the commit-time
      // fan-out sequences this event BEFORE the split's proposal-keyed
      // commit, so the parent edge is still in place) and land this
      // facet in the same terminal state, copying its committed value.
      // Per-participant vote state is NOT copied — provenance lives in
      // the event field; the facet behaves like any committed facet
      // afterwards (withdrawal supersedes normally).
      const sourceFacet = facetStateForTarget(projection, {
        entityKind: 'edge',
        entityId: payload.carried_from_edge_id,
        facet: payload.facet,
      });
      if (sourceFacet === null) {
        throw new ReplayError(
          `commit(facet): carried_from_edge_id ${payload.carried_from_edge_id} does not resolve to an edge facet in this projection`,
        );
      }
      const carriedValue = sourceFacet.committedCandidateValue ?? sourceFacet.value;
      facet.candidateValue = carriedValue;
      facet.committedAt = payload.committed_at;
      facet.committedCandidateValue = carriedValue;
      facet.value = carriedValue;
      facet.status = 'agreed';
      clearPendingProposalsForFacet(projection, target, 'commit', changes);
      // Unlike the generic facet arm below, the carried value is known
      // string-shaped (edge substance: 'agreed' | 'disputed'), so the
      // change-feed entry rides today's string-typed
      // `FacetUpdatedChange` without the deferred widening.
      changes.push({
        kind: 'facet-updated',
        entityKind: payload.entity_kind,
        entityId: payload.entity_id,
        facet: payload.facet,
        value: String(carriedValue),
        status: 'agreed',
      });
      return;
    }
    // Pin the commit marker against the facet's current candidate. The
    // derivation reads `committedCandidateValue !== candidateValue` as
    // "a later proposal has superseded the committed candidate." The
    // agreement-layer mirror (`facet.value`, `facet.status`) is updated
    // in lockstep so snapshot consumers (which read the mirror) and
    // derivation consumers (which read the candidate fields) agree.
    facet.committedAt = payload.committed_at;
    facet.committedCandidateValue = facet.candidateValue;
    facet.value = facet.candidateValue;
    facet.status = 'agreed';
    // Sweep every pending proposal whose payload names this facet — they
    // are now unreachable (the engine's `checkUnanimousAgreeFacet` would
    // reject a subsequent commit attempt with `'proposal-already-committed'`).
    clearPendingProposalsForFacet(projection, target, 'commit', changes);
    // Change-feed widening for facet-keyed commit events lands in the
    // downstream change-feed task (`FacetUpdatedChange` keys by
    // `string`-typed value today; pinning the facet-keyed commit's
    // generic candidate value through the change-feed requires a
    // discriminator widening). Snapshot consumers walk the projection
    // directly; the derivation surfaces `'committed'` on the next read.
    return;
  }

  const pending = projection.getPendingProposal(payload.proposal_id);
  if (pending === undefined) {
    throw new ReplayError(
      `commit: proposal ${payload.proposal_id} is not pending in this projection`,
    );
  }
  // Capture the facet targets BEFORE applying the structural commit;
  // some sub-kinds (e.g. edit-wording restructure) flip parent visibility
  // and the facet lookup helper depends on the node still being addressable.
  const facetTargets = facetTargetsForProposal(pending.payload);
  applyCommittedProposal(projection, pending.payload, payload, changes);

  // Record the commit on the affected facet(s)'
  // `committedProposalEventId` and `committedAt` so `deriveFacetStatus`
  // can identify "was committed once" without a log re-walk. Owned by
  // `per_facet_status_derivation` +
  // `replay_decompose_commit_marks_component_classification_committed`.
  //
  // The four single-target sub-kinds stamp one facet; the two multi-
  // component sub-kinds (`decompose`, `interpretive-split`) stamp N
  // per-component classification facets with the SAME
  // `(committedProposalEventId, committedAt)` pair — the parent
  // proposal commits ONCE, expressed N times for the N components
  // (receivers correlate per-component via `node.id`, per D4 of the
  // refinement). The five structural sub-kinds return `[]` from
  // `facetTargetsForProposal` and stamp nothing.
  for (const target of facetTargets) {
    const facet = facetStateForTarget(projection, target);
    if (facet !== null) {
      facet.committedProposalEventId = payload.proposal_id;
      facet.committedAt = payload.committed_at;
      // Per ADR 0030 Consequences + `pf_projection_facet_status_refactor`:
      // pin the value at commit time so the derivation can detect a
      // later proposal that supersedes the committed candidate (a fresh
      // candidate landing on the facet leaves the commit marker in
      // place but no longer matches the candidate; the derivation reads
      // `committedCandidateValue !== candidateValue` as "the commit is
      // stale"). The facet's `candidateValue` is the source of truth
      // here — `facet.value` is the agreement-layer mirror, populated
      // by `applyCommittedProposal` for the four facet-valued
      // sub-kinds and may lag the candidate in some edge cases.
      facet.committedCandidateValue = facet.candidateValue;
    }
  }

  projection.addCommittedProposal({
    proposalEventId: payload.proposal_id,
    payload: pending.payload,
    committedAt: payload.committed_at,
    // The wire payload's `committed_by` per ADR 0030 §9 maps onto the
    // projection's pre-existing `moderator` field — the field-rename is
    // wire-level only; the projection's internal shape is unchanged.
    moderator: payload.committed_by,
  });

  projection.removePendingProposal(payload.proposal_id);
  changes.push({
    kind: 'pending-proposal-cleared',
    proposalId: payload.proposal_id,
    reason: 'commit',
  });
  // For facet-valued proposals, the commit also resolves the facet for
  // any sibling proposal targeting it (per ADR 0030 §7 a new facet-valued
  // proposal supersedes the prior candidate as the facet's current value
  // but leaves the predecessor's `PendingProposal` record sitting in the
  // bucket; the commit on the superseder resolves the facet for both).
  // Structural sub-kinds return an empty `facetTargets` and the sweep
  // is a no-op.
  for (const target of facetTargets) {
    clearPendingProposalsForFacet(projection, target, 'commit', changes);
  }
}

function handleMetaDisagreementMarked(
  projection: Projection,
  payload: MetaDisagreementMarkedPayload,
  changes: ProjectionChange[],
): void {
  // Per ADR 0030 §2 + §9 + `pf_projection_replay_updates`: meta-
  // disagreement-marked payloads are a `target`-discriminated union.
  // Each arm writes to a different store on the projection:
  //
  //   - facet arm → flips `FacetState.metaDisagreement = true` on the
  //     targeted facet (and pins the agreement-layer status mirror).
  //     NO `PendingProposal` to remove (the facet-keyed mark hangs off
  //     the facet itself, not a proposal id).
  //   - proposal arm → removes the pending proposal, records it in
  //     `unresolvedMetaDisagreements`, AND flips the facet's
  //     `metaDisagreement` flag for facet-valued sub-kinds (the legacy
  //     proposal-keyed arm the methodology engine emits today per its
  //     own `pf_meta_disagreement_handler_facet_keyed` TODO).
  //
  // Both arms are exercised by replay.test.ts.
  if (payload.target === 'facet') {
    const target: FacetTarget = {
      entityKind: payload.entity_kind,
      entityId: payload.entity_id,
      facet: payload.facet,
    };
    const facet = facetStateForTarget(projection, target);
    if (facet === null) {
      throw new ReplayError(
        `meta-disagreement-marked(facet): target ${payload.entity_kind}:${payload.entity_id} facet ${payload.facet} not present`,
      );
    }
    facet.metaDisagreement = true;
    facet.status = 'meta-disagreement';
    // Sweep every pending proposal whose payload names this facet —
    // they are now unreachable (the engine's `checkUnanimousAgreeFacet`
    // would reject a subsequent commit attempt with
    // `'proposal-already-meta-disagreement'`).
    clearPendingProposalsForFacet(projection, target, 'meta-disagreement', changes);
    // Change-feed widening for facet-keyed meta-disagreement events
    // lands in the downstream change-feed task (`MetaDisagreementMarkedChange`
    // keys by `proposalId` which the facet arm does not carry).
    return;
  }

  const pending = projection.getPendingProposal(payload.proposal_id);
  if (pending === undefined) {
    throw new ReplayError(
      `meta-disagreement-marked: proposal ${payload.proposal_id} is not pending`,
    );
  }
  projection.markMetaDisagreement({
    proposalEventId: pending.proposalEventId,
    payload: pending.payload,
    proposer: pending.proposer,
    proposedAt: pending.proposedAt,
    // The wire payload's `marked_by` per ADR 0030 §9 maps onto the
    // projection's pre-existing `markedBy` field — the field-rename is
    // wire-level only; the projection's internal shape is unchanged.
    markedBy: payload.marked_by,
    markedAt: payload.marked_at,
  });

  // Transition the affected facet's underlying agreement state to
  // `meta-disagreement` for the four facet-targeting sub-kinds, so
  // `deriveFacetStatus` returns `meta-disagreement` directly. Owned
  // by `per_facet_status_derivation`. Per D2 of
  // `replay_decompose_commit_marks_component_classification_committed`,
  // meta-disagreement on a decompose / interpretive-split marks the
  // proposal as a whole (not per-component facets) — the
  // `firstFacetTargetForVote` wrapper returns `null` for those sub-
  // kinds.
  const target = firstFacetTargetForVote(pending.payload);
  if (target !== null) {
    const facet = facetStateForTarget(projection, target);
    if (facet !== null) {
      facet.status = 'meta-disagreement';
      facet.metaDisagreement = true;
    }
  }

  projection.removePendingProposal(payload.proposal_id);
  changes.push({ kind: 'meta-disagreement-marked', proposalId: payload.proposal_id });
  changes.push({
    kind: 'pending-proposal-cleared',
    proposalId: payload.proposal_id,
    reason: 'meta-disagreement',
  });
  // For facet-valued proposals, the meta-disagreement mark also
  // resolves the facet for any sibling proposal targeting it (per the
  // same supersession argument the commit arm uses above). Structural
  // sub-kinds return an empty target list and the sweep is a no-op.
  for (const sweepTarget of facetTargetsForProposal(pending.payload)) {
    clearPendingProposalsForFacet(projection, sweepTarget, 'meta-disagreement', changes);
  }
}

// Per ADR 0030 §3 + `pf_projection_facet_status_refactor`:
// `withdraw-agreement` is a first-class event kind, distinct from the
// old `vote.choice = 'withdraw'` arm. The handler records the
// participant's withdrawal against the target `(entity, facet)` pair;
// the derivation reads the per-facet `withdrawals` set to surface
// `'withdrawn'` when the withdrawal lands on a committed candidate.
// The methodology engine's invariant ("withdraw only valid against a
// committed facet") is enforced at the propose / vote handlers
// upstream; this projection handler trusts the validated event.
function handleWithdrawAgreement(
  projection: Projection,
  payload: WithdrawAgreementPayload,
  _changes: ProjectionChange[],
): void {
  const target: FacetTarget = {
    entityKind: payload.entity_kind,
    entityId: payload.entity_id,
    facet: payload.facet,
  };
  const facet = facetStateForTarget(projection, target);
  if (facet === null) {
    throw new ReplayError(
      `withdraw-agreement: target ${payload.entity_kind}:${payload.entity_id} facet ${payload.facet} not present`,
    );
  }
  facet.withdrawals.add(payload.participant);
  // No `ProjectionChange` variant for withdraw-agreement yet — the
  // change-feed widening lands in a downstream task that grows the
  // `ProjectionChange` discriminator. The status flip from
  // `'committed'` → `'withdrawn'` is observable via re-derivation;
  // callers consuming `deriveFacetStatus` see the new status on the
  // next call. (Snapshot consumers walk the projection directly and
  // see the withdrawal set on the facet.)
}

// Per ADR 0037: `proposal-withdrawn` is the proposal-keyed terminal
// marker for the *withdrawn* disposition, emitted by the
// `withdraw-proposal` handler iff the withdraw was otherwise log-silent
// (zero `entity-removed` events). The projection arm mirrors the
// commit / meta-disagreement proposal arms' one-line termination:
// drop the proposal from `pendingProposals` so the pending row clears
// on every read surface. This also closes the latent "withdrawn
// proposal lingers in `pendingProposals`" defect for the zero-emission
// case — a re-withdraw now correctly fails `proposal-not-found`
// (`findProposal` returns `null` after this).
function handleProposalWithdrawn(
  projection: Projection,
  payload: ProposalWithdrawnEventPayload,
  changes: ProjectionChange[],
): void {
  const pending = projection.getPendingProposal(payload.proposal_id);
  if (pending === undefined) {
    // A well-formed log only carries a `proposal-withdrawn` event for a
    // proposal that was pending at withdraw-time (the handler rejects a
    // re-withdraw with `proposal-not-found` before appending), so this
    // mirrors the meta-disagreement arm's strict guard.
    throw new ReplayError(`proposal-withdrawn: proposal ${payload.proposal_id} is not pending`);
  }
  projection.removePendingProposal(payload.proposal_id);
  changes.push({
    kind: 'pending-proposal-cleared',
    proposalId: payload.proposal_id,
    reason: 'withdraw',
  });
}

function handleSnapshotCreated(
  projection: Projection,
  payload: SnapshotCreatedPayload,
  createdAt: string,
  changes: ProjectionChange[],
): void {
  projection.addSnapshot({
    snapshotId: payload.snapshot_id,
    label: payload.label,
    logPosition: payload.log_position,
    createdAt,
  });
  changes.push({
    kind: 'snapshot-added',
    snapshotId: payload.snapshot_id,
    label: payload.label,
    logPosition: payload.log_position,
  });
}

// ---------------------------------------------------------------
// Per-proposal-sub-kind structural effects (commit handlers).
//
// Each handler applies the visible-graph structural effect of the
// committed proposal. Methodology semantics (agreement-state
// fan-out, axiom-mark per-participant invariants, decompose-
// component edge rebinding, meta-move rendering) live downstream
// in `data_and_methodology.methodology_engine.*` and are flagged
// with TODO comments here.
// ---------------------------------------------------------------

function applyCommittedProposal(
  projection: Projection,
  proposal: ProposalPayload,
  // Narrowed to the proposal-keyed arm of the discriminated commit
  // payload per ADR 0030 §9. The facet-keyed arm at `handleCommit`'s
  // call site does NOT route through this helper — facet-keyed commits
  // stamp the facet directly without applying a structural effect (the
  // structural effect is what `applyCommittedProposal` exists for, and
  // facet-keyed sub-kinds — `classify-node` / `set-node-substance` /
  // `set-edge-substance` / `edit-wording` — have no proposal-payload
  // structural fan-out beyond the facet write itself).
  commit: ProposalCommitPayload,
  changes: ProjectionChange[],
): void {
  switch (proposal.kind) {
    case 'classify-node': {
      const node = projection.getNode(proposal.node_id);
      if (!node) {
        throw new ReplayError(`commit/classify-node: node ${proposal.node_id} not present`);
      }
      node.classificationFacet.value = proposal.classification;
      node.classificationFacet.status = 'agreed';
      // TODO(per_facet_status_derivation): populate
      // `classificationFacet.perParticipant` from the votes that
      // produced this commit.
      changes.push({
        kind: 'facet-updated',
        entityKind: 'node',
        entityId: proposal.node_id,
        facet: 'classification',
        value: proposal.classification,
        status: 'agreed',
      });
      return;
    }
    case 'set-node-substance': {
      const node = projection.getNode(proposal.node_id);
      if (!node) {
        throw new ReplayError(`commit/set-node-substance: node ${proposal.node_id} not present`);
      }
      node.substanceFacet.value = proposal.value;
      node.substanceFacet.status = 'agreed';
      changes.push({
        kind: 'facet-updated',
        entityKind: 'node',
        entityId: proposal.node_id,
        facet: 'substance',
        value: proposal.value,
        status: 'agreed',
      });
      return;
    }
    case 'set-edge-substance': {
      const edge = projection.getEdge(proposal.edge_id);
      if (!edge) {
        throw new ReplayError(`commit/set-edge-substance: edge ${proposal.edge_id} not present`);
      }
      edge.substanceFacet.value = proposal.value;
      edge.substanceFacet.status = 'agreed';
      changes.push({
        kind: 'facet-updated',
        entityKind: 'edge',
        entityId: proposal.edge_id,
        facet: 'substance',
        value: proposal.value,
        status: 'agreed',
      });
      return;
    }
    case 'edit-wording': {
      if (proposal.edit_kind === 'reword') {
        const node = projection.getNode(proposal.node_id);
        if (!node) {
          throw new ReplayError(
            `commit/edit-wording(reword): node ${proposal.node_id} not present`,
          );
        }
        node.wording = proposal.new_wording;
        node.wordingFacet.value = proposal.new_wording;
        node.wordingFacet.status = 'agreed';
        changes.push({
          kind: 'node-wording-updated',
          nodeId: proposal.node_id,
          wording: proposal.new_wording,
        });
        changes.push({
          kind: 'facet-updated',
          entityKind: 'node',
          entityId: proposal.node_id,
          facet: 'wording',
          value: proposal.new_wording,
          status: 'agreed',
        });
        return;
      }
      // restructure: supersede the old node; the matching
      // `node-created` event for `new_node_id` ran independently
      // (per docs/data-model.md — a paired node-created event).
      // TODO(reword_vs_restructure): edge rebinding semantics —
      // edges to the old node do not auto-follow per the data
      // model; the methodology engine renders the consequences.
      const oldNode = projection.getNode(proposal.node_id);
      if (!oldNode) {
        throw new ReplayError(
          `commit/edit-wording(restructure): old node ${proposal.node_id} not present`,
        );
      }
      projection.setNodeVisible(proposal.node_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'node',
        entityId: proposal.node_id,
        visible: false,
      });
      const replacement = projection.getNode(proposal.new_node_id);
      if (!replacement) {
        throw new ReplayError(
          `commit/edit-wording(restructure): new node ${proposal.new_node_id} not present — paired node-created should run before this commit`,
        );
      }
      // The replacement node is created via its own
      // `node-created` event with `wording = new_wording`; its
      // visibility defaults to `true`. No further work here.
      return;
    }
    case 'decompose': {
      // Commit-arm intentionally does NOT mint component nodes — they entered at propose-time per ADR 0027 §1 + §2.
      const parent = projection.getNode(proposal.parent_node_id);
      if (!parent) {
        throw new ReplayError(`commit/decompose: parent ${proposal.parent_node_id} not present`);
      }
      projection.setNodeVisible(proposal.parent_node_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'node',
        entityId: proposal.parent_node_id,
        visible: false,
      });
      return;
    }
    case 'interpretive-split': {
      // Commit-arm intentionally does NOT mint reading nodes — they entered at propose-time per ADR 0027 §1 + §2.
      const parent = projection.getNode(proposal.parent_node_id);
      if (!parent) {
        throw new ReplayError(
          `commit/interpretive-split: parent ${proposal.parent_node_id} not present`,
        );
      }
      projection.setNodeVisible(proposal.parent_node_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'node',
        entityId: proposal.parent_node_id,
        visible: false,
      });
      return;
    }
    case 'axiom-mark': {
      // TODO(axiom_mark_logic): per-participant axiom-mark
      // invariants and the consequences for cycle-resolution
      // routing live in the methodology engine. Structurally we
      // record the (node, participant) pair on the projection.
      const node = projection.getNode(proposal.node_id);
      if (!node) {
        throw new ReplayError(`commit/axiom-mark: node ${proposal.node_id} not present`);
      }
      node.axiomMarks.set(proposal.participant, {
        proposalEventId: commit.proposal_id,
        markedAt: commit.committed_at,
      });
      changes.push({
        kind: 'axiom-mark-added',
        nodeId: proposal.node_id,
        participantId: proposal.participant,
      });
      return;
    }
    case 'meta-move': {
      // No-op on the read side. A committed meta-move materializes as an
      // annotation, but the annotation is created by a separate
      // `annotation-created` event emitted at commit time by
      // `buildStructuralEventsForCommit` (write side) and applied by
      // `handleAnnotationCreated` above. This arm must NOT also create
      // an annotation — doing so would double-create (the matching
      // `handleAnnotationCreated` would throw on the duplicate id) and
      // would re-mint a non-persisted id on every replay.
      // Refinement: tasks/refinements/data-and-methodology/meta_move_commit_logic.md
      return;
    }
    case 'break-edge': {
      const edge = projection.getEdge(proposal.edge_id);
      if (!edge) {
        throw new ReplayError(`commit/break-edge: edge ${proposal.edge_id} not present`);
      }
      projection.setEdgeVisible(proposal.edge_id, false);
      changes.push({
        kind: 'visibility-changed',
        entityKind: 'edge',
        entityId: proposal.edge_id,
        visible: false,
      });
      return;
    }
    case 'amend-node': {
      // TODO(amend_node_logic): contradiction-resolution path —
      // the methodology engine determines whether amend produces
      // a wording change or a structural rewrite. For M1 we
      // mirror reword semantics (in-place wording update).
      const node = projection.getNode(proposal.node_id);
      if (!node) {
        throw new ReplayError(`commit/amend-node: node ${proposal.node_id} not present`);
      }
      node.wording = proposal.new_content;
      node.wordingFacet.value = proposal.new_content;
      node.wordingFacet.status = 'agreed';
      changes.push({
        kind: 'node-wording-updated',
        nodeId: proposal.node_id,
        wording: proposal.new_content,
      });
      changes.push({
        kind: 'facet-updated',
        entityKind: 'node',
        entityId: proposal.node_id,
        facet: 'wording',
        value: proposal.new_content,
        status: 'agreed',
      });
      return;
    }
    case 'annotate': {
      // TODO(annotation_logic): the annotation's own facet
      // lifecycle (vote / commit / withdraw on the annotation
      // itself) is owned by `annotation_logic`. Here we just
      // structurally land the annotation on the target. The
      // annotation id, like meta-move's, isn't carried in the
      // proposal payload — for v1 the annotation-create path
      // goes through a paired `annotation-created` event the
      // methodology engine emits, so this branch leaves
      // structural placement to that flow. For M1 we no-op.
      return;
    }
  }
}

// ---------------------------------------------------------------
// Public dispatcher and replay entry point.
// ---------------------------------------------------------------

export function applyEvent(projection: Projection, event: Event): ProjectionChange[] {
  if (event.sessionId !== projection.sessionId) {
    throw new ReplayError(
      `event ${event.id} session mismatch: event.sessionId=${event.sessionId}, projection.sessionId=${projection.sessionId}`,
    );
  }

  // Sequence-gap / replay / out-of-order check. The contract is
  // "the next event's sequence is exactly lastAppliedSequence + 1."
  // Anything else throws; the throw fires BEFORE any handler
  // mutation so the projection is unchanged.
  const expectedSequence = projection.lastAppliedSequence + 1;
  if (event.sequence !== expectedSequence) {
    throw new OutOfOrderEventError(expectedSequence, event.sequence);
  }

  const changes: ProjectionChange[] = [];
  try {
    switch (event.kind) {
      case 'session-created':
        handleSessionCreated(projection, event.payload, changes);
        break;
      case 'session-ended':
        handleSessionEnded(projection, event.payload, changes);
        break;
      case 'session-restarted':
        handleSessionRestarted(projection, changes);
        break;
      case 'participant-joined':
        handleParticipantJoined(projection, event.payload, changes);
        break;
      case 'participant-left':
        handleParticipantLeft(projection, event.payload, changes);
        break;
      case 'node-created':
        handleNodeCreated(projection, event.payload, changes);
        break;
      case 'edge-created':
        handleEdgeCreated(projection, event.payload, changes);
        break;
      case 'annotation-created':
        handleAnnotationCreated(projection, event.payload, changes);
        break;
      case 'entity-included':
        handleEntityIncluded(projection, event.payload, changes);
        break;
      case 'proposal':
        handleProposal(projection, event.id, event.actor, event.createdAt, event.payload, changes);
        break;
      case 'vote':
        handleVote(projection, event.payload, changes);
        break;
      case 'commit':
        handleCommit(projection, event.payload, changes);
        break;
      case 'meta-disagreement-marked':
        handleMetaDisagreementMarked(projection, event.payload, changes);
        break;
      case 'snapshot-created':
        handleSnapshotCreated(projection, event.payload, event.createdAt, changes);
        break;
      case 'entity-removed':
        handleEntityRemoved(projection, event.payload, changes);
        break;
      case 'session-mode-changed':
        handleSessionModeChanged(projection, event.payload, changes);
        break;
      case 'withdraw-agreement':
        handleWithdrawAgreement(projection, event.payload, changes);
        break;
      case 'proposal-withdrawn':
        handleProposalWithdrawn(projection, event.payload, changes);
        break;
    }
  } catch (cause) {
    // Atomicity floor: the per-handler mutation might have
    // partially mutated the projection before the throw. We do
    // not roll back here — the storage layer's mutators each
    // throw if they hit an invariant, and the handlers above are
    // straight-line code. A mid-handler throw leaves the
    // projection in whatever state the storage-layer mutators
    // landed; the caller's recovery story is to discard the
    // projection and rebuild from the event log via
    // `projectFromLog` (which is the safe path for any
    // projection-level fault). Critically we do NOT advance
    // `lastAppliedSequence` on a failed apply.
    if (cause instanceof ReplayError) throw cause;
    if (cause instanceof ProjectionInvariantError) {
      throw new ReplayError(
        `event ${event.id} (${event.kind}, sequence=${event.sequence}): ${cause.message}`,
        { cause },
      );
    }
    throw cause;
  }

  projection.setLastAppliedSequence(event.sequence);
  return changes;
}

// ---------------------------------------------------------------
// Cross-session borrowed-entity loader seam.
// ---------------------------------------------------------------
//
// A *borrowed* entity is a node / edge / annotation a session
// references via an `entity-included(<kind>)` event without ever having
// created it in its own log — the `<kind>-created` event lives in the
// *source* session's log (per `xsession_inclusion_render_loader` and its
// edge/annotation successor `xsession_inclusion_edge_annotation_render_loader`).
// The destination projection therefore has no entity to satisfy
// `handleEntityIncluded`'s presence check, which throws. The read-side
// loader closes that gap: it collects the borrowed ids per kind, resolves
// their content (and their transitive dependencies) from the global
// `nodes` / `edges` / `annotations` tables, and seeds each into the
// projection *just-in-time* — immediately before its `entity-included`
// event — so the entity appears at the citation point, not from sequence
// 0 (Decision D1).
//
// **Transitive closure** (Decision D2). A cited edge is not
// self-contained: it needs its endpoint node(s)/annotation(s) present
// before `addEdge`. A cited annotation needs its target node/edge before
// `addAnnotation`, and a target edge needs its own endpoints. These
// transitive dependencies carry *no* `entity-included` event of their
// own, so the pure collector cannot see them — the DB resolver discovers
// them by following the cited entity's FK columns to a fixpoint, and the
// seed step below walks the closure dependencies-first via a recursive,
// guarded post-order DFS. The `getX(…) === undefined` guard both dedups a
// shared dependency and skips a native (or already-seeded) one.
//
// **Why seed storage instead of splicing a synthetic `*-created` event**
// — the dispatcher enforces a *dense* sequence
// (`event.sequence === lastAppliedSequence + 1`) and derives
// `lastAppliedSequence` from the real stream, which catch-up returns to
// the client as its reconnect cursor. A synthetic sequence-bearing event
// breaks the density check or inflates the cursor; seeding the
// `addNode` / `addEdge` / `addAnnotation` mutation directly touches no
// sequence numbers and keeps the cursor truthful (Decision D1).

/**
 * The resolved content of a borrowed node — exactly the `addNode` seed
 * shape `handleNodeCreated` builds from a `node-created` payload. The
 * loader resolves these from the global `nodes` table by id.
 */
export interface BorrowedNode {
  readonly id: string;
  readonly wording: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

/**
 * The resolved content of a borrowed edge — exactly the `addEdge` seed
 * shape `handleEdgeCreated` builds. Each endpoint slot is a node id XOR
 * an annotation id (the polymorphic-endpoint invariant); the non-null
 * slots are this edge's transitive dependencies.
 */
export interface BorrowedEdge {
  readonly id: string;
  readonly role: EdgeRole;
  readonly sourceNodeId: string | null;
  readonly sourceAnnotationId: string | null;
  readonly targetNodeId: string | null;
  readonly targetAnnotationId: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
}

/**
 * The resolved content of a borrowed annotation — exactly the
 * `addAnnotation` seed shape `handleAnnotationCreated` builds. The target
 * is a node id XOR an edge id; the non-null slot is this annotation's
 * transitive dependency.
 */
export interface BorrowedAnnotation {
  readonly id: string;
  readonly kind: AnnotationKind;
  readonly content: string;
  readonly targetNodeId: string | null;
  readonly targetEdgeId: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
}

/**
 * The pre-resolved borrowed-entity closure, keyed by entity id per kind.
 * Built by the DB resolver (`loadBorrowedEntities`,
 * `../events/borrowed-entities.ts`) and handed to `projectFromLog` /
 * `projectAtPosition` as their `borrowed` argument. Holds both the
 * directly-cited entities and every transitive dependency the seed step
 * needs.
 */
export interface BorrowedEntities {
  readonly nodes: ReadonlyMap<string, BorrowedNode>;
  readonly edges: ReadonlyMap<string, BorrowedEdge>;
  readonly annotations: ReadonlyMap<string, BorrowedAnnotation>;
}

/** The borrowed entity ids a log references, partitioned by kind. */
export interface BorrowedEntityIds {
  readonly nodes: Set<string>;
  readonly edges: Set<string>;
  readonly annotations: Set<string>;
}

/**
 * Collect the entity ids a log *borrows* per kind — each referenced by an
 * `entity-included(<kind>)` event with no earlier in-log
 * `<kind>-created` for the same id. An entity created earlier in the same
 * log is *native* (its handler already added it); re-seeding it would
 * trip the storage layer's already-present invariant, so it is
 * deliberately excluded.
 *
 * Only *directly cited* ids surface here — transitive dependencies (an
 * edge's endpoints, an annotation's target) carry no `entity-included`
 * event, so the DB resolver discovers them by following FK columns
 * (Decision D2). Pure (no DB) so the projection fold stays unit-testable
 * without a database (ADR 0022). The DB resolve step lives in
 * `apps/server/src/events/borrowed-entities.ts`.
 */
export function collectBorrowedEntityIds(events: readonly Event[]): BorrowedEntityIds {
  const createdNodes = new Set<string>();
  const createdEdges = new Set<string>();
  const createdAnnotations = new Set<string>();
  const borrowed: BorrowedEntityIds = {
    nodes: new Set<string>(),
    edges: new Set<string>(),
    annotations: new Set<string>(),
  };
  for (const event of events) {
    switch (event.kind) {
      case 'node-created':
        createdNodes.add(event.payload.node_id);
        break;
      case 'edge-created':
        createdEdges.add(event.payload.edge_id);
        break;
      case 'annotation-created':
        createdAnnotations.add(event.payload.annotation_id);
        break;
      case 'entity-included': {
        const { entity_kind, entity_id } = event.payload;
        if (entity_kind === 'node' && !createdNodes.has(entity_id)) {
          borrowed.nodes.add(entity_id);
        } else if (entity_kind === 'edge' && !createdEdges.has(entity_id)) {
          borrowed.edges.add(entity_id);
        } else if (entity_kind === 'annotation' && !createdAnnotations.has(entity_id)) {
          borrowed.annotations.add(entity_id);
        }
        break;
      }
      default:
        break;
    }
  }
  return borrowed;
}

// Recursive, guarded post-order seed of a borrowed entity's closure
// (Decision D2). Each `seed*` helper first short-circuits if the entity
// is already present (native, seeded by an earlier citation, or seeded
// earlier in *this* closure — the dedup), then seeds every dependency
// (post-order), then adds the entity itself, so the projection is
// FK-consistent at every `addEdge` / `addAnnotation`.
//
// **Loud, not silent, on an unresolvable *transitive* dependency**
// (Decision D4). A dependency that is neither already in the projection
// nor in the resolved `borrowed` closure is a referential-integrity
// violation with no downstream guard to catch it (unlike a directly-cited
// entity, whose absence is surfaced by `handleEntityIncluded`'s
// `ReplayError`). We throw rather than seed a dangling edge/annotation.

function seedBorrowedNode(projection: Projection, id: string, borrowed: BorrowedEntities): void {
  if (projection.getNode(id) !== undefined) return;
  const seed = borrowed.nodes.get(id);
  if (seed === undefined) {
    throw new ReplayError(
      `borrowed-entity loader: node ${id} is referenced as a transitive dependency but was not resolved from the global nodes table`,
    );
  }
  projection.addNode({
    id: seed.id,
    wording: seed.wording,
    createdBy: seed.createdBy,
    createdAt: seed.createdAt,
  });
}

function seedBorrowedEdge(projection: Projection, id: string, borrowed: BorrowedEntities): void {
  if (projection.getEdge(id) !== undefined) return;
  const seed = borrowed.edges.get(id);
  if (seed === undefined) {
    throw new ReplayError(
      `borrowed-entity loader: edge ${id} is referenced as a transitive dependency but was not resolved from the global edges table`,
    );
  }
  // Endpoints first (post-order): each slot is a node id XOR an
  // annotation id.
  if (seed.sourceNodeId !== null) seedBorrowedNode(projection, seed.sourceNodeId, borrowed);
  if (seed.sourceAnnotationId !== null)
    seedBorrowedAnnotation(projection, seed.sourceAnnotationId, borrowed);
  if (seed.targetNodeId !== null) seedBorrowedNode(projection, seed.targetNodeId, borrowed);
  if (seed.targetAnnotationId !== null)
    seedBorrowedAnnotation(projection, seed.targetAnnotationId, borrowed);
  projection.addEdge({
    id: seed.id,
    role: seed.role,
    sourceNodeId: seed.sourceNodeId,
    sourceAnnotationId: seed.sourceAnnotationId,
    targetNodeId: seed.targetNodeId,
    targetAnnotationId: seed.targetAnnotationId,
    createdBy: seed.createdBy,
    createdAt: seed.createdAt,
  });
}

function seedBorrowedAnnotation(
  projection: Projection,
  id: string,
  borrowed: BorrowedEntities,
): void {
  if (projection.getAnnotation(id) !== undefined) return;
  const seed = borrowed.annotations.get(id);
  if (seed === undefined) {
    throw new ReplayError(
      `borrowed-entity loader: annotation ${id} is referenced as a transitive dependency but was not resolved from the global annotations table`,
    );
  }
  // Target first (post-order): a node id XOR an edge id; a target edge
  // pulls in its own endpoints before it.
  if (seed.targetNodeId !== null) seedBorrowedNode(projection, seed.targetNodeId, borrowed);
  if (seed.targetEdgeId !== null) seedBorrowedEdge(projection, seed.targetEdgeId, borrowed);
  projection.addAnnotation({
    id: seed.id,
    kind: seed.kind,
    content: seed.content,
    targetNodeId: seed.targetNodeId,
    targetEdgeId: seed.targetEdgeId,
    createdBy: seed.createdBy,
    createdAt: seed.createdAt,
  });
}

/**
 * Seed a borrowed entity's full transitive closure into projection
 * storage immediately before its `entity-included(<kind>)` event, if a
 * pre-resolved seed exists and the entity is not already present. A no-op
 * for every other event kind, for native entities (already in the
 * projection), and for a directly-cited id absent from `borrowed` (the
 * loader could not resolve it — left unseeded so the existing
 * `handleEntityIncluded` `ReplayError` fires loudly rather than silently
 * dropping the citation, per the refinement's "loud, not silent" rule and
 * Decision D4).
 *
 * The top-level dispatch is omit-silent for a directly-cited entity
 * (guarded by the resolved-map `.has(…)` check); the recursive helpers
 * throw on an unresolvable *transitive* dependency. That asymmetry keeps
 * the node path byte-identical while closing the only gap the
 * generalization newly opens.
 *
 * Touches no sequence numbers — `lastAppliedSequence` advances only when
 * `applyEvent` consumes the real `entity-included` event next.
 */
export function seedBorrowedEntityForEvent(
  projection: Projection,
  event: Event,
  borrowed: BorrowedEntities | undefined,
): void {
  if (borrowed === undefined) return;
  if (event.kind !== 'entity-included') return;
  const { entity_kind, entity_id } = event.payload;
  switch (entity_kind) {
    case 'node':
      if (borrowed.nodes.has(entity_id)) seedBorrowedNode(projection, entity_id, borrowed);
      return;
    case 'edge':
      if (borrowed.edges.has(entity_id)) seedBorrowedEdge(projection, entity_id, borrowed);
      return;
    case 'annotation':
      if (borrowed.annotations.has(entity_id))
        seedBorrowedAnnotation(projection, entity_id, borrowed);
      return;
  }
}

/**
 * On-load fold. Pass an optional pre-resolved `borrowed` closure (from
 * `loadBorrowedEntities`) to seed cross-session cited entities (and their
 * transitive dependencies) at their citation point; omit it to preserve
 * today's behavior exactly (a destination log that cites a foreign entity
 * throws in `handleEntityIncluded`).
 */
export function projectFromLog(
  events: readonly Event[],
  sessionId: string,
  borrowed?: BorrowedEntities,
): Projection {
  const projection = createEmptyProjection(sessionId);
  for (const event of events) {
    seedBorrowedEntityForEvent(projection, event, borrowed);
    applyEvent(projection, event);
  }
  return projection;
}
