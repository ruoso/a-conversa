// Tests for the event-log replay dispatcher.
//
// Refinement: tasks/refinements/data-and-methodology/project_from_log.md
// TaskJuggler: data_and_methodology.projection.project_from_log
//
// Coverage:
//   - Per-event-kind happy paths.
//   - Negative cases for cross-event referential consistency
//     (vote / commit / meta-disagreement-marked of an unknown
//     proposal id throws `ReplayError`).
//   - Visible-graph rule: decompose commit makes the parent
//     not-visible.
//   - Round-trip property: replay-from-log === iterative-apply.
//   - The walkthrough: 3 participants, 2 nodes, 1 edge, classify
//     proposal, 3 agree votes, commit. Asserts final projection
//     state.

import { describe, expect, it } from 'vitest';

import type { Event } from '@a-conversa/shared-types';

import { findProposal } from '../methodology/primitives.js';
import { deriveFacetStatus } from './facet-status.js';
import { createEmptyProjection } from './projection.js';
import {
  applyEvent,
  collectBorrowedEntityIds,
  projectFromLog,
  ReplayError,
  type BorrowedAnnotation,
  type BorrowedEdge,
  type BorrowedEntities,
  type BorrowedNode,
} from './replay.js';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';

const HOST_ID = '22222222-2222-4222-8222-222222222222';
const MODERATOR_ID = '33333333-3333-4333-8333-333333333333';
const DEBATER_A_ID = '44444444-4444-4444-8444-444444444444';
const DEBATER_B_ID = '55555555-5555-4555-8555-555555555555';

const NODE_ID_1 = '66666666-6666-4666-8666-666666666666';
const NODE_ID_2 = '77777777-7777-4777-8777-777777777777';
const NODE_ID_3 = '88888888-8888-4888-8888-888888888888';
const EDGE_ID_1 = '99999999-9999-4999-8999-999999999999';
const ANNOTATION_ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const PROPOSAL_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROPOSAL_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const NEW_NODE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const SNAPSHOT_ID_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const T0 = '2026-05-10T12:00:00Z';
const T1 = '2026-05-10T12:00:01Z';
const T2 = '2026-05-10T12:00:02Z';
const T3 = '2026-05-10T12:00:03Z';
const T4 = '2026-05-10T12:00:04Z';
const T5 = '2026-05-10T12:00:05Z';
const T6 = '2026-05-10T12:00:06Z';
const T7 = '2026-05-10T12:00:07Z';
const T8 = '2026-05-10T12:00:08Z';
const T9 = '2026-05-10T12:00:09Z';

function evId(n: number): string {
  const hex = n.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

function makeEvent<K extends Event['kind']>(
  sequence: number,
  kind: K,
  actor: string | null,
  createdAt: string,
  payload: Extract<Event, { kind: K }>['payload'],
): Extract<Event, { kind: K }> {
  return {
    id: evId(sequence),
    sessionId: SESSION_ID,
    sequence,
    kind,
    actor,
    payload,
    createdAt,
  } as Extract<Event, { kind: K }>;
}

// ---------------------------------------------------------------
// Per-event-kind happy paths.
// ---------------------------------------------------------------

describe('applyEvent — session-created / session-ended', () => {
  it('session-created sets sessionState=open; session-ended flips to ended', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test debate',
        created_at: T0,
      }),
    );
    expect(projection.sessionState).toBe('open');

    applyEvent(projection, makeEvent(2, 'session-ended', MODERATOR_ID, T1, { ended_at: T1 }));
    expect(projection.sessionState).toBe('ended');
  });

  // Per ADR 0049 / `sp_agreement_satisfied`: `handleSessionCreated`
  // captures `payload.solo` onto the projection so the commit gate and
  // facet-status derivation can read `projection.solo` identically on
  // the live wire and under replay.
  it('session-created with solo:false leaves projection.solo false (the default)', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test debate',
        created_at: T0,
      }),
    );
    expect(projection.solo).toBe(false);
  });

  it('session-created with solo:true captures projection.solo = true', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: true,
        topic: 'Solo prep session',
        created_at: T0,
      }),
    );
    expect(projection.solo).toBe(true);
  });
});

describe('applyEvent — session-restarted (sl_restart_endpoint)', () => {
  it('a created→ended→restarted log projects to the open state', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Reopen me',
        created_at: T0,
      }),
    );
    applyEvent(projection, makeEvent(2, 'session-ended', MODERATOR_ID, T1, { ended_at: T1 }));
    expect(projection.sessionState).toBe('ended');

    const changes = applyEvent(projection, makeEvent(3, 'session-restarted', MODERATOR_ID, T2, {}));
    // Restart returns the projected state to open (mirroring
    // session-created) and emits a dedicated `session-restarted`
    // change-feed entry (NOT a generic session-state-changed) so
    // consumers can distinguish a reopen from a fresh creation.
    expect(projection.sessionState).toBe('open');
    expect(changes).toEqual([{ kind: 'session-restarted' }]);
  });

  it('round-trips identically through projectFromLog', () => {
    const log = [
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Reopen me',
        created_at: T0,
      }),
      makeEvent(2, 'session-ended', MODERATOR_ID, T1, { ended_at: T1 }),
      makeEvent(3, 'session-restarted', MODERATOR_ID, T2, {}),
    ];
    const projection = projectFromLog(log, SESSION_ID);
    expect(projection.sessionState).toBe('open');
  });
});

describe('applyEvent — session-mode-changed (ADR 0028)', () => {
  it('initial currentMode is "lobby" before any session-mode-changed event applies', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(projection.currentMode).toBe('lobby');
  });

  it('session-mode-changed with new_mode "operate" flips currentMode and emits a change-feed entry', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test debate',
        created_at: T0,
      }),
    );
    expect(projection.currentMode).toBe('lobby');

    const changes = applyEvent(
      projection,
      makeEvent(2, 'session-mode-changed', MODERATOR_ID, T1, {
        previous_mode: 'lobby',
        new_mode: 'operate',
        changed_by: MODERATOR_ID,
        changed_at: T1,
      }),
    );
    expect(projection.currentMode).toBe('operate');
    const transition = changes.find((c) => c.kind === 'session-mode-changed');
    expect(transition).toBeDefined();
    if (transition?.kind === 'session-mode-changed') {
      expect(transition.previousMode).toBe('lobby');
      expect(transition.newMode).toBe('operate');
    }
  });

  it('replay-order invariance: applying the same event log step-by-step yields the same currentMode', () => {
    const projectionA = createEmptyProjection(SESSION_ID);
    const projectionB = createEmptyProjection(SESSION_ID);
    const events = [
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test debate',
        created_at: T0,
      }),
      makeEvent(2, 'session-mode-changed', MODERATOR_ID, T1, {
        previous_mode: 'lobby' as const,
        new_mode: 'operate' as const,
        changed_by: MODERATOR_ID,
        changed_at: T1,
      }),
    ];
    for (const event of events) applyEvent(projectionA, event);
    projectFromLog(events, SESSION_ID);
    const projB = projectFromLog(events, SESSION_ID);
    void projectionB;
    expect(projectionA.currentMode).toBe('operate');
    expect(projB.currentMode).toBe('operate');
    expect(projectionA.currentMode).toBe(projB.currentMode);
  });
});

describe('applyEvent — participant-joined / participant-left', () => {
  it('joined adds the participant; left flips their leftAt', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'participant-joined', MODERATOR_ID, T0, {
        user_id: MODERATOR_ID,
        role: 'moderator',
        screen_name: 'Mod',
        joined_at: T0,
      }),
    );
    expect(projection.currentParticipants().map((p) => p.userId)).toEqual([MODERATOR_ID]);

    applyEvent(
      projection,
      makeEvent(2, 'participant-left', MODERATOR_ID, T1, {
        user_id: MODERATOR_ID,
        left_at: T1,
      }),
    );
    expect(projection.currentParticipants()).toEqual([]);
    const history = projection.getParticipantHistory(MODERATOR_ID);
    expect(history.length).toBe(1);
    expect(history[0]?.leftAt).toBe(T1);
  });

  it('rejoin appends a fresh row to the same userId history', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'participant-joined', DEBATER_A_ID, T0, {
        user_id: DEBATER_A_ID,
        role: 'debater-A',
        screen_name: 'A',
        joined_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'participant-left', DEBATER_A_ID, T1, {
        user_id: DEBATER_A_ID,
        left_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(3, 'participant-joined', DEBATER_A_ID, T2, {
        user_id: DEBATER_A_ID,
        role: 'debater-A',
        screen_name: 'A',
        joined_at: T2,
      }),
    );
    const history = projection.getParticipantHistory(DEBATER_A_ID);
    expect(history.length).toBe(2);
    expect(history[0]?.leftAt).toBe(T1);
    expect(history[1]?.leftAt).toBeNull();
    expect(projection.currentParticipants().length).toBe(1);
  });

  it('participant-joined for an already-joined user throws via ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'participant-joined', DEBATER_A_ID, T0, {
        user_id: DEBATER_A_ID,
        role: 'debater-A',
        screen_name: 'A',
        joined_at: T0,
      }),
    );
    expect(() =>
      applyEvent(
        projection,
        makeEvent(2, 'participant-joined', DEBATER_A_ID, T1, {
          user_id: DEBATER_A_ID,
          role: 'debater-A',
          screen_name: 'A',
          joined_at: T1,
        }),
      ),
    ).toThrow(ReplayError);
  });

  it('participant-left for a never-joined user throws via ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'participant-left', DEBATER_A_ID, T0, {
          user_id: DEBATER_A_ID,
          left_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

describe('applyEvent — entity creation events', () => {
  it('node-created adds a node visible with proposed facets', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'Hello.',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    const node = projection.getNode(NODE_ID_1);
    expect(node?.wording).toBe('Hello.');
    expect(node?.visible).toBe(true);
    expect(node?.classificationFacet.status).toBe('proposed');
  });

  it('node-created with a duplicate id throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    expect(() =>
      applyEvent(
        projection,
        makeEvent(2, 'node-created', DEBATER_A_ID, T1, {
          node_id: NODE_ID_1,
          wording: 'b',
          created_by: DEBATER_A_ID,
          created_at: T1,
        }),
      ),
    ).toThrow(ReplayError);
  });

  it('edge-created with source_node_id + target_annotation_id round-trips through the projection (the load-bearing E15 shape)', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'annotation-created', DEBATER_A_ID, T1, {
        annotation_id: ANNOTATION_ID_1,
        kind: 'note',
        content: 'A2',
        target_node_id: NODE_ID_1,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(3, 'edge-created', DEBATER_A_ID, T1, {
        edge_id: EDGE_ID_1,
        role: 'contradicts',
        source_node_id: NODE_ID_1,
        target_annotation_id: ANNOTATION_ID_1,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    const edge = projection.getEdge(EDGE_ID_1);
    expect(edge).toBeDefined();
    expect(edge?.sourceNodeId).toBe(NODE_ID_1);
    expect(edge?.sourceAnnotationId).toBeNull();
    expect(edge?.targetNodeId).toBeNull();
    expect(edge?.targetAnnotationId).toBe(ANNOTATION_ID_1);
    expect(edge?.role).toBe('contradicts');
    // The polymorphic index keys mix node ids and annotation ids in
    // the same Map<string, Set<string>> structure.
    expect(projection.getEdgesBySource(NODE_ID_1).map((e) => e.id)).toEqual([EDGE_ID_1]);
    expect(projection.getEdgesByTarget(ANNOTATION_ID_1).map((e) => e.id)).toEqual([EDGE_ID_1]);
  });

  it('edge-created with source_annotation_id + target_node_id (annotation-source case) round-trips', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'annotation-created', DEBATER_A_ID, T1, {
        annotation_id: ANNOTATION_ID_1,
        kind: 'note',
        content: 'annotation as source',
        target_node_id: NODE_ID_1,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(3, 'edge-created', DEBATER_A_ID, T1, {
        edge_id: EDGE_ID_1,
        role: 'contradicts',
        source_annotation_id: ANNOTATION_ID_1,
        target_node_id: NODE_ID_1,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    const edge = projection.getEdge(EDGE_ID_1);
    expect(edge?.sourceNodeId).toBeNull();
    expect(edge?.sourceAnnotationId).toBe(ANNOTATION_ID_1);
    expect(edge?.targetNodeId).toBe(NODE_ID_1);
    expect(edge?.targetAnnotationId).toBeNull();
    expect(projection.getEdgesBySource(ANNOTATION_ID_1).map((e) => e.id)).toEqual([EDGE_ID_1]);
    expect(projection.getEdgesByTarget(NODE_ID_1).map((e) => e.id)).toEqual([EDGE_ID_1]);
  });

  it('edge-created with source_annotation_id + target_annotation_id (annotation-to-annotation case) round-trips', () => {
    const projection = createEmptyProjection(SESSION_ID);
    const ANNOTATION_ID_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'annotation-created', DEBATER_A_ID, T1, {
        annotation_id: ANNOTATION_ID_1,
        kind: 'note',
        content: 'first annotation',
        target_node_id: NODE_ID_1,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(3, 'annotation-created', DEBATER_A_ID, T1, {
        annotation_id: ANNOTATION_ID_2,
        kind: 'note',
        content: 'second annotation',
        target_node_id: NODE_ID_1,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(4, 'edge-created', DEBATER_A_ID, T1, {
        edge_id: EDGE_ID_1,
        role: 'contradicts',
        source_annotation_id: ANNOTATION_ID_1,
        target_annotation_id: ANNOTATION_ID_2,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    const edge = projection.getEdge(EDGE_ID_1);
    expect(edge?.sourceNodeId).toBeNull();
    expect(edge?.sourceAnnotationId).toBe(ANNOTATION_ID_1);
    expect(edge?.targetNodeId).toBeNull();
    expect(edge?.targetAnnotationId).toBe(ANNOTATION_ID_2);
    expect(projection.getEdgesBySource(ANNOTATION_ID_1).map((e) => e.id)).toEqual([EDGE_ID_1]);
    expect(projection.getEdgesByTarget(ANNOTATION_ID_2).map((e) => e.id)).toEqual([EDGE_ID_1]);
  });

  it('edge-created adds an edge with the supplied role and endpoints', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'node-created', DEBATER_A_ID, T1, {
        node_id: NODE_ID_2,
        wording: 'b',
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    applyEvent(
      projection,
      makeEvent(3, 'edge-created', DEBATER_A_ID, T2, {
        edge_id: EDGE_ID_1,
        role: 'supports',
        source_node_id: NODE_ID_1,
        target_node_id: NODE_ID_2,
        created_by: DEBATER_A_ID,
        created_at: T2,
      }),
    );
    expect(projection.getEdge(EDGE_ID_1)?.role).toBe('supports');
    expect(projection.getEdgesBySource(NODE_ID_1).length).toBe(1);
  });

  it('annotation-created on a node lands on annotationsByNode', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'annotation-created', DEBATER_A_ID, T1, {
        annotation_id: ANNOTATION_ID_1,
        kind: 'note',
        content: 'Annotation.',
        target_node_id: NODE_ID_1,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    );
    expect(projection.getAnnotation(ANNOTATION_ID_1)?.content).toBe('Annotation.');
    expect(projection.getAnnotationsByNode(NODE_ID_1).length).toBe(1);
  });
});

describe('applyEvent — entity-included', () => {
  it('entity-included for an already-present node is a no-op', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    applyEvent(
      projection,
      makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
        entity_kind: 'node',
        entity_id: NODE_ID_1,
        included_by: MODERATOR_ID,
        included_at: T1,
      }),
    );
    expect(projection.getNode(NODE_ID_1)).toBeDefined();
    expect(projection.nodeCount()).toBe(1);
  });

  it('entity-included for an unknown node throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'entity-included', MODERATOR_ID, T0, {
          entity_kind: 'node',
          entity_id: NODE_ID_1,
          included_by: MODERATOR_ID,
          included_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

// ---------------------------------------------------------------
// Cross-session borrowed-entity rendering loader.
// Refinement: xsession_inclusion_edge_annotation_render_loader
//   (acceptance criteria 1, 2, 5), generalizing the node-only
//   xsession_inclusion_render_loader.
// ---------------------------------------------------------------

const EDGE_ID_2 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const ANNOTATION_ID_2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

// Helper: build a `BorrowedEntities` closure from any partial set of
// per-kind seed lists. The seed step keys off these three maps.
function borrowedOf(parts: {
  nodes?: BorrowedNode[];
  edges?: BorrowedEdge[];
  annotations?: BorrowedAnnotation[];
}): BorrowedEntities {
  return {
    nodes: new Map((parts.nodes ?? []).map((n) => [n.id, n])),
    edges: new Map((parts.edges ?? []).map((e) => [e.id, e])),
    annotations: new Map((parts.annotations ?? []).map((a) => [a.id, a])),
  };
}

function borrowedNode(id: string, wording: string): BorrowedNode {
  return { id, wording, createdBy: DEBATER_B_ID, createdAt: T0 };
}

function nodeEndpointEdge(id: string, sourceNodeId: string, targetNodeId: string): BorrowedEdge {
  return {
    id,
    role: 'supports',
    sourceNodeId,
    sourceAnnotationId: null,
    targetNodeId,
    targetAnnotationId: null,
    createdBy: DEBATER_B_ID,
    createdAt: T0,
  };
}

function nodeTargetAnnotation(id: string, targetNodeId: string): BorrowedAnnotation {
  return {
    id,
    kind: 'note',
    content: 'A borrowed note.',
    targetNodeId,
    targetEdgeId: null,
    createdBy: DEBATER_B_ID,
    createdAt: T0,
  };
}

// A destination log that cites a node created in another session: it
// carries an `entity-included(node)` event but no `node-created` for
// that node — the borrowed case the loader resolves.
function destinationLogCitingForeignNode(): Event[] {
  return [
    makeEvent(1, 'session-created', HOST_ID, T0, {
      host_user_id: HOST_ID,
      privacy: 'public',
      solo: false,
      topic: 'Destination',
      created_at: T0,
    }),
    makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
      entity_kind: 'node',
      entity_id: NODE_ID_1,
      included_by: MODERATOR_ID,
      included_at: T1,
    }),
  ];
}

// A destination log that cites an edge created in another session.
function destinationLogCitingForeignEntity(
  entityKind: 'node' | 'edge' | 'annotation',
  entityId: string,
): Event[] {
  return [
    makeEvent(1, 'session-created', HOST_ID, T0, {
      host_user_id: HOST_ID,
      privacy: 'public',
      solo: false,
      topic: 'Destination',
      created_at: T0,
    }),
    makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
      entity_kind: entityKind,
      entity_id: entityId,
      included_by: MODERATOR_ID,
      included_at: T1,
    }),
  ];
}

const BORROWED_NODE_1: BorrowedNode = {
  id: NODE_ID_1,
  wording: 'A claim minted in the source session.',
  createdBy: DEBATER_B_ID,
  createdAt: T0,
};

describe('collectBorrowedEntityIds', () => {
  it('a native-only log (node-created then entity-included) yields no borrowed ids', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'native',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
        entity_kind: 'node',
        entity_id: NODE_ID_1,
        included_by: MODERATOR_ID,
        included_at: T1,
      }),
    ];
    const ids = collectBorrowedEntityIds(events);
    expect(ids.nodes).toEqual(new Set());
    expect(ids.edges).toEqual(new Set());
    expect(ids.annotations).toEqual(new Set());
  });

  it('a borrowed-node log (entity-included with no in-log node-created) yields the borrowed node id', () => {
    const ids = collectBorrowedEntityIds(destinationLogCitingForeignNode());
    expect(ids.nodes).toEqual(new Set([NODE_ID_1]));
    expect(ids.edges).toEqual(new Set());
    expect(ids.annotations).toEqual(new Set());
  });

  it('distinguishes native vs. borrowed per kind (node / edge / annotation)', () => {
    const events: Event[] = [
      // Native node: created then included in the same log.
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_2,
        wording: 'native',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
        entity_kind: 'node',
        entity_id: NODE_ID_2,
        included_by: MODERATOR_ID,
        included_at: T1,
      }),
      // Borrowed node: included with no in-log node-created.
      makeEvent(3, 'entity-included', MODERATOR_ID, T2, {
        entity_kind: 'node',
        entity_id: NODE_ID_1,
        included_by: MODERATOR_ID,
        included_at: T2,
      }),
      // Borrowed edge: included with no in-log edge-created.
      makeEvent(4, 'entity-included', MODERATOR_ID, T3, {
        entity_kind: 'edge',
        entity_id: EDGE_ID_1,
        included_by: MODERATOR_ID,
        included_at: T3,
      }),
      // Native annotation: created then included in the same log.
      makeEvent(5, 'annotation-created', DEBATER_A_ID, T3, {
        annotation_id: ANNOTATION_ID_1,
        kind: 'note',
        content: 'native note',
        target_node_id: NODE_ID_2,
        target_edge_id: null,
        created_by: DEBATER_A_ID,
        created_at: T3,
      }),
      makeEvent(6, 'entity-included', MODERATOR_ID, T4, {
        entity_kind: 'annotation',
        entity_id: ANNOTATION_ID_1,
        included_by: MODERATOR_ID,
        included_at: T4,
      }),
      // Borrowed annotation: included with no in-log annotation-created.
      makeEvent(7, 'entity-included', MODERATOR_ID, T4, {
        entity_kind: 'annotation',
        entity_id: ANNOTATION_ID_2,
        included_by: MODERATOR_ID,
        included_at: T4,
      }),
    ];
    const ids = collectBorrowedEntityIds(events);
    expect(ids.nodes).toEqual(new Set([NODE_ID_1]));
    expect(ids.edges).toEqual(new Set([EDGE_ID_1]));
    expect(ids.annotations).toEqual(new Set([ANNOTATION_ID_2]));
  });
});

describe('projectFromLog — borrowed-node seeding', () => {
  it('with a borrowed closure, a destination log citing a foreign node projects without throwing and renders the cited node', () => {
    const borrowed = borrowedOf({ nodes: [BORROWED_NODE_1] });
    const projection = projectFromLog(destinationLogCitingForeignNode(), SESSION_ID, borrowed);
    const node = projection.getNode(NODE_ID_1);
    expect(node).toBeDefined();
    expect(node?.wording).toBe(BORROWED_NODE_1.wording);
    expect(node?.createdBy).toBe(BORROWED_NODE_1.createdBy);
    // The seed touched no sequence numbers — the cursor stays truthful.
    expect(projection.lastAppliedSequence).toBe(2);
  });

  it('an empty/omitted borrowed closure reproduces the existing ReplayError on a citing log', () => {
    expect(() => projectFromLog(destinationLogCitingForeignNode(), SESSION_ID)).toThrow(
      ReplayError,
    );
    expect(() =>
      projectFromLog(destinationLogCitingForeignNode(), SESSION_ID, borrowedOf({})),
    ).toThrow(ReplayError);
  });

  it('leaves a native node untouched even when an (irrelevant) borrowed closure is supplied', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'native wording',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'entity-included', MODERATOR_ID, T1, {
        entity_kind: 'node',
        entity_id: NODE_ID_1,
        included_by: MODERATOR_ID,
        included_at: T1,
      }),
    ];
    // The borrowed closure would seed a *different* wording — but the
    // node is native (created in-log), so the seed must not fire.
    const borrowed = borrowedOf({ nodes: [{ ...BORROWED_NODE_1, wording: 'WRONG' }] });
    const projection = projectFromLog(events, SESSION_ID, borrowed);
    expect(projection.getNode(NODE_ID_1)?.wording).toBe('native wording');
  });
});

describe('projectFromLog — borrowed edge/annotation closure seeding', () => {
  it('seeds a cited edge with two borrowed endpoint nodes — both nodes and the edge present after the citation', () => {
    const borrowed = borrowedOf({
      nodes: [borrowedNode(NODE_ID_1, 'Source claim'), borrowedNode(NODE_ID_2, 'Target claim')],
      edges: [nodeEndpointEdge(EDGE_ID_1, NODE_ID_1, NODE_ID_2)],
    });
    const projection = projectFromLog(
      destinationLogCitingForeignEntity('edge', EDGE_ID_1),
      SESSION_ID,
      borrowed,
    );
    expect(projection.getNode(NODE_ID_1)?.wording).toBe('Source claim');
    expect(projection.getNode(NODE_ID_2)?.wording).toBe('Target claim');
    const edge = projection.getEdge(EDGE_ID_1);
    expect(edge).toBeDefined();
    expect(edge?.role).toBe('supports');
    expect(edge?.sourceNodeId).toBe(NODE_ID_1);
    expect(edge?.targetNodeId).toBe(NODE_ID_2);
    expect(projection.lastAppliedSequence).toBe(2);
  });

  it('seeds a cited annotation whose target is a borrowed edge — the target edge and its endpoints are present before the annotation', () => {
    const borrowed = borrowedOf({
      nodes: [borrowedNode(NODE_ID_1, 'Source'), borrowedNode(NODE_ID_2, 'Target')],
      edges: [nodeEndpointEdge(EDGE_ID_1, NODE_ID_1, NODE_ID_2)],
      annotations: [
        {
          id: ANNOTATION_ID_1,
          kind: 'note',
          content: 'A note on the edge.',
          targetNodeId: null,
          targetEdgeId: EDGE_ID_1,
          createdBy: DEBATER_B_ID,
          createdAt: T0,
        },
      ],
    });
    const projection = projectFromLog(
      destinationLogCitingForeignEntity('annotation', ANNOTATION_ID_1),
      SESSION_ID,
      borrowed,
    );
    // The whole closure is present: endpoint nodes, the target edge, the
    // annotation itself.
    expect(projection.getNode(NODE_ID_1)).toBeDefined();
    expect(projection.getNode(NODE_ID_2)).toBeDefined();
    expect(projection.getEdge(EDGE_ID_1)?.targetNodeId).toBe(NODE_ID_2);
    const annotation = projection.getAnnotation(ANNOTATION_ID_1);
    expect(annotation?.content).toBe('A note on the edge.');
    expect(annotation?.targetEdgeId).toBe(EDGE_ID_1);
  });

  it('resolves a polymorphic annotation endpoint when a cited edge has an annotation as one endpoint', () => {
    // EDGE_ID_2: source = annotation ANNOTATION_ID_2, target = node
    // NODE_ID_3. The annotation in turn targets node NODE_ID_1.
    const borrowed = borrowedOf({
      nodes: [borrowedNode(NODE_ID_1, 'Annotated claim'), borrowedNode(NODE_ID_3, 'Edge target')],
      edges: [
        {
          id: EDGE_ID_2,
          role: 'supports',
          sourceNodeId: null,
          sourceAnnotationId: ANNOTATION_ID_2,
          targetNodeId: NODE_ID_3,
          targetAnnotationId: null,
          createdBy: DEBATER_B_ID,
          createdAt: T0,
        },
      ],
      annotations: [nodeTargetAnnotation(ANNOTATION_ID_2, NODE_ID_1)],
    });
    const projection = projectFromLog(
      destinationLogCitingForeignEntity('edge', EDGE_ID_2),
      SESSION_ID,
      borrowed,
    );
    expect(projection.getNode(NODE_ID_1)).toBeDefined();
    expect(projection.getNode(NODE_ID_3)).toBeDefined();
    expect(projection.getAnnotation(ANNOTATION_ID_2)?.targetNodeId).toBe(NODE_ID_1);
    const edge = projection.getEdge(EDGE_ID_2);
    expect(edge?.sourceAnnotationId).toBe(ANNOTATION_ID_2);
    expect(edge?.targetNodeId).toBe(NODE_ID_3);
  });

  it('throws the loader integrity error when a cited edge has an unresolvable transitive dependency', () => {
    // The edge is resolved, but its target node was NOT loaded into the
    // closure — a referential-integrity violation with no downstream
    // guard. The seed step must throw rather than seed a dangling edge.
    const borrowed = borrowedOf({
      nodes: [borrowedNode(NODE_ID_1, 'Source')],
      edges: [nodeEndpointEdge(EDGE_ID_1, NODE_ID_1, NODE_ID_2)],
    });
    expect(() =>
      projectFromLog(destinationLogCitingForeignEntity('edge', EDGE_ID_1), SESSION_ID, borrowed),
    ).toThrow(ReplayError);
  });
});

// ---------------------------------------------------------------
// Proposal / vote / commit lifecycle (the walkthrough).
// ---------------------------------------------------------------

describe('applyEvent — proposal / vote / commit (classify-node)', () => {
  it('walkthrough: 3 participants, 2 nodes, 1 edge, classify proposal, 3 agree votes, commit', () => {
    const projection = createEmptyProjection(SESSION_ID);
    const events: Event[] = [
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test',
        created_at: T0,
      }),
      makeEvent(2, 'participant-joined', MODERATOR_ID, T1, {
        user_id: MODERATOR_ID,
        role: 'moderator',
        screen_name: 'Mod',
        joined_at: T1,
      }),
      makeEvent(3, 'participant-joined', DEBATER_A_ID, T1, {
        user_id: DEBATER_A_ID,
        role: 'debater-A',
        screen_name: 'A',
        joined_at: T1,
      }),
      makeEvent(4, 'participant-joined', DEBATER_B_ID, T1, {
        user_id: DEBATER_B_ID,
        role: 'debater-B',
        screen_name: 'B',
        joined_at: T1,
      }),
      makeEvent(5, 'node-created', DEBATER_A_ID, T2, {
        node_id: NODE_ID_1,
        wording: 'Sky is blue.',
        created_by: DEBATER_A_ID,
        created_at: T2,
      }),
      makeEvent(6, 'node-created', DEBATER_B_ID, T3, {
        node_id: NODE_ID_2,
        wording: 'Sky reflects ocean.',
        created_by: DEBATER_B_ID,
        created_at: T3,
      }),
      makeEvent(7, 'edge-created', DEBATER_A_ID, T4, {
        edge_id: EDGE_ID_1,
        role: 'supports',
        source_node_id: NODE_ID_2,
        target_node_id: NODE_ID_1,
        created_by: DEBATER_A_ID,
        created_at: T4,
      }),
      {
        ...makeEvent(8, 'proposal', DEBATER_A_ID, T5, {
          proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
        }),
        id: PROPOSAL_ID_1,
      },
      makeEvent(9, 'vote', MODERATOR_ID, T6, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_1,
        participant: MODERATOR_ID,
        choice: 'agree',
        voted_at: T6,
      }),
      makeEvent(10, 'vote', DEBATER_A_ID, T6, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_1,
        participant: DEBATER_A_ID,
        choice: 'agree',
        voted_at: T6,
      }),
      makeEvent(11, 'vote', DEBATER_B_ID, T6, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_1,
        participant: DEBATER_B_ID,
        choice: 'agree',
        voted_at: T6,
      }),
      makeEvent(12, 'commit', MODERATOR_ID, T7, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T7,
      }),
    ];
    for (const ev of events) applyEvent(projection, ev);

    expect(projection.nodeCount()).toBe(2);
    expect(projection.edgeCount()).toBe(1);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.pendingProposalCount()).toBe(0);
    const node = projection.getNode(NODE_ID_1);
    expect(node?.classificationFacet.value).toBe('fact');
    expect(node?.classificationFacet.status).toBe('agreed');
  });

  it('vote against an unknown proposal throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'vote', DEBATER_A_ID, T0, {
          target: 'proposal' as const,
          proposal_id: PROPOSAL_ID_1,
          participant: DEBATER_A_ID,
          choice: 'agree',
          voted_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });

  it('commit of an unknown proposal throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'commit', MODERATOR_ID, T0, {
          target: 'proposal',
          proposal_id: PROPOSAL_ID_1,
          committed_by: MODERATOR_ID,
          committed_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

describe('applyEvent — meta-disagreement-marked', () => {
  it('removes the proposal from pendingProposals and records it as unresolved', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    const proposal: Event = {
      ...makeEvent(2, 'proposal', DEBATER_A_ID, T1, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    };
    applyEvent(projection, proposal);
    applyEvent(
      projection,
      makeEvent(3, 'meta-disagreement-marked', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        marked_by: MODERATOR_ID,
        marked_at: T2,
      }),
    );
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getUnresolvedMetaDisagreement(PROPOSAL_ID_1)?.markedBy).toBe(MODERATOR_ID);
  });

  it('meta-disagreement-marked of an unknown proposal throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'meta-disagreement-marked', MODERATOR_ID, T0, {
          target: 'proposal',
          proposal_id: PROPOSAL_ID_1,
          marked_by: MODERATOR_ID,
          marked_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

describe('applyEvent — proposal-withdrawn (ADR 0037)', () => {
  it('removes the proposal from pendingProposals; findProposal then returns null', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    );
    // A zero-emission sub-kind (set-node-substance) — the proposal
    // envelope is the only thing on the log for it.
    const proposal: Event = {
      ...makeEvent(2, 'proposal', DEBATER_A_ID, T1, {
        proposal: { kind: 'set-node-substance', node_id: NODE_ID_1, value: 'agreed' },
      }),
      id: PROPOSAL_ID_1,
    };
    applyEvent(projection, proposal);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeDefined();

    applyEvent(
      projection,
      makeEvent(3, 'proposal-withdrawn', DEBATER_A_ID, T2, {
        proposal_id: PROPOSAL_ID_1,
        withdrawn_by: DEBATER_A_ID,
        withdrawn_at: T2,
      }),
    );

    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.pendingProposalCount()).toBe(0);
    // The latent "withdrawn proposal lingers in pendingProposals"
    // defect is closed for the zero-emission case: a re-withdraw would
    // find nothing (findProposal returns null → proposal-not-found).
    expect(findProposal(projection, PROPOSAL_ID_1)).toBeNull();
  });

  it('proposal-withdrawn of an unknown proposal throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(1, 'proposal-withdrawn', MODERATOR_ID, T0, {
          proposal_id: PROPOSAL_ID_1,
          withdrawn_by: MODERATOR_ID,
          withdrawn_at: T0,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

// ---------------------------------------------------------------
// Facet-keyed arm coverage (pf_projection_replay_updates).
// Per ADR 0030 §2 + §9 the vote / commit / meta-disagreement-marked
// payloads are a `target`-discriminated union. The methodology engine
// emits the proposal-keyed arm today (per the matching downstream
// `pf_*_handler_facet_keyed` TODOs); these tests pin the projection-
// side complement that accepts the new shape so the engine-side
// rewrite can land without a projection re-pass.
// ---------------------------------------------------------------

// Helper to seed the standard three-participant + one-node bootstrap
// shared across the facet-keyed arm tests. Returns the next sequence
// number the caller should use.
function seedThreeParticipantNode(projection: ReturnType<typeof createEmptyProjection>): number {
  const events: Event[] = [
    makeEvent(1, 'session-created', HOST_ID, T0, {
      host_user_id: HOST_ID,
      privacy: 'public',
      solo: false,
      topic: 'Test',
      created_at: T0,
    }),
    makeEvent(2, 'participant-joined', MODERATOR_ID, T1, {
      user_id: MODERATOR_ID,
      role: 'moderator',
      screen_name: 'Mod',
      joined_at: T1,
    }),
    makeEvent(3, 'participant-joined', DEBATER_A_ID, T1, {
      user_id: DEBATER_A_ID,
      role: 'debater-A',
      screen_name: 'A',
      joined_at: T1,
    }),
    makeEvent(4, 'participant-joined', DEBATER_B_ID, T1, {
      user_id: DEBATER_B_ID,
      role: 'debater-B',
      screen_name: 'B',
      joined_at: T1,
    }),
    makeEvent(5, 'node-created', DEBATER_A_ID, T2, {
      node_id: NODE_ID_1,
      wording: 'Sky is blue.',
      created_by: DEBATER_A_ID,
      created_at: T2,
    }),
  ];
  for (const ev of events) applyEvent(projection, ev);
  return 6;
}

describe('applyEvent — facet-keyed vote arm', () => {
  it('facet-keyed vote writes to FacetState.perParticipant directly (no proposal lookup)', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    // Land a classify-node proposal so the classification facet has a
    // candidate value the vote attaches to. The facet-keyed vote does
    // NOT carry a proposal_id — it addresses the facet directly.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'vote', DEBATER_A_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        participant: DEBATER_A_ID,
        choice: 'agree',
        voted_at: T4,
      }),
    );
    const node = projection.getNode(NODE_ID_1);
    expect(node?.classificationFacet.perParticipant.get(DEBATER_A_ID)?.vote).toBe('agree');
    // The facet-keyed vote records the supplying proposal's id (the
    // candidate proposal) as informational metadata; the derivation
    // reads `vote` only.
    expect(node?.classificationFacet.perParticipant.get(DEBATER_A_ID)?.proposalEventId).toBe(
      PROPOSAL_ID_1,
    );
  });

  it('facet-keyed vote against a missing entity throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    seedThreeParticipantNode(projection);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(6, 'vote', DEBATER_A_ID, T3, {
          target: 'facet' as const,
          entity_kind: 'node' as const,
          entity_id: NEW_NODE_ID, // never created
          facet: 'classification' as const,
          participant: DEBATER_A_ID,
          choice: 'agree',
          voted_at: T3,
        }),
      ),
    ).toThrow(ReplayError);
  });

  it('facet-keyed vote on an inline-candidate wording facet records with empty proposalEventId', () => {
    // The wording facet enters life with `candidateProposalEventId =
    // null` (the wording came inline from node-created, not from a
    // proposal). A facet-keyed vote against it records empty-string for
    // the informational proposalEventId field (the derivation only
    // reads `vote`).
    const projection = createEmptyProjection(SESSION_ID);
    const seq = seedThreeParticipantNode(projection);
    applyEvent(
      projection,
      makeEvent(seq, 'vote', DEBATER_A_ID, T3, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'wording' as const,
        participant: DEBATER_A_ID,
        choice: 'dispute',
        voted_at: T3,
      }),
    );
    const node = projection.getNode(NODE_ID_1);
    expect(node?.wordingFacet.perParticipant.get(DEBATER_A_ID)?.vote).toBe('dispute');
    expect(node?.wordingFacet.perParticipant.get(DEBATER_A_ID)?.proposalEventId).toBe('');
  });
});

describe('applyEvent — facet-keyed commit arm', () => {
  it('facet-keyed commit stamps committedAt + committedCandidateValue + facet.value', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T4,
      }),
    );
    const node = projection.getNode(NODE_ID_1);
    expect(node?.classificationFacet.committedAt).toBe(T4);
    expect(node?.classificationFacet.committedCandidateValue).toBe('fact');
    expect(node?.classificationFacet.value).toBe('fact');
    expect(node?.classificationFacet.status).toBe('agreed');
    // The facet-keyed commit does NOT add to committedProposals — the
    // facet-keyed commit hangs off the facet, not a proposal id.
    expect(projection.committedProposalCount()).toBe(0);
  });

  it('facet-keyed commit against a missing entity throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    seedThreeParticipantNode(projection);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(6, 'commit', MODERATOR_ID, T3, {
          target: 'facet' as const,
          entity_kind: 'node' as const,
          entity_id: NEW_NODE_ID,
          facet: 'classification' as const,
          committed_by: MODERATOR_ID,
          committed_at: T3,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

describe('applyEvent — facet-keyed meta-disagreement-marked arm', () => {
  it('facet-keyed meta-disagreement flips FacetState.metaDisagreement + status', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'meta-disagreement-marked', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        marked_by: MODERATOR_ID,
        marked_at: T4,
      }),
    );
    const node = projection.getNode(NODE_ID_1);
    expect(node?.classificationFacet.metaDisagreement).toBe(true);
    expect(node?.classificationFacet.status).toBe('meta-disagreement');
    // The facet-keyed meta-disagreement does NOT record an
    // unresolvedMetaDisagreement entry — the facet-keyed mark hangs
    // off the facet, not a proposal id.
    expect(projection.unresolvedMetaDisagreementCount()).toBe(0);
  });

  it('facet-keyed meta-disagreement-marked against a missing entity throws ReplayError', () => {
    const projection = createEmptyProjection(SESSION_ID);
    seedThreeParticipantNode(projection);
    expect(() =>
      applyEvent(
        projection,
        makeEvent(6, 'meta-disagreement-marked', MODERATOR_ID, T3, {
          target: 'facet' as const,
          entity_kind: 'node' as const,
          entity_id: NEW_NODE_ID,
          facet: 'classification' as const,
          marked_by: MODERATOR_ID,
          marked_at: T3,
        }),
      ),
    ).toThrow(ReplayError);
  });
});

describe('applyEvent — mixed-arm log replay', () => {
  it('a log mixing proposal-keyed and facet-keyed vote/commit/meta-mark + withdraw replays without throwing', () => {
    // The methodology engine emits proposal-keyed today; the projection
    // walker must be ready to accept either arm so the engine-side
    // rewrite can land independently. This test pins the projection's
    // arm-tolerance on a single log that mixes:
    //   - a proposal-keyed vote + commit (today's engine emission);
    //   - a facet-keyed vote + commit (tomorrow's engine emission);
    //   - a withdraw-agreement event against the facet-keyed-committed
    //     facet (already implemented by the predecessor refactor);
    //   - a facet-keyed meta-disagreement-marked against a different
    //     facet.
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);

    // Add a second node so we have two distinct facet targets.
    applyEvent(
      projection,
      makeEvent(seq++, 'node-created', DEBATER_B_ID, T2, {
        node_id: NODE_ID_2,
        wording: 'A rebuttal.',
        created_by: DEBATER_B_ID,
        created_at: T2,
      }),
    );

    // PROPOSAL-KEYED ARM: classify NODE_ID_1.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    for (const voter of [MODERATOR_ID, DEBATER_A_ID, DEBATER_B_ID]) {
      applyEvent(
        projection,
        makeEvent(seq++, 'vote', voter, T4, {
          target: 'proposal' as const,
          proposal_id: PROPOSAL_ID_1,
          participant: voter,
          choice: 'agree',
          voted_at: T4,
        }),
      );
    }
    applyEvent(
      projection,
      makeEvent(seq++, 'commit', MODERATOR_ID, T5, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T5,
      }),
    );

    // FACET-KEYED ARM: classify NODE_ID_2.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T6, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_2, classification: 'value' },
      }),
      id: PROPOSAL_ID_2,
    });
    for (const voter of [MODERATOR_ID, DEBATER_A_ID, DEBATER_B_ID]) {
      applyEvent(
        projection,
        makeEvent(seq++, 'vote', voter, T7, {
          target: 'facet' as const,
          entity_kind: 'node' as const,
          entity_id: NODE_ID_2,
          facet: 'classification' as const,
          participant: voter,
          choice: 'agree',
          voted_at: T7,
        }),
      );
    }
    applyEvent(
      projection,
      makeEvent(seq++, 'commit', MODERATOR_ID, T8, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_2,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T8,
      }),
    );

    // WITHDRAW-AGREEMENT against the facet-keyed-committed facet.
    applyEvent(
      projection,
      makeEvent(seq, 'withdraw-agreement', DEBATER_B_ID, T9, {
        entity_kind: 'node' as const,
        entity_id: NODE_ID_2,
        facet: 'classification' as const,
        participant: DEBATER_B_ID,
        withdrawn_at: T9,
      }),
    );

    // Final state: both nodes' classification facets show the
    // committed value; node 2's facet has the withdrawal recorded;
    // node 1's pending proposal is cleared.
    const node1 = projection.getNode(NODE_ID_1);
    const node2 = projection.getNode(NODE_ID_2);
    expect(node1?.classificationFacet.value).toBe('fact');
    expect(node1?.classificationFacet.status).toBe('agreed');
    expect(node2?.classificationFacet.value).toBe('value');
    expect(node2?.classificationFacet.committedAt).toBe(T8);
    expect(node2?.classificationFacet.withdrawals.has(DEBATER_B_ID)).toBe(true);
    // Both proposals are out of the pending bucket: PROPOSAL_ID_1 via
    // the proposal-keyed commit's direct removal, PROPOSAL_ID_2 via the
    // facet-keyed commit's facet-resolution sweep. A facet-keyed commit
    // resolves the facet and any pending proposal whose payload targets
    // it is unreachable — a subsequent commit attempt on that proposal
    // would be rejected by `checkUnanimousAgreeFacet`'s `'committed'`
    // dispatch — so the projection clears the bucket in lockstep with
    // the facet stamp.
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();

    // Derivation surfaces the right statuses on top of the new shapes.
    expect(deriveFacetStatus(projection, 'node', NODE_ID_1, 'classification')).toBe('committed');
    expect(deriveFacetStatus(projection, 'node', NODE_ID_2, 'classification')).toBe('withdrawn');
  });
});

// ---------------------------------------------------------------
// Facet-resolution sweep — a commit / meta-disagreement-marked event
// resolves the targeted facet and EVERY pending proposal whose payload
// names that facet target must leave `pendingProposals` in lockstep.
// Otherwise a moderator looking at the pending list would see rows
// whose commit attempt is guaranteed to be rejected (the engine's
// `checkUnanimousAgreeFacet` short-circuits on a facet whose status
// is `'committed'` / `'meta-disagreement'` per
// `apps/server/src/methodology/handlers/commit.ts`).
//
// The fix covers both shapes the terminator can take:
//
//   - **facet-keyed** terminator → walk `pendingProposals` for any
//     payload targeting `(entity_kind, entity_id, facet)` and clear
//     each;
//   - **proposal-keyed** terminator on a facet-valued sub-kind → clear
//     the named proposal AND any sibling whose payload targets the same
//     facet (per ADR 0030 §7 a new facet-valued proposal supersedes the
//     prior candidate, leaving the predecessor pending under the old
//     code — the commit on the superseder also resolves the facet, so
//     the predecessor must clear too).
// ---------------------------------------------------------------

describe('applyEvent — facet-resolution sweep clears stale pending proposals', () => {
  it('facet-keyed commit clears the lone pending proposal that targeted the facet', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    expect(projection.pendingProposalCount()).toBe(1);
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T4,
      }),
    );
    expect(projection.pendingProposalCount()).toBe(0);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
  });

  it('facet-keyed commit clears EVERY pending proposal targeting the facet (two superseding siblings)', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    // Two classify-node proposals on the same facet; the second
    // supersedes the first as the facet's candidate per ADR 0030 §7,
    // but the first's `PendingProposal` record stays in the bucket.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_B_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
      }),
      id: PROPOSAL_ID_2,
    });
    expect(projection.pendingProposalCount()).toBe(2);
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T4,
      }),
    );
    expect(projection.pendingProposalCount()).toBe(0);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();
  });

  it('proposal-keyed commit on a facet-valued proposal also clears a superseded sibling on the same facet', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_B_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
      }),
      id: PROPOSAL_ID_2,
    });
    // Vote unanimous-agree on the latest candidate so the proposal-
    // keyed commit's `checkUnanimousAgreeFacet` path is structurally
    // consistent (the projection-side replay doesn't re-check, but
    // building a realistic log keeps the test honest).
    for (const voter of [MODERATOR_ID, DEBATER_A_ID, DEBATER_B_ID]) {
      applyEvent(
        projection,
        makeEvent(seq++, 'vote', voter, T4, {
          target: 'proposal' as const,
          proposal_id: PROPOSAL_ID_2,
          participant: voter,
          choice: 'agree',
          voted_at: T4,
        }),
      );
    }
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T5, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_2,
        committed_by: MODERATOR_ID,
        committed_at: T5,
      }),
    );
    expect(projection.pendingProposalCount()).toBe(0);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();
  });

  it('proposal-keyed commit on a structural (axiom-mark) proposal does NOT clear pending proposals on the same node', () => {
    // Axiom-mark and other structural sub-kinds have no facet target,
    // so the sweep does nothing: pending proposals targeting unrelated
    // facets on the same node must survive.
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    // A pending classify-node on the node (targets classification).
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    // A pending axiom-mark on the same node (no facet target).
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'axiom-mark', node_id: NODE_ID_1, participant: DEBATER_A_ID },
      }),
      id: PROPOSAL_ID_2,
    });
    for (const voter of [MODERATOR_ID, DEBATER_B_ID]) {
      applyEvent(
        projection,
        makeEvent(seq++, 'vote', voter, T4, {
          target: 'proposal' as const,
          proposal_id: PROPOSAL_ID_2,
          participant: voter,
          choice: 'agree',
          voted_at: T4,
        }),
      );
    }
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T5, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_2,
        committed_by: MODERATOR_ID,
        committed_at: T5,
      }),
    );
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeDefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();
  });

  it('facet-keyed commit clears only the targeted facet — proposals on a different facet of the same node survive', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    // classify-node targets classification.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    // set-node-substance targets substance.
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_B_ID, T3, {
        proposal: { kind: 'set-node-substance', node_id: NODE_ID_1, value: 'agreed' },
      }),
      id: PROPOSAL_ID_2,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T4,
      }),
    );
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeDefined();
  });

  it('facet-keyed meta-disagreement clears every pending proposal targeting the facet', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_B_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
      }),
      id: PROPOSAL_ID_2,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'meta-disagreement-marked', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        marked_by: MODERATOR_ID,
        marked_at: T4,
      }),
    );
    expect(projection.pendingProposalCount()).toBe(0);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();
  });

  it('proposal-keyed meta-disagreement on a facet-valued proposal also clears a superseded sibling on the same facet', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedThreeParticipantNode(projection);
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_B_ID, T3, {
        proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
      }),
      id: PROPOSAL_ID_2,
    });
    applyEvent(
      projection,
      makeEvent(seq, 'meta-disagreement-marked', MODERATOR_ID, T4, {
        target: 'proposal' as const,
        proposal_id: PROPOSAL_ID_2,
        marked_by: MODERATOR_ID,
        marked_at: T4,
      }),
    );
    expect(projection.pendingProposalCount()).toBe(0);
    expect(projection.getPendingProposal(PROPOSAL_ID_1)).toBeUndefined();
    expect(projection.getPendingProposal(PROPOSAL_ID_2)).toBeUndefined();
  });

  it('projectFromLog replay: a log with a stale predecessor + a committing superseder yields zero pending', () => {
    // The on-load replay path (projectFromLog) goes through the same
    // applyEvent dispatcher, but pin the round-trip explicitly: rebuilding
    // a session from disk must not surface phantom pending proposals.
    const events: Event[] = [
      makeEvent(1, 'session-created', HOST_ID, T0, {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 'Test',
        created_at: T0,
      }),
      makeEvent(2, 'participant-joined', MODERATOR_ID, T1, {
        user_id: MODERATOR_ID,
        role: 'moderator',
        screen_name: 'Mod',
        joined_at: T1,
      }),
      makeEvent(3, 'participant-joined', DEBATER_A_ID, T1, {
        user_id: DEBATER_A_ID,
        role: 'debater-A',
        screen_name: 'A',
        joined_at: T1,
      }),
      makeEvent(4, 'participant-joined', DEBATER_B_ID, T1, {
        user_id: DEBATER_B_ID,
        role: 'debater-B',
        screen_name: 'B',
        joined_at: T1,
      }),
      makeEvent(5, 'node-created', DEBATER_A_ID, T2, {
        node_id: NODE_ID_1,
        wording: 'Sky is blue.',
        created_by: DEBATER_A_ID,
        created_at: T2,
      }),
      {
        ...makeEvent(6, 'proposal', DEBATER_A_ID, T3, {
          proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
        }),
        id: PROPOSAL_ID_1,
      },
      {
        ...makeEvent(7, 'proposal', DEBATER_B_ID, T3, {
          proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
        }),
        id: PROPOSAL_ID_2,
      },
      makeEvent(8, 'commit', MODERATOR_ID, T4, {
        target: 'facet' as const,
        entity_kind: 'node' as const,
        entity_id: NODE_ID_1,
        facet: 'classification' as const,
        committed_by: MODERATOR_ID,
        committed_at: T4,
      }),
    ];
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.pendingProposalCount()).toBe(0);
  });
});

// ---------------------------------------------------------------
// Per-proposal-sub-kind structural commit effects.
// ---------------------------------------------------------------

function seedNodeAndProposal(
  events: Event[],
  proposalId: string,
  proposal: Extract<Event, { kind: 'proposal' }>['payload']['proposal'],
  startSeq: number,
): void {
  events.push({
    ...makeEvent(startSeq, 'proposal', DEBATER_A_ID, T1, { proposal }),
    id: proposalId,
  });
}

describe('commit effects — structural', () => {
  it('classify-node sets classification facet to the proposed value', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'classify-node', node_id: NODE_ID_1, classification: 'value' },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.classificationFacet.value).toBe('value');
  });

  it('set-node-substance sets the substance facet', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'set-node-substance', node_id: NODE_ID_1, value: 'agreed' },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.substanceFacet.value).toBe('agreed');
  });

  it('set-edge-substance sets the substance facet on the edge', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_2,
        wording: 'b',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(3, 'edge-created', DEBATER_A_ID, T0, {
        edge_id: EDGE_ID_1,
        role: 'supports',
        source_node_id: NODE_ID_1,
        target_node_id: NODE_ID_2,
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'set-edge-substance', edge_id: EDGE_ID_1, value: 'disputed' },
      4,
    );
    events.push(
      makeEvent(5, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getEdge(EDGE_ID_1)?.substanceFacet.value).toBe('disputed');
  });

  it('edit-wording (reword) updates wording in place', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'old',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'edit-wording',
        edit_kind: 'reword',
        node_id: NODE_ID_1,
        new_wording: 'new',
      },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.wording).toBe('new');
  });

  it('edit-wording (restructure) marks old node not-visible and keeps the new node visible', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'old',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'node-created', DEBATER_A_ID, T1, {
        node_id: NEW_NODE_ID,
        wording: 'replaced',
        created_by: DEBATER_A_ID,
        created_at: T1,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'edit-wording',
        edit_kind: 'restructure',
        node_id: NODE_ID_1,
        new_wording: 'replaced',
        new_node_id: NEW_NODE_ID,
      },
      3,
    );
    events.push(
      makeEvent(4, 'commit', MODERATOR_ID, T3, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T3,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.visible).toBe(false);
    expect(projection.getNode(NEW_NODE_ID)?.visible).toBe(true);
  });

  it('decompose commit makes the parent not-visible', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'parent',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'decompose',
        parent_node_id: NODE_ID_1,
        components: [
          {
            wording: 'c1',
            classification: 'fact',
            node_id: '00000000-0000-4000-8000-00000000c001',
          },
          {
            wording: 'c2',
            classification: 'fact',
            node_id: '00000000-0000-4000-8000-00000000c002',
          },
        ],
      },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.visible).toBe(false);
  });

  it('interpretive-split commit makes the parent not-visible', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'ambiguous',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'interpretive-split',
        parent_node_id: NODE_ID_1,
        readings: [
          {
            wording: 'reading1',
            classification: 'fact',
            node_id: '00000000-0000-4000-8000-00000000c003',
          },
          {
            wording: 'reading2',
            classification: 'fact',
            node_id: '00000000-0000-4000-8000-00000000c004',
          },
        ],
      },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.visible).toBe(false);
  });

  it('axiom-mark commit records the (node, participant) pair', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'axiom',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'axiom-mark', node_id: NODE_ID_1, participant: DEBATER_A_ID },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.axiomMarks.has(DEBATER_A_ID)).toBe(true);
  });

  it('break-edge commit marks the edge not-visible', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_2,
        wording: 'b',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(3, 'edge-created', DEBATER_A_ID, T0, {
        edge_id: EDGE_ID_1,
        role: 'supports',
        source_node_id: NODE_ID_1,
        target_node_id: NODE_ID_2,
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(events, PROPOSAL_ID_1, { kind: 'break-edge', edge_id: EDGE_ID_1 }, 4);
    events.push(
      makeEvent(5, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getEdge(EDGE_ID_1)?.visible).toBe(false);
  });

  it('amend-node commit updates the node wording in place', () => {
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'old',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'amend-node', node_id: NODE_ID_1, new_content: 'amended' },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    expect(projection.getNode(NODE_ID_1)?.wording).toBe('amended');
  });

  // -------------------------------------------------------------
  // Per-component facet-stamping cover for the two multi-component
  // sub-kinds (`decompose`, `interpretive-split`). Refinement:
  // tasks/refinements/data-and-methodology/
  //   replay_decompose_commit_marks_component_classification_committed.md
  // TaskJuggler:
  // data_and_methodology.methodology_engine.
  //   replay_decompose_commit_marks_component_classification_committed
  //
  // Per the refinement's D1: the per-component stamping happens at
  // the `handleCommit` call-site via the renamed plural
  // `facetTargetsForProposal` helper. Each component's classification
  // facet gets stamped with the parent decompose / interpretive-split
  // proposal event's id (per D4) and the commit event's `committed_at`
  // (per D5). Together with `deriveFacetStatus` rule 5 this flips
  // each component's classification facet from `'proposed'` to
  // `'committed'` post-commit.
  // -------------------------------------------------------------

  it('decompose commit stamps per-component classification facets with committedProposalEventId + committedAt', () => {
    const C1 = '00000000-0000-4000-8000-00000000c001';
    const C2 = '00000000-0000-4000-8000-00000000c002';
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'parent',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'participant-joined', MODERATOR_ID, T0, {
        user_id: MODERATOR_ID,
        role: 'moderator',
        screen_name: 'Mod',
        joined_at: T0,
      }),
      // Components are emitted by the propose handler as paired
      // `node-created` + `entity-included` events ahead of the
      // proposal event itself (per commit 166b407). Their facets
      // start as `'proposed'`.
      makeEvent(3, 'node-created', DEBATER_A_ID, T0, {
        node_id: C1,
        wording: 'c1',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(4, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: C1,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
      makeEvent(5, 'node-created', DEBATER_A_ID, T0, {
        node_id: C2,
        wording: 'c2',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(6, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: C2,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'decompose',
        parent_node_id: NODE_ID_1,
        components: [
          { wording: 'c1', classification: 'fact', node_id: C1 },
          { wording: 'c2', classification: 'fact', node_id: C2 },
        ],
      },
      7,
    );
    events.push(
      makeEvent(8, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );

    const projection = projectFromLog(events, SESSION_ID);

    // Both components' classification facets carry the SAME
    // commit pair — the parent proposal commits ONCE, expressed N
    // times for the N components (per D4 of the refinement).
    const c1 = projection.getNode(C1);
    const c2 = projection.getNode(C2);
    expect(c1?.classificationFacet.committedProposalEventId).toBe(PROPOSAL_ID_1);
    expect(c1?.classificationFacet.committedAt).toBe(T2);
    expect(c2?.classificationFacet.committedProposalEventId).toBe(PROPOSAL_ID_1);
    expect(c2?.classificationFacet.committedAt).toBe(T2);

    // `deriveFacetStatus` rule 5 returns `'committed'` once the
    // marker is stamped and no current dispute / withdraw exists.
    expect(deriveFacetStatus(projection, 'node', C1, 'classification')).toBe('committed');
    expect(deriveFacetStatus(projection, 'node', C2, 'classification')).toBe('committed');

    // The parent's classification facet is NOT touched by the
    // decompose commit — its commit-state derives from its own
    // prior `classify-node` commit (which this fixture doesn't
    // include, so the parent's marker stays `null`).
    const parent = projection.getNode(NODE_ID_1);
    expect(parent?.classificationFacet.committedProposalEventId).toBeNull();
    expect(parent?.classificationFacet.committedAt).toBeNull();

    // Structural-arm behaviour preserved.
    expect(parent?.visible).toBe(false);
  });

  it('interpretive-split commit stamps per-reading classification facets with committedProposalEventId + committedAt', () => {
    const R1 = '00000000-0000-4000-8000-00000000c003';
    const R2 = '00000000-0000-4000-8000-00000000c004';
    const R3 = '00000000-0000-4000-8000-00000000c005';
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'ambiguous',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'participant-joined', MODERATOR_ID, T0, {
        user_id: MODERATOR_ID,
        role: 'moderator',
        screen_name: 'Mod',
        joined_at: T0,
      }),
      makeEvent(3, 'node-created', DEBATER_A_ID, T0, {
        node_id: R1,
        wording: 'reading1',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(4, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: R1,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
      makeEvent(5, 'node-created', DEBATER_A_ID, T0, {
        node_id: R2,
        wording: 'reading2',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(6, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: R2,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
      makeEvent(7, 'node-created', DEBATER_A_ID, T0, {
        node_id: R3,
        wording: 'reading3',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(8, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: R3,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'interpretive-split',
        parent_node_id: NODE_ID_1,
        readings: [
          { wording: 'reading1', classification: 'fact', node_id: R1 },
          { wording: 'reading2', classification: 'fact', node_id: R2 },
          { wording: 'reading3', classification: 'fact', node_id: R3 },
        ],
      },
      9,
    );
    events.push(
      makeEvent(10, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );

    const projection = projectFromLog(events, SESSION_ID);

    for (const readingId of [R1, R2, R3]) {
      const reading = projection.getNode(readingId);
      expect(reading?.classificationFacet.committedProposalEventId).toBe(PROPOSAL_ID_1);
      expect(reading?.classificationFacet.committedAt).toBe(T2);
      expect(deriveFacetStatus(projection, 'node', readingId, 'classification')).toBe('committed');
    }

    // Structural-arm behaviour preserved.
    expect(projection.getNode(NODE_ID_1)?.visible).toBe(false);
  });

  it('decompose commit replay round-trip preserves per-component committed-state deterministically', () => {
    const C1 = '00000000-0000-4000-8000-00000000c001';
    const C2 = '00000000-0000-4000-8000-00000000c002';
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'parent',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(2, 'node-created', DEBATER_A_ID, T0, {
        node_id: C1,
        wording: 'c1',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(3, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: C1,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
      makeEvent(4, 'node-created', DEBATER_A_ID, T0, {
        node_id: C2,
        wording: 'c2',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
      makeEvent(5, 'entity-included', MODERATOR_ID, T0, {
        entity_kind: 'node',
        entity_id: C2,
        included_by: MODERATOR_ID,
        included_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      {
        kind: 'decompose',
        parent_node_id: NODE_ID_1,
        components: [
          { wording: 'c1', classification: 'fact', node_id: C1 },
          { wording: 'c2', classification: 'fact', node_id: C2 },
        ],
      },
      6,
    );
    events.push(
      makeEvent(7, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );

    const projectionA = projectFromLog(events, SESSION_ID);
    const projectionB = projectFromLog(events, SESSION_ID);

    // Per-component stamping is deterministic across replays —
    // the same log produces identical projection state for both
    // components' classification facets.
    expect(projectionA.getNode(C1)?.classificationFacet.committedProposalEventId).toBe(
      projectionB.getNode(C1)?.classificationFacet.committedProposalEventId,
    );
    expect(projectionA.getNode(C1)?.classificationFacet.committedAt).toBe(
      projectionB.getNode(C1)?.classificationFacet.committedAt,
    );
    expect(projectionA.getNode(C2)?.classificationFacet.committedProposalEventId).toBe(
      projectionB.getNode(C2)?.classificationFacet.committedProposalEventId,
    );
    expect(projectionA.getNode(C2)?.classificationFacet.committedAt).toBe(
      projectionB.getNode(C2)?.classificationFacet.committedAt,
    );
  });

  it('classify-node commit still stamps committedProposalEventId on the classificationFacet (single-target regression)', () => {
    // Single-target sub-kinds remain unchanged by the plural-
    // helper rename per the refinement's Case 4. This regression
    // pins that the four single-target sub-kinds keep their
    // 1-element-array stamping behaviour.
    const events: Event[] = [
      makeEvent(1, 'node-created', DEBATER_A_ID, T0, {
        node_id: NODE_ID_1,
        wording: 'a',
        created_by: DEBATER_A_ID,
        created_at: T0,
      }),
    ];
    seedNodeAndProposal(
      events,
      PROPOSAL_ID_1,
      { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
      2,
    );
    events.push(
      makeEvent(3, 'commit', MODERATOR_ID, T2, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_1,
        committed_by: MODERATOR_ID,
        committed_at: T2,
      }),
    );
    const projection = projectFromLog(events, SESSION_ID);
    const node = projection.getNode(NODE_ID_1);
    expect(node?.classificationFacet.committedProposalEventId).toBe(PROPOSAL_ID_1);
    expect(node?.classificationFacet.committedAt).toBe(T2);
  });
});

// ---------------------------------------------------------------
// Snapshots.
// ---------------------------------------------------------------

describe('applyEvent — snapshot-created', () => {
  it('records the snapshot in the projection without affecting the graph', () => {
    const projection = createEmptyProjection(SESSION_ID);
    applyEvent(
      projection,
      makeEvent(1, 'snapshot-created', MODERATOR_ID, T0, {
        snapshot_id: SNAPSHOT_ID_1,
        label: 'midpoint',
        log_position: 1,
      }),
    );
    expect(projection.getSnapshot(SNAPSHOT_ID_1)?.label).toBe('midpoint');
    expect(projection.snapshotCount()).toBe(1);
    expect(projection.nodeCount()).toBe(0);
  });
});

// ---------------------------------------------------------------
// Session id mismatch.
// ---------------------------------------------------------------

describe('applyEvent — session id check', () => {
  it('throws ReplayError if the event.sessionId mismatches', () => {
    const projection = createEmptyProjection(SESSION_ID);
    const event: Event = {
      id: evId(1),
      sessionId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      sequence: 1,
      kind: 'session-created',
      actor: HOST_ID,
      payload: {
        host_user_id: HOST_ID,
        privacy: 'public',
        solo: false,
        topic: 't',
        created_at: T0,
      },
      createdAt: T0,
    };
    expect(() => applyEvent(projection, event)).toThrow(ReplayError);
  });
});

// ---------------------------------------------------------------
// Round-trip property: projectFromLog === iterative applyEvent
// from empty.
// ---------------------------------------------------------------

function buildRandomLog(): Event[] {
  // Deterministic sequence: 4 nodes, 3 edges, 2 proposals each with
  // a commit and a vote. The point of the property test is "the
  // dispatcher is invariant in entry shape," so the log only needs
  // to exercise multiple kinds — it doesn't need to be enormous.
  const events: Event[] = [];
  events.push(
    makeEvent(1, 'session-created', HOST_ID, T0, {
      host_user_id: HOST_ID,
      privacy: 'public',
      solo: false,
      topic: 't',
      created_at: T0,
    }),
  );
  events.push(
    makeEvent(2, 'participant-joined', MODERATOR_ID, T1, {
      user_id: MODERATOR_ID,
      role: 'moderator',
      screen_name: 'M',
      joined_at: T1,
    }),
  );
  events.push(
    makeEvent(3, 'participant-joined', DEBATER_A_ID, T1, {
      user_id: DEBATER_A_ID,
      role: 'debater-A',
      screen_name: 'A',
      joined_at: T1,
    }),
  );
  events.push(
    makeEvent(4, 'node-created', DEBATER_A_ID, T2, {
      node_id: NODE_ID_1,
      wording: 'n1',
      created_by: DEBATER_A_ID,
      created_at: T2,
    }),
  );
  events.push(
    makeEvent(5, 'node-created', DEBATER_A_ID, T2, {
      node_id: NODE_ID_2,
      wording: 'n2',
      created_by: DEBATER_A_ID,
      created_at: T2,
    }),
  );
  events.push(
    makeEvent(6, 'node-created', DEBATER_A_ID, T2, {
      node_id: NODE_ID_3,
      wording: 'n3',
      created_by: DEBATER_A_ID,
      created_at: T2,
    }),
  );
  events.push(
    makeEvent(7, 'edge-created', DEBATER_A_ID, T3, {
      edge_id: EDGE_ID_1,
      role: 'supports',
      source_node_id: NODE_ID_1,
      target_node_id: NODE_ID_2,
      created_by: DEBATER_A_ID,
      created_at: T3,
    }),
  );
  events.push({
    ...makeEvent(8, 'proposal', DEBATER_A_ID, T4, {
      proposal: { kind: 'classify-node', node_id: NODE_ID_1, classification: 'fact' },
    }),
    id: PROPOSAL_ID_1,
  });
  events.push(
    makeEvent(9, 'vote', MODERATOR_ID, T5, {
      target: 'proposal' as const,
      proposal_id: PROPOSAL_ID_1,
      participant: MODERATOR_ID,
      choice: 'agree',
      voted_at: T5,
    }),
  );
  events.push(
    makeEvent(10, 'commit', MODERATOR_ID, T6, {
      target: 'proposal',
      proposal_id: PROPOSAL_ID_1,
      committed_by: MODERATOR_ID,
      committed_at: T6,
    }),
  );
  events.push({
    ...makeEvent(11, 'proposal', DEBATER_A_ID, T7, {
      proposal: { kind: 'set-node-substance', node_id: NODE_ID_2, value: 'agreed' },
    }),
    id: PROPOSAL_ID_2,
  });
  events.push(
    makeEvent(12, 'commit', MODERATOR_ID, T8, {
      target: 'proposal',
      proposal_id: PROPOSAL_ID_2,
      committed_by: MODERATOR_ID,
      committed_at: T8,
    }),
  );
  events.push(
    makeEvent(13, 'snapshot-created', MODERATOR_ID, T9, {
      snapshot_id: SNAPSHOT_ID_1,
      label: 'midpoint',
      log_position: 12,
    }),
  );
  return events;
}

function projectionFingerprint(p: ReturnType<typeof createEmptyProjection>): string {
  // A stable serialization of the parts of the projection both
  // entry shapes must agree on. Built from the public iterators
  // and accessors.
  const nodes = [...p.nodes()]
    .map((n) => ({
      id: n.id,
      wording: n.wording,
      visible: n.visible,
      classification: n.classificationFacet.value,
      classificationStatus: n.classificationFacet.status,
      substance: n.substanceFacet.value,
      substanceStatus: n.substanceFacet.status,
      axiomMarks: [...n.axiomMarks.keys()].sort(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...p.edges()]
    .map((e) => ({
      id: e.id,
      role: e.role,
      source: e.sourceNodeId,
      target: e.targetNodeId,
      visible: e.visible,
      substance: e.substanceFacet.value,
      substanceStatus: e.substanceFacet.status,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const annotations = [...p.annotations()]
    .map((a) => ({ id: a.id, content: a.content, kind: a.kind, visible: a.visible }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const pending = [...p.pendingProposals()].map((pp) => pp.proposalEventId).sort();
  const snapshots = [...p.snapshots()]
    .map((s) => ({ id: s.snapshotId, label: s.label, position: s.logPosition }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const meta = [...p.unresolvedMetaDisagreements()].map((m) => m.proposalEventId).sort();
  const participants = [...p.currentParticipants()].map((pp) => pp.userId).sort();
  return JSON.stringify({
    sessionState: p.sessionState,
    nodes,
    edges,
    annotations,
    pending,
    snapshots,
    meta,
    participants,
  });
}

describe('round-trip property — projectFromLog ≡ iterative applyEvent', () => {
  it('replay-from-log and one-by-one apply produce identical projection state', () => {
    const events = buildRandomLog();

    const fromLog = projectFromLog(events, SESSION_ID);

    const incremental = createEmptyProjection(SESSION_ID);
    for (const ev of events) applyEvent(incremental, ev);

    expect(projectionFingerprint(fromLog)).toBe(projectionFingerprint(incremental));
  });
});

// ---------------------------------------------------------------
// projectFromLog — empty log.
// ---------------------------------------------------------------

describe('projectFromLog — empty input', () => {
  it('returns a fresh empty projection bound to the supplied sessionId', () => {
    const projection = projectFromLog([], SESSION_ID);
    expect(projection.sessionId).toBe(SESSION_ID);
    expect(projection.nodeCount()).toBe(0);
    expect(projection.sessionState).toBe('open');
  });
});

// ---------------------------------------------------------------
// Interpretive-split commit cluster — inherited edges + substance
// carry (ADR 0046).
//
// The write-side fan-out (commit.ts) emits, per (reading × qualifying
// parent edge): `edge-created` + `entity-included` + a facet-keyed
// `commit{carried_from_edge_id}`, all before the split's own
// proposal-keyed commit. This block pins the READ side: applying the
// full cluster lands the inherited edges visible with their substance
// facet in the parent edge's terminal state, while the readings' own
// substance stays proposed and the parent goes invisible.
// Refinement:
// tasks/refinements/data-and-methodology/interpretive_split_edge_inheritance.md
// ---------------------------------------------------------------

const SPLIT_READING_ID_1 = '00000000-0000-4000-8000-00000000ad01';
const SPLIT_READING_ID_2 = '00000000-0000-4000-8000-00000000ad02';
const INHERITED_EDGE_ID_1 = '00000000-0000-4000-8000-00000000ad11';
const INHERITED_EDGE_ID_2 = '00000000-0000-4000-8000-00000000ad12';
const UNKNOWN_EDGE_ID = '00000000-0000-4000-8000-00000000adff';

describe('applyEvent — interpretive-split commit cluster (ADR 0046 carry)', () => {
  // Seed through the committed-substance parent edge (NODE_ID_2 →
  // NODE_ID_3 via EDGE_ID_1), the propose-time reading fan-out, and the
  // pending split proposal. Returns the next sequence.
  function seedSplitPending(projection: ReturnType<typeof createEmptyProjection>): number {
    let seq = seedThreeParticipantNode(projection);
    applyEvent(
      projection,
      makeEvent(seq++, 'node-created', DEBATER_A_ID, T2, {
        node_id: NODE_ID_2,
        wording: 'Parent under split.',
        created_by: DEBATER_A_ID,
        created_at: T2,
      }),
    );
    applyEvent(
      projection,
      makeEvent(seq++, 'node-created', DEBATER_B_ID, T2, {
        node_id: NODE_ID_3,
        wording: 'Target of the rebut.',
        created_by: DEBATER_B_ID,
        created_at: T2,
      }),
    );
    applyEvent(
      projection,
      makeEvent(seq++, 'edge-created', DEBATER_A_ID, T3, {
        edge_id: EDGE_ID_1,
        role: 'rebuts',
        source_node_id: NODE_ID_2,
        target_node_id: NODE_ID_3,
        created_by: DEBATER_A_ID,
        created_at: T3,
      }),
    );
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T4, {
        proposal: { kind: 'set-edge-substance', edge_id: EDGE_ID_1, value: 'agreed' },
      }),
      id: PROPOSAL_ID_1,
    });
    applyEvent(
      projection,
      makeEvent(seq++, 'commit', MODERATOR_ID, T5, {
        target: 'facet' as const,
        entity_kind: 'edge' as const,
        entity_id: EDGE_ID_1,
        facet: 'substance' as const,
        committed_by: MODERATOR_ID,
        committed_at: T5,
      }),
    );
    for (const [readingId, wording] of [
      [SPLIT_READING_ID_1, 'Reading one.'],
      [SPLIT_READING_ID_2, 'Reading two.'],
    ] as const) {
      applyEvent(
        projection,
        makeEvent(seq++, 'node-created', DEBATER_A_ID, T6, {
          node_id: readingId,
          wording,
          created_by: DEBATER_A_ID,
          created_at: T6,
        }),
      );
      applyEvent(
        projection,
        makeEvent(seq++, 'entity-included', DEBATER_A_ID, T6, {
          entity_kind: 'node',
          entity_id: readingId,
          included_by: DEBATER_A_ID,
          included_at: T6,
        }),
      );
    }
    applyEvent(projection, {
      ...makeEvent(seq++, 'proposal', DEBATER_A_ID, T6, {
        proposal: {
          kind: 'interpretive-split',
          parent_node_id: NODE_ID_2,
          readings: [
            { wording: 'Reading one.', classification: 'fact', node_id: SPLIT_READING_ID_1 },
            { wording: 'Reading two.', classification: 'value', node_id: SPLIT_READING_ID_2 },
          ],
        },
      }),
      id: PROPOSAL_ID_2,
    });
    return seq;
  }

  // Apply the commit-time cluster for one inherited edge; returns the
  // changes from the carried commit application.
  function applyInheritedCluster(
    projection: ReturnType<typeof createEmptyProjection>,
    seq: number,
    inheritedEdgeId: string,
    readingId: string,
  ): ReturnType<typeof applyEvent> {
    applyEvent(
      projection,
      makeEvent(seq, 'edge-created', MODERATOR_ID, T7, {
        edge_id: inheritedEdgeId,
        role: 'rebuts',
        source_node_id: readingId,
        target_node_id: NODE_ID_3,
        created_by: MODERATOR_ID,
        created_at: T7,
      }),
    );
    applyEvent(
      projection,
      makeEvent(seq + 1, 'entity-included', MODERATOR_ID, T7, {
        entity_kind: 'edge',
        entity_id: inheritedEdgeId,
        included_by: MODERATOR_ID,
        included_at: T7,
      }),
    );
    return applyEvent(
      projection,
      makeEvent(seq + 2, 'commit', MODERATOR_ID, T7, {
        target: 'facet' as const,
        entity_kind: 'edge' as const,
        entity_id: inheritedEdgeId,
        facet: 'substance' as const,
        committed_by: MODERATOR_ID,
        committed_at: T7,
        carried_from_edge_id: EDGE_ID_1,
      }),
    );
  }

  it('applies the full cluster: inherited edges visible + terminal substance, readings proposed, parent invisible', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedSplitPending(projection);
    const carriedChanges1 = applyInheritedCluster(
      projection,
      seq,
      INHERITED_EDGE_ID_1,
      SPLIT_READING_ID_1,
    );
    seq += 3;
    applyInheritedCluster(projection, seq, INHERITED_EDGE_ID_2, SPLIT_READING_ID_2);
    seq += 3;
    applyEvent(
      projection,
      makeEvent(seq, 'commit', MODERATOR_ID, T8, {
        target: 'proposal',
        proposal_id: PROPOSAL_ID_2,
        committed_by: MODERATOR_ID,
        committed_at: T8,
      }),
    );

    // The carried commit surfaces through the change feed (unlike the
    // generic facet arm, the carried value is known string-shaped).
    expect(carriedChanges1).toContainEqual({
      kind: 'facet-updated',
      entityKind: 'edge',
      entityId: INHERITED_EDGE_ID_1,
      facet: 'substance',
      value: 'agreed',
      status: 'agreed',
    });

    for (const inheritedId of [INHERITED_EDGE_ID_1, INHERITED_EDGE_ID_2]) {
      const edge = projection.getEdge(inheritedId);
      expect(edge).toBeDefined();
      expect(edge!.visible).toBe(true);
      // Terminal substance state copied from the parent edge — value,
      // candidate pinning, and commit marker; vote state NOT copied.
      expect(edge!.substanceFacet.value).toBe('agreed');
      expect(edge!.substanceFacet.status).toBe('agreed');
      expect(edge!.substanceFacet.candidateValue).toBe('agreed');
      expect(edge!.substanceFacet.committedCandidateValue).toBe('agreed');
      expect(edge!.substanceFacet.committedAt).toBe(T7);
      expect(edge!.substanceFacet.perParticipant.size).toBe(0);
    }
    // The readings' own substance stays proposed (awaiting-proposal —
    // no candidate, no commit).
    for (const readingId of [SPLIT_READING_ID_1, SPLIT_READING_ID_2]) {
      const reading = projection.getNode(readingId);
      expect(reading).toBeDefined();
      expect(reading!.visible).toBe(true);
      expect(reading!.substanceFacet.status).toBe('proposed');
      expect(reading!.substanceFacet.candidateValue).toBeNull();
      expect(reading!.substanceFacet.committedAt).toBeNull();
    }
    // The proposal-keyed commit flipped the parent invisible.
    expect(projection.getNode(NODE_ID_2)!.visible).toBe(false);
  });

  it('throws ReplayError when carried_from_edge_id does not resolve', () => {
    const projection = createEmptyProjection(SESSION_ID);
    let seq = seedSplitPending(projection);
    applyEvent(
      projection,
      makeEvent(seq++, 'edge-created', MODERATOR_ID, T7, {
        edge_id: INHERITED_EDGE_ID_1,
        role: 'rebuts',
        source_node_id: SPLIT_READING_ID_1,
        target_node_id: NODE_ID_3,
        created_by: MODERATOR_ID,
        created_at: T7,
      }),
    );
    expect(() =>
      applyEvent(
        projection,
        makeEvent(seq, 'commit', MODERATOR_ID, T7, {
          target: 'facet' as const,
          entity_kind: 'edge' as const,
          entity_id: INHERITED_EDGE_ID_1,
          facet: 'substance' as const,
          committed_by: MODERATOR_ID,
          committed_at: T7,
          carried_from_edge_id: UNKNOWN_EDGE_ID,
        }),
      ),
    ).toThrow(ReplayError);
  });
});
