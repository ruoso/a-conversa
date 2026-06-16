// Unit coverage for `materializeEntityRow` — the event → relational
// materialization seam. Asserts, against a mock client, the SQL target
// table, bound parameters, and `ON CONFLICT` clause for each
// materialized event kind, the polymorphic-endpoint mapping, and the
// no-op behaviour for unrelated kinds.
//
// Refinement:
// tasks/refinements/backend/xsession_native_edge_annotation_materialization.md

import { describe, expect, it, vi } from 'vitest';
import type { Event } from '@a-conversa/shared-types';
import type { SessionEventAppendClient } from './append.js';
import { materializeEntityRow } from './materialize.js';

const SESSION_ID = '00000000-0000-0000-0000-0000000000aa';
const ACTOR_ID = '00000000-0000-0000-0000-0000000000bb';
const NODE_ID = '11111111-1111-1111-1111-111111111111';
const NODE_ID_2 = '11111111-1111-1111-1111-111111111112';
const EDGE_ID = '22222222-2222-2222-2222-222222222222';
const ANNOTATION_ID = '33333333-3333-3333-3333-333333333333';
const T0 = '2026-06-15T00:00:00.000Z';

function makeEvent<K extends Event['kind']>(
  kind: K,
  payload: Extract<Event, { kind: K }>['payload'],
): Extract<Event, { kind: K }> {
  return {
    id: '99999999-9999-9999-9999-999999999999',
    sessionId: SESSION_ID,
    sequence: 1,
    kind,
    actor: ACTOR_ID,
    payload,
    createdAt: T0,
  } as Extract<Event, { kind: K }>;
}

function makeMockClient(): SessionEventAppendClient & {
  query: ReturnType<typeof vi.fn>;
} {
  return {
    query: vi.fn().mockResolvedValue({ rows: [] }),
  };
}

describe('materializeEntityRow', () => {
  it('inserts a node row on node-created', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('node-created', {
        node_id: NODE_ID,
        wording: 'A statement.',
        created_by: ACTOR_ID,
        created_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO nodes');
    expect(sql).toContain('ON CONFLICT (id) DO NOTHING');
    expect(params).toEqual([NODE_ID, 'A statement.', ACTOR_ID, T0]);
  });

  it('inserts an edge row with node endpoints on edge-created', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('edge-created', {
        edge_id: EDGE_ID,
        role: 'supports',
        source_node_id: NODE_ID,
        target_node_id: NODE_ID_2,
        created_by: ACTOR_ID,
        created_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO edges');
    expect(sql).toContain('ON CONFLICT (id) DO NOTHING');
    // (id, role, source_node_id, source_annotation_id,
    //  target_node_id, target_annotation_id, created_by, created_at)
    expect(params).toEqual([EDGE_ID, 'supports', NODE_ID, null, NODE_ID_2, null, ACTOR_ID, T0]);
  });

  it('maps an annotation-endpoint edge to the annotation columns (XOR)', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('edge-created', {
        edge_id: EDGE_ID,
        role: 'supports',
        source_annotation_id: ANNOTATION_ID,
        target_node_id: NODE_ID,
        created_by: ACTOR_ID,
        created_at: T0,
      }),
    );

    const [, params] = client.query.mock.calls[0] as [string, unknown[]];
    // source via annotation column, node columns null on the source side.
    expect(params).toEqual([EDGE_ID, 'supports', null, ANNOTATION_ID, NODE_ID, null, ACTOR_ID, T0]);
  });

  it('inserts a node-target annotation row on annotation-created', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('annotation-created', {
        annotation_id: ANNOTATION_ID,
        kind: 'note',
        content: 'A remark.',
        target_node_id: NODE_ID,
        target_edge_id: null,
        created_by: ACTOR_ID,
        created_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO annotations');
    expect(sql).toContain('ON CONFLICT (id) DO NOTHING');
    // (id, kind, content, target_node_id, target_edge_id, created_by, created_at)
    expect(params).toEqual([ANNOTATION_ID, 'note', 'A remark.', NODE_ID, null, ACTOR_ID, T0]);
  });

  it('maps an edge-target annotation to the target_edge_id column (XOR)', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('annotation-created', {
        annotation_id: ANNOTATION_ID,
        kind: 'note',
        content: 'On an edge.',
        target_node_id: null,
        target_edge_id: EDGE_ID,
        created_by: ACTOR_ID,
        created_at: T0,
      }),
    );

    const [, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([ANNOTATION_ID, 'note', 'On an edge.', null, EDGE_ID, ACTOR_ID, T0]);
  });

  it('inserts a session_nodes join row on entity-included{node}', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('entity-included', {
        entity_kind: 'node',
        entity_id: NODE_ID,
        included_by: ACTOR_ID,
        included_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO session_nodes');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).not.toContain('ON CONFLICT (id)');
    expect(params).toEqual([SESSION_ID, NODE_ID, ACTOR_ID, T0]);
  });

  it('inserts a session_edges join row on entity-included{edge}', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('entity-included', {
        entity_kind: 'edge',
        entity_id: EDGE_ID,
        included_by: ACTOR_ID,
        included_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO session_edges');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).not.toContain('ON CONFLICT (id)');
    expect(params).toEqual([SESSION_ID, EDGE_ID, ACTOR_ID, T0]);
  });

  it('inserts a session_annotations join row on entity-included{annotation}', async () => {
    const client = makeMockClient();
    await materializeEntityRow(
      client,
      makeEvent('entity-included', {
        entity_kind: 'annotation',
        entity_id: ANNOTATION_ID,
        included_by: ACTOR_ID,
        included_at: T0,
      }),
    );

    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO session_annotations');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).not.toContain('ON CONFLICT (id)');
    expect(params).toEqual([SESSION_ID, ANNOTATION_ID, ACTOR_ID, T0]);
  });

  it('is a no-op for an unrelated event kind', async () => {
    const client = makeMockClient();
    await materializeEntityRow(client, makeEvent('session-restarted', {}));

    expect(client.query).not.toHaveBeenCalled();
  });
});
