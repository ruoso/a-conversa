// Vitest cover for the shell's default WS store reducers.
//
// Refinement: tasks/refinements/participant-ui/part_migrate_to_pending_proposal_facet_status.md
//   (prior: tasks/refinements/moderator-ui/migrate_off_compute_facet_statuses_onto_proposal_status_broadcast.md)
//
// The `pendingProposalFacetStatus` cell-map slot is the sole receive-
// side facet-status surface on `BaseWsSessionState`. The legacy
// `pendingProposals` proposalId-keyed slot is gone — `applyProposalStatus`
// writes only the per-`(entityKind, entityId, facetName)` cell.

import { describe, expect, it } from 'vitest';

import type { Event, ProposalStatusPayload } from '@a-conversa/shared-types';

import { createDefaultWsStore } from './defaultStore.js';

const SESSION_ID = '00000000-0000-0000-0000-000000000001';
const PROPOSAL_ID = '00000000-0000-0000-0000-0000000000a1';
const PROPOSAL_ID_B = '00000000-0000-0000-0000-0000000000b2';
const NODE_N1 = '00000000-0000-0000-0000-0000000000d1';
const NODE_N2 = '00000000-0000-0000-0000-0000000000d2';

function makePayload(overrides: Partial<ProposalStatusPayload>): ProposalStatusPayload {
  return {
    sessionId: SESSION_ID,
    proposalId: PROPOSAL_ID,
    sequence: 1,
    perFacetStatus: { classification: 'proposed' },
    entityKind: 'node',
    entityId: NODE_N1,
    ...overrides,
  };
}

function makeEntityRemoved(
  sequence: number,
  entityKind: 'node' | 'edge' | 'annotation',
  entityId: string,
): Event {
  return {
    id: `00000000-0000-0000-0000-00000000ff${String(sequence).padStart(2, '0')}`,
    sessionId: SESSION_ID,
    sequence,
    kind: 'entity-removed',
    actor: null,
    payload: { entity_kind: entityKind, entity_id: entityId },
    createdAt: '2026-05-29T00:00:00.000Z',
  } as unknown as Event;
}

describe('defaultStore — applyProposalStatus per-entity cell write', () => {
  it('writes the cell `${entityKind}:${entityId}:${facetName} → status` from a fresh envelope', () => {
    const store = createDefaultWsStore();
    store.getState().applyProposalStatus(
      makePayload({
        entityKind: 'node',
        entityId: NODE_N1,
        perFacetStatus: { classification: 'proposed' },
      }),
    );
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N1}:classification`)).toBe(
      'proposed',
    );
  });

  it('accumulates two cells when consecutive envelopes share proposalId+sequence but differ by entityId (multi-component decompose case)', () => {
    const store = createDefaultWsStore();
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { classification: 'proposed' } }),
      );
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N2, perFacetStatus: { classification: 'proposed' } }),
      );
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus.size).toBe(2);
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N1}:classification`)).toBe(
      'proposed',
    );
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N2}:classification`)).toBe(
      'proposed',
    );
  });

  it('overwrites the cell on a subsequent envelope with the same entity (proposed → committed transition)', () => {
    const store = createDefaultWsStore();
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { classification: 'proposed' } }),
      );
    store.getState().applyProposalStatus(
      makePayload({
        entityId: NODE_N1,
        proposalId: PROPOSAL_ID_B,
        sequence: 2,
        perFacetStatus: { classification: 'committed' },
      }),
    );
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N1}:classification`)).toBe(
      'committed',
    );
  });

  it('skips the per-entity cell write when the envelope lacks entityKind/entityId (backward-compat path)', () => {
    const store = createDefaultWsStore();
    // Build a payload WITHOUT entity fields by spreading the base
    // helper and pruning. Direct `entityKind: undefined` would trip
    // `exactOptionalPropertyTypes`.
    const baseline = makePayload({ perFacetStatus: { classification: 'proposed' } });
    const payload: ProposalStatusPayload = {
      sessionId: baseline.sessionId,
      proposalId: baseline.proposalId,
      sequence: baseline.sequence,
      perFacetStatus: baseline.perFacetStatus,
    };
    store.getState().applyProposalStatus(payload);
    const session = store.getState().sessionState[SESSION_ID];
    expect(session).toBeDefined();
    expect(session?.pendingProposalFacetStatus.size).toBe(0);
  });

  it('freshly materialized session ships pendingProposalFacetStatus as an empty Map', () => {
    const store = createDefaultWsStore();
    // Materialize the session via a single envelope that lacks the
    // entity fields — applyProposalStatus still creates the session
    // record (per `ensureSession`) with the canonical default shape.
    const baseline = makePayload({ perFacetStatus: {} });
    const payload: ProposalStatusPayload = {
      sessionId: baseline.sessionId,
      proposalId: baseline.proposalId,
      sequence: baseline.sequence,
      perFacetStatus: {},
    };
    store.getState().applyProposalStatus(payload);
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus).toBeInstanceOf(Map);
    expect(session?.pendingProposalFacetStatus.size).toBe(0);
  });
});

describe('defaultStore — clearProposalFacetStatusForEntity', () => {
  it('drops every cell matching `${entityKind}:${entityId}:` prefix and leaves siblings intact', () => {
    const store = createDefaultWsStore();
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { classification: 'proposed' } }),
      );
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { wording: 'proposed' } }),
      );
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N2, perFacetStatus: { classification: 'proposed' } }),
      );
    store.getState().clearProposalFacetStatusForEntity(SESSION_ID, 'node', NODE_N1);
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus.size).toBe(1);
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N2}:classification`)).toBe(
      'proposed',
    );
  });

  it('is a no-op when no matching cells are present', () => {
    const store = createDefaultWsStore();
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { classification: 'proposed' } }),
      );
    const before = store.getState().sessionState[SESSION_ID]?.pendingProposalFacetStatus;
    store.getState().clearProposalFacetStatusForEntity(SESSION_ID, 'node', NODE_N2);
    const after = store.getState().sessionState[SESSION_ID]?.pendingProposalFacetStatus;
    expect(after).toBe(before);
  });
});

describe('defaultStore — applyEvent entity-removed clears matching cells', () => {
  it('drops every `${entityKind}:${entityId}:*` cell when `entity-removed` lands for that entity', () => {
    const store = createDefaultWsStore();
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { classification: 'proposed' } }),
      );
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N1, perFacetStatus: { wording: 'proposed' } }),
      );
    store
      .getState()
      .applyProposalStatus(
        makePayload({ entityId: NODE_N2, perFacetStatus: { classification: 'proposed' } }),
      );
    store.getState().applyEvent(makeEntityRemoved(10, 'node', NODE_N1));
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.pendingProposalFacetStatus.size).toBe(1);
    expect(session?.pendingProposalFacetStatus.get(`node:${NODE_N2}:classification`)).toBe(
      'proposed',
    );
  });
});

function makeEntityIncluded(
  sequence: number,
  entityKind: 'node' | 'edge' | 'annotation',
  entityId: string,
): Event {
  return {
    id: `00000000-0000-0000-0000-00000000ee${String(sequence).padStart(2, '0')}`,
    sessionId: SESSION_ID,
    sequence,
    kind: 'entity-included',
    actor: null,
    payload: {
      entity_kind: entityKind,
      entity_id: entityId,
      included_by: NODE_N1,
      included_at: '2026-05-29T00:00:00.000Z',
    },
    createdAt: '2026-05-29T00:00:00.000Z',
  } as unknown as Event;
}

const EDGE_E1 = '00000000-0000-0000-0000-0000000000e1';
const ANNO_A1 = '00000000-0000-0000-0000-0000000000a1';

describe('defaultStore — borrowedEntities closure carry (xsession_inclusion_destination_canvas_render_edge_annotation)', () => {
  it('records the node closure keyed by id when an event-applied frame carries borrowedEntities.nodes', () => {
    const store = createDefaultWsStore();
    const event = makeEntityIncluded(1, 'node', NODE_N2);
    const applied = store
      .getState()
      .applyEvent(event, { nodes: [{ id: NODE_N2, wording: 'cited wording', kind: null }] });
    expect(applied).toBe(true);
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.borrowedNodeContent.get(NODE_N2)).toEqual({
      id: NODE_N2,
      wording: 'cited wording',
      kind: null,
    });
    // The raw event is still stored verbatim in `events`.
    expect(session?.events).toHaveLength(1);
    expect(session?.events[0]).toBe(event);
  });

  it('records an edge closure (edge + endpoint nodes) into the edge and node maps', () => {
    const store = createDefaultWsStore();
    const event = makeEntityIncluded(1, 'edge', EDGE_E1);
    store.getState().applyEvent(event, {
      nodes: [
        { id: NODE_N1, wording: 'source', kind: null },
        { id: NODE_N2, wording: 'target', kind: null },
      ],
      edges: [
        {
          id: EDGE_E1,
          role: 'supports',
          sourceNodeId: NODE_N1,
          sourceAnnotationId: null,
          targetNodeId: NODE_N2,
          targetAnnotationId: null,
        },
      ],
    });
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.borrowedEdgeContent.get(EDGE_E1)?.role).toBe('supports');
    expect(session?.borrowedNodeContent.get(NODE_N1)?.wording).toBe('source');
    expect(session?.borrowedNodeContent.get(NODE_N2)?.wording).toBe('target');
  });

  it('records an annotation closure (annotation + target node) into the annotation and node maps', () => {
    const store = createDefaultWsStore();
    const event = makeEntityIncluded(1, 'annotation', ANNO_A1);
    store.getState().applyEvent(event, {
      nodes: [{ id: NODE_N1, wording: 'host', kind: null }],
      annotations: [
        {
          id: ANNO_A1,
          kind: 'note',
          content: 'a borrowed note',
          targetNodeId: NODE_N1,
          targetEdgeId: null,
        },
      ],
    });
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.borrowedAnnotationContent.get(ANNO_A1)?.content).toBe('a borrowed note');
    expect(session?.borrowedNodeContent.get(NODE_N1)?.wording).toBe('host');
  });

  it('leaves all borrowed maps untouched for a frame without the sidecar', () => {
    const store = createDefaultWsStore();
    store.getState().applyEvent(makeEntityIncluded(1, 'node', NODE_N2));
    const session = store.getState().sessionState[SESSION_ID];
    expect(session?.borrowedNodeContent.size).toBe(0);
    expect(session?.borrowedEdgeContent.size).toBe(0);
    expect(session?.borrowedAnnotationContent.size).toBe(0);
    expect(session?.events).toHaveLength(1);
  });
});
