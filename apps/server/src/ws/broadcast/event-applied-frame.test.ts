// @vitest-environment node
//
// Unit tests for `buildEventAppliedFrame` — the shared `event-applied`
// frame builder that attaches the optional borrowed-entity closure
// sidecar (generalized from nodes-only to the full FK closure).
//
// Refinements: tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md
//              (node task, acceptance criterion 2) and
//              tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render_edge_annotation.md
//              (acceptance criterion 2)

import { describe, expect, it } from 'vitest';

import type { Event } from '@a-conversa/shared-types';

import type {
  BorrowedAnnotation,
  BorrowedEdge,
  BorrowedEntities,
  BorrowedNode,
} from '../../projection/replay.js';
import { buildEventAppliedFrame } from './event-applied-frame.js';

const SESSION_ID = '00000000-0000-4000-8000-000000000001';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const BORROWED_NODE_ID = '00000000-0000-4000-8000-00000000000b';
const NATIVE_NODE_ID = '00000000-0000-4000-8000-00000000000c';
const BORROWED_NODE_ID_2 = '00000000-0000-4000-8000-00000000000d';
const BORROWED_EDGE_ID = '00000000-0000-4000-8000-0000000000ee';
const BORROWED_ANNO_ID = '00000000-0000-4000-8000-0000000000af';

function entityIncluded(entityKind: 'node' | 'edge' | 'annotation', entityId: string): Event {
  return {
    id: '00000000-0000-4000-8000-0000000000e1',
    sessionId: SESSION_ID,
    sequence: 3,
    kind: 'entity-included',
    actor: ACTOR,
    payload: {
      entity_kind: entityKind,
      entity_id: entityId,
      included_by: ACTOR,
      included_at: '2026-05-11T00:00:00.000Z',
    },
    createdAt: '2026-05-11T00:00:00.000Z',
  };
}

function nodeCreated(nodeId: string): Event {
  return {
    id: '00000000-0000-4000-8000-0000000000e2',
    sessionId: SESSION_ID,
    sequence: 1,
    kind: 'node-created',
    actor: ACTOR,
    payload: {
      node_id: nodeId,
      wording: 'native wording',
      created_by: ACTOR,
      created_at: '2026-05-11T00:00:00.000Z',
    },
    createdAt: '2026-05-11T00:00:00.000Z',
  };
}

function borrowedClosureWith(node: BorrowedNode): BorrowedEntities {
  return {
    nodes: new Map([[node.id, node]]),
    edges: new Map(),
    annotations: new Map(),
  };
}

const BORROWED_NODE: BorrowedNode = {
  id: BORROWED_NODE_ID,
  wording: 'a borrowed statement',
  createdBy: ACTOR,
  createdAt: '2026-05-10T00:00:00.000Z',
};

const BORROWED_NODE_2: BorrowedNode = {
  id: BORROWED_NODE_ID_2,
  wording: 'the other endpoint',
  createdBy: ACTOR,
  createdAt: '2026-05-10T00:00:00.000Z',
};

const BORROWED_EDGE: BorrowedEdge = {
  id: BORROWED_EDGE_ID,
  role: 'supports',
  sourceNodeId: BORROWED_NODE_ID,
  sourceAnnotationId: null,
  targetNodeId: BORROWED_NODE_ID_2,
  targetAnnotationId: null,
  createdBy: ACTOR,
  createdAt: '2026-05-10T00:00:00.000Z',
};

const BORROWED_ANNOTATION: BorrowedAnnotation = {
  id: BORROWED_ANNO_ID,
  kind: 'note',
  content: 'a borrowed note',
  targetNodeId: BORROWED_NODE_ID,
  targetEdgeId: null,
  createdBy: ACTOR,
  createdAt: '2026-05-10T00:00:00.000Z',
};

describe('buildEventAppliedFrame', () => {
  it('attaches a node-only closure for a borrowed entity-included node', () => {
    const frame = buildEventAppliedFrame(
      entityIncluded('node', BORROWED_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.type).toBe('event-applied');
    expect(frame.payload.event.kind).toBe('entity-included');
    expect(frame.payload.borrowedEntities?.nodes).toEqual([
      { id: BORROWED_NODE_ID, wording: 'a borrowed statement', kind: null },
    ]);
    expect(frame.payload.borrowedEntities?.edges).toBeUndefined();
    expect(frame.payload.borrowedEntities?.annotations).toBeUndefined();
  });

  it('attaches the edge AND its borrowed endpoint nodes for a borrowed entity-included edge', () => {
    const closure: BorrowedEntities = {
      nodes: new Map([
        [BORROWED_NODE_ID, BORROWED_NODE],
        [BORROWED_NODE_ID_2, BORROWED_NODE_2],
      ]),
      edges: new Map([[BORROWED_EDGE_ID, BORROWED_EDGE]]),
      annotations: new Map(),
    };
    const frame = buildEventAppliedFrame(entityIncluded('edge', BORROWED_EDGE_ID), closure);
    expect(frame.payload.borrowedEntities?.edges).toEqual([
      {
        id: BORROWED_EDGE_ID,
        role: 'supports',
        sourceNodeId: BORROWED_NODE_ID,
        sourceAnnotationId: null,
        targetNodeId: BORROWED_NODE_ID_2,
        targetAnnotationId: null,
      },
    ]);
    const nodeIds = frame.payload.borrowedEntities?.nodes?.map((n) => n.id).sort();
    expect(nodeIds).toEqual([BORROWED_NODE_ID, BORROWED_NODE_ID_2].sort());
  });

  it('attaches the annotation AND its borrowed target for a borrowed entity-included annotation', () => {
    const closure: BorrowedEntities = {
      nodes: new Map([[BORROWED_NODE_ID, BORROWED_NODE]]),
      edges: new Map(),
      annotations: new Map([[BORROWED_ANNO_ID, BORROWED_ANNOTATION]]),
    };
    const frame = buildEventAppliedFrame(entityIncluded('annotation', BORROWED_ANNO_ID), closure);
    expect(frame.payload.borrowedEntities?.annotations).toEqual([
      {
        id: BORROWED_ANNO_ID,
        kind: 'note',
        content: 'a borrowed note',
        targetNodeId: BORROWED_NODE_ID,
        targetEdgeId: null,
      },
    ]);
    expect(frame.payload.borrowedEntities?.nodes?.map((n) => n.id)).toEqual([BORROWED_NODE_ID]);
  });

  it('attaches NO sidecar for a native entity-included node (id absent from the closure)', () => {
    // A native inclusion's id has a local `node-created` and so is
    // excluded from the borrowed closure by `collectBorrowedEntityIds`.
    const frame = buildEventAppliedFrame(
      entityIncluded('node', NATIVE_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.borrowedEntities).toBeUndefined();
  });

  it('attaches NO sidecar for a borrowed edge absent from the closure (native edge)', () => {
    const frame = buildEventAppliedFrame(
      entityIncluded('edge', BORROWED_EDGE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.borrowedEntities).toBeUndefined();
  });

  it('attaches no sidecar when the closure is omitted entirely (back-compat)', () => {
    const frame = buildEventAppliedFrame(entityIncluded('node', BORROWED_NODE_ID));
    expect(frame.payload.borrowedEntities).toBeUndefined();
  });

  it('leaves non-entity-included frames untouched', () => {
    const frame = buildEventAppliedFrame(
      nodeCreated(NATIVE_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.event.kind).toBe('node-created');
    expect(frame.payload.borrowedEntities).toBeUndefined();
  });

  it('mints a fresh server envelope id per frame', () => {
    const a = buildEventAppliedFrame(nodeCreated(NATIVE_NODE_ID));
    const b = buildEventAppliedFrame(nodeCreated(NATIVE_NODE_ID));
    expect(a.id).not.toBe(b.id);
  });
});
