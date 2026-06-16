// @vitest-environment node
//
// Unit tests for `buildEventAppliedFrame` — the shared `event-applied`
// frame builder that attaches the optional borrowed-node content sidecar.
//
// Refinement: tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md
//             (acceptance criterion 2)

import { describe, expect, it } from 'vitest';

import type { Event } from '@a-conversa/shared-types';

import type { BorrowedEntities, BorrowedNode } from '../../projection/replay.js';
import { buildEventAppliedFrame } from './event-applied-frame.js';

const SESSION_ID = '00000000-0000-4000-8000-000000000001';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const BORROWED_NODE_ID = '00000000-0000-4000-8000-00000000000b';
const NATIVE_NODE_ID = '00000000-0000-4000-8000-00000000000c';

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

describe('buildEventAppliedFrame', () => {
  it('attaches the borrowedNode sidecar for a borrowed entity-included node', () => {
    const frame = buildEventAppliedFrame(
      entityIncluded('node', BORROWED_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.type).toBe('event-applied');
    expect(frame.payload.event.kind).toBe('entity-included');
    expect(frame.payload.borrowedNode).toEqual({ wording: 'a borrowed statement', kind: null });
  });

  it('attaches NO sidecar for a native entity-included node (id absent from the closure)', () => {
    // A native inclusion's id has a local `node-created` and so is
    // excluded from the borrowed closure by `collectBorrowedEntityIds`.
    const frame = buildEventAppliedFrame(
      entityIncluded('node', NATIVE_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.borrowedNode).toBeUndefined();
  });

  it('attaches no sidecar when the closure is omitted entirely (back-compat)', () => {
    const frame = buildEventAppliedFrame(entityIncluded('node', BORROWED_NODE_ID));
    expect(frame.payload.borrowedNode).toBeUndefined();
  });

  it('leaves non-node entity-included events untouched (nodes-only scope)', () => {
    const frame = buildEventAppliedFrame(
      entityIncluded('edge', BORROWED_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.borrowedNode).toBeUndefined();
  });

  it('leaves non-entity-included frames untouched', () => {
    const frame = buildEventAppliedFrame(
      nodeCreated(NATIVE_NODE_ID),
      borrowedClosureWith(BORROWED_NODE),
    );
    expect(frame.payload.event.kind).toBe('node-created');
    expect(frame.payload.borrowedNode).toBeUndefined();
  });

  it('mints a fresh server envelope id per frame', () => {
    const a = buildEventAppliedFrame(nodeCreated(NATIVE_NODE_ID));
    const b = buildEventAppliedFrame(nodeCreated(NATIVE_NODE_ID));
    expect(a.id).not.toBe(b.id);
  });
});
