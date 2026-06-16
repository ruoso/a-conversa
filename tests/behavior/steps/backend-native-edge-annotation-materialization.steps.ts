// Step definitions for
// tests/behavior/backend/native-edge-annotation-materialization.feature.
//
// Refinement:
// tasks/refinements/backend/xsession_native_edge_annotation_materialization.md
// ADRs:        docs/adr/0022-no-throwaway-verifications.md,
//              docs/adr/0027-entity-and-facet-layers-strict-separation.md,
//              docs/adr/0046-interpretive-split-edge-inheritance-commit-time-carry.md
// TaskJuggler: backend.cross_session_permissions.xsession_native_edge_annotation_materialization
//
// **What this file owns.** The cucumber-layer pin for the source-side
// materialization of NATIVELY-created edges and annotations — the
// analogue, for edges/annotations, of the node materialization shipped
// by `sp_e2e`. It crosses the protocol/replay boundary:
//
//   - A `capture-node` propose carrying a connecting edge flows through
//     the real WS propose handler, whose append loop calls
//     `materializeEntityRow`, landing `edges` + `session_edges` rows.
//   - An `annotate` commit flows through the real WS commit handler
//     (now wired to `materializeEntityRow`), landing `annotations` +
//     `session_annotations` rows. The engine emits the paired
//     `entity-included{annotation}` so the join row exists.
//   - A second session then cites both via the real
//     `POST /sessions/:id/include` endpoint (`canReferenceEdge` /
//     `canReferenceAnnotation` now see the source-side join rows).
//   - Replaying the same materialization events is idempotent against
//     the migrated schema (`ON CONFLICT DO NOTHING`).
//
// **Reuse.** The auth-gated WS app + cookie + first WS client +
// subscribe verb are owned by backend-ws-auth / backend-ws-connection /
// backend-ws-subscribe steps. The `propose-ready session` seed is owned
// by backend-ws-propose.steps.ts. The sessions app build + user/cookie
// helpers are owned by backend-create-session / backend-session-token.

import { Given, Then, When } from '@cucumber/cucumber';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { SESSION_COOKIE_NAME, signSessionToken } from '../../../apps/server/src/auth/index.js';
import { __buildTestSessionsApp } from '../../../apps/server/src/sessions/routes.js';
import { materializeEntityRow } from '../../../apps/server/src/events/materialize.js';
import type { SessionEventAppendClient } from '../../../apps/server/src/events/append.js';
import type { Event } from '@a-conversa/shared-types';
import type { AConversaWorld, QueryResult } from '../support/world.js';

// Same secret the WS-auth + sessions build steps sign/verify with.
const TEST_SESSION_SECRET = 'test-session-secret';

interface WsClient {
  on(event: 'message', cb: (data: unknown) => void): void;
  send(data: string): void;
}

type SessionsApp = Awaited<ReturnType<typeof __buildTestSessionsApp>>;

interface NativeMatScratch {
  wsLifecycleClient?: WsClient;
  sessionsApp?: SessionsApp;
  // Frame queue local to this feature, attached lazily before the first
  // wire send so acks/broadcasts are captured.
  nmFrames?: string[];
  nmDestinationId?: string;
  nmIncludeResponse?: { statusCode: number; body: string };
}

function scratch(world: AConversaWorld): NativeMatScratch {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return world.scratch as NativeMatScratch;
}

function toUtf8(data: unknown): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data as Buffer[]).toString('utf8');
  return String(data);
}

function getClient(world: AConversaWorld): WsClient {
  const ws = scratch(world).wsLifecycleClient;
  assert.ok(
    ws,
    'no ws client — the `an authenticated WebSocket client connects to "/api/ws"` When step must precede',
  );
  return ws;
}

function ensureFramesQueue(world: AConversaWorld): string[] {
  const s = scratch(world);
  if (s.nmFrames === undefined) {
    s.nmFrames = [];
    getClient(world).on('message', (data: unknown) => {
      s.nmFrames?.push(toUtf8(data));
    });
  }
  return s.nmFrames;
}

async function waitForFrame(
  queue: string[],
  predicate: (parsed: Record<string, unknown>) => boolean,
  timeoutMs = 2000,
): Promise<Record<string, unknown> | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let i = 0; i < queue.length; i++) {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(queue[i]!) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (predicate(parsed)) {
        queue.splice(i, 1);
        return parsed;
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

async function lookupUserId(world: AConversaWorld, screenName: string): Promise<string> {
  const res = (await world.db.query('SELECT id FROM users WHERE screen_name = $1 LIMIT 1', [
    screenName,
  ])) as QueryResult<{ id: string }>;
  const userId = res.rows[0]?.id;
  assert.ok(userId, `no users row for screen_name ${screenName}`);
  return userId;
}

async function countRows(world: AConversaWorld, sql: string, params: unknown[]): Promise<number> {
  const res = (await world.db.query(sql, params)) as QueryResult<{ count: number }>;
  return res.rows[0]?.count ?? 0;
}

// ============================================================
// Native edge creation — capture-node propose carrying a connecting
// edge, driven through the real WS propose handler.
// ============================================================

// A propose-ready session whose existing target node is ALSO
// materialized into `nodes` + `session_nodes` (as it would be after its
// own native creation). The connecting edge minted by the capture-node
// propose targets this node, so its `edges.target_node_id → nodes(id)`
// FK needs the parent row present at materialize time. (The vanilla
// `propose-ready session` seed only appends the `node-created` event,
// which is enough for engine visibility but not for the edge FK.)
Given(
  'a propose-ready session with a materialized node for {string} exists with id {string} and node id {string}',
  async function (this: AConversaWorld, hostScreenName: string, sessionId: string, nodeId: string) {
    const hostId = await lookupUserId(this, hostScreenName);
    await this.db.query(
      `INSERT INTO sessions (id, host_user_id, privacy, topic) VALUES ($1, $2, 'public', $3)`,
      [sessionId, hostId, `Native edge propose test (${hostScreenName})`],
    );
    await this.db.query(
      `INSERT INTO session_participants (session_id, user_id, role) VALUES ($1, $2, 'moderator')`,
      [sessionId, hostId],
    );
    const t = (n: number) => `2026-05-11T10:00:0${n}.000Z`;
    const insertEvent = async (sequence: number, kind: string, payload: unknown): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (id, session_id, sequence, kind, actor, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [randomUUID(), sessionId, sequence, kind, hostId, JSON.stringify(payload), t(sequence)],
      );
    };
    await insertEvent(1, 'session-created', {
      host_user_id: hostId,
      privacy: 'public',
      solo: false,
      topic: `Native edge propose test (${hostScreenName})`,
      created_at: t(1),
    });
    await insertEvent(2, 'participant-joined', {
      user_id: hostId,
      role: 'moderator',
      screen_name: hostScreenName,
      joined_at: t(2),
    });
    await insertEvent(3, 'node-created', {
      node_id: nodeId,
      wording: 'An existing target claim the captured node connects to.',
      created_by: hostId,
      created_at: t(3),
    });
    // Materialize the target node so the connecting edge's FK holds.
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [nodeId, 'An existing target claim the captured node connects to.', hostId, t(3)],
    );
    await this.db.query(
      `INSERT INTO session_nodes (session_id, node_id, included_by, included_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [sessionId, nodeId, hostId, t(3)],
    );
  },
);

When(
  'the client captures node {string} connected by edge {string} to node {string} in session {string} at expectedSequence {int}',
  async function (
    this: AConversaWorld,
    freshNodeId: string,
    edgeId: string,
    targetNodeId: string,
    sessionId: string,
    expectedSequence: number,
  ) {
    const ws = getClient(this);
    const queue = ensureFramesQueue(this);
    const messageId = randomUUID();
    ws.send(
      JSON.stringify({
        type: 'propose',
        id: messageId,
        payload: {
          sessionId,
          expectedSequence,
          proposal: {
            kind: 'capture-node',
            node_id: freshNodeId,
            wording: 'A captured claim connected to the existing target.',
            edge: {
              edge_id: edgeId,
              role: 'supports',
              source_node_id: freshNodeId,
              target_node_id: targetNodeId,
            },
          },
        },
      }),
    );
    const ack = await waitForFrame(
      queue,
      (p) => p.type === 'proposed' && p.inResponseTo === messageId,
    );
    assert.ok(ack, 'did not receive a `proposed` ack for the capture-node propose within timeout');
  },
);

// ============================================================
// Native annotation creation — seed a unanimously-agreed `annotate`
// proposal, then commit it through the real WS commit handler.
// ============================================================

Given(
  'a commit-ready annotate session for {string} exists with id {string} and node id {string} and pending proposal id {string} with all participants agreeing',
  async function (
    this: AConversaWorld,
    hostScreenName: string,
    sessionId: string,
    nodeId: string,
    proposalId: string,
  ) {
    const hostId = await lookupUserId(this, hostScreenName);
    const debaterAId = randomUUID();
    const debaterBId = randomUUID();
    await this.db.query(`INSERT INTO users (id, oauth_subject, screen_name) VALUES ($1, $2, $3)`, [
      debaterAId,
      `authelia:nm-a-${sessionId.slice(-12)}`,
      `nm-a-${sessionId.slice(-12)}`,
    ]);
    await this.db.query(`INSERT INTO users (id, oauth_subject, screen_name) VALUES ($1, $2, $3)`, [
      debaterBId,
      `authelia:nm-b-${sessionId.slice(-12)}`,
      `nm-b-${sessionId.slice(-12)}`,
    ]);

    await this.db.query(
      `INSERT INTO sessions (id, host_user_id, privacy, topic) VALUES ($1, $2, 'public', $3)`,
      [sessionId, hostId, `Native annotate commit test (${hostScreenName})`],
    );
    await this.db.query(
      `INSERT INTO session_participants (session_id, user_id, role) VALUES ($1, $2, 'moderator')`,
      [sessionId, hostId],
    );
    await this.db.query(
      `INSERT INTO session_participants (session_id, user_id, role) VALUES ($1, $2, 'debater-A')`,
      [sessionId, debaterAId],
    );
    await this.db.query(
      `INSERT INTO session_participants (session_id, user_id, role) VALUES ($1, $2, 'debater-B')`,
      [sessionId, debaterBId],
    );

    const t = (n: number) => `2026-05-11T10:00:${String(n).padStart(2, '0')}.000Z`;
    const insertEvent = async (
      sequence: number,
      kind: string,
      actor: string,
      payload: unknown,
    ): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (id, session_id, sequence, kind, actor, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [randomUUID(), sessionId, sequence, kind, actor, JSON.stringify(payload), t(sequence)],
      );
    };

    await insertEvent(1, 'session-created', hostId, {
      host_user_id: hostId,
      privacy: 'public',
      solo: false,
      topic: `Native annotate commit test (${hostScreenName})`,
      created_at: t(1),
    });
    await insertEvent(2, 'participant-joined', hostId, {
      user_id: hostId,
      role: 'moderator',
      screen_name: hostScreenName,
      joined_at: t(2),
    });
    await insertEvent(3, 'participant-joined', debaterAId, {
      user_id: debaterAId,
      role: 'debater-A',
      screen_name: `nm-a-${sessionId.slice(-12)}`,
      joined_at: t(3),
    });
    await insertEvent(4, 'participant-joined', debaterBId, {
      user_id: debaterBId,
      role: 'debater-B',
      screen_name: `nm-b-${sessionId.slice(-12)}`,
      joined_at: t(4),
    });
    await insertEvent(5, 'node-created', hostId, {
      node_id: nodeId,
      wording: 'A claim to annotate during the native materialization scenario.',
      created_by: hostId,
      created_at: t(5),
    });
    // Materialize the target node so the committed annotation's
    // `annotations.target_node_id → nodes(id)` FK holds at materialize time.
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [nodeId, 'A claim to annotate during the native materialization scenario.', hostId, t(5)],
    );
    await this.db.query(
      `INSERT INTO session_nodes (session_id, node_id, included_by, included_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [sessionId, nodeId, hostId, t(5)],
    );
    // The annotate proposal (proposal-keyed) — committed proposal-keyed
    // below, emitting `annotation-created` + `entity-included{annotation}`.
    await this.db.query(
      `INSERT INTO session_events (id, session_id, sequence, kind, actor, payload, created_at)
       VALUES ($1, $2, 6, 'proposal', $3, $4::jsonb, $5)`,
      [
        proposalId,
        sessionId,
        hostId,
        JSON.stringify({
          proposal: {
            kind: 'annotate',
            target_kind: 'node',
            target_id: nodeId,
            annotation_kind: 'note',
            content: 'Context attached during the native materialization scenario.',
          },
        }),
        t(6),
      ],
    );
    // Unanimous proposal-keyed agree votes.
    await insertEvent(7, 'vote', hostId, {
      target: 'proposal',
      proposal_id: proposalId,
      participant: hostId,
      choice: 'agree',
      voted_at: t(7),
    });
    await insertEvent(8, 'vote', debaterAId, {
      target: 'proposal',
      proposal_id: proposalId,
      participant: debaterAId,
      choice: 'agree',
      voted_at: t(8),
    });
    await insertEvent(9, 'vote', debaterBId, {
      target: 'proposal',
      proposal_id: proposalId,
      participant: debaterBId,
      choice: 'agree',
      voted_at: t(9),
    });
  },
);

When(
  'the client commits proposal {string} in session {string} at expectedSequence {int}',
  async function (
    this: AConversaWorld,
    proposalId: string,
    sessionId: string,
    expectedSequence: number,
  ) {
    const ws = getClient(this);
    const queue = ensureFramesQueue(this);
    const messageId = randomUUID();
    ws.send(
      JSON.stringify({
        type: 'commit',
        id: messageId,
        payload: {
          sessionId,
          expectedSequence,
          target: 'proposal',
          proposalId,
        },
      }),
    );
    const ack = await waitForFrame(
      queue,
      (p) => p.type === 'committed' && p.inResponseTo === messageId,
    );
    assert.ok(ack, 'did not receive a `committed` ack for the annotate commit within timeout');
  },
);

// ============================================================
// DB-state assertions — the materialized index rows.
// ============================================================

Then(
  'the edges table has {int} row(s) for edge {string}',
  async function (this: AConversaWorld, expected: number, edgeId: string) {
    const count = await countRows(this, `SELECT COUNT(*)::int AS count FROM edges WHERE id = $1`, [
      edgeId,
    ]);
    assert.equal(count, expected);
  },
);

Then(
  'the session_edges table has {int} row(s) for session {string} and edge {string}',
  async function (this: AConversaWorld, expected: number, sessionId: string, edgeId: string) {
    const count = await countRows(
      this,
      `SELECT COUNT(*)::int AS count FROM session_edges WHERE session_id = $1 AND edge_id = $2`,
      [sessionId, edgeId],
    );
    assert.equal(count, expected);
  },
);

Then(
  'the annotations table has {int} row(s) targeting node {string}',
  async function (this: AConversaWorld, expected: number, nodeId: string) {
    const count = await countRows(
      this,
      `SELECT COUNT(*)::int AS count FROM annotations WHERE target_node_id = $1`,
      [nodeId],
    );
    assert.equal(count, expected);
  },
);

Then(
  'the session_annotations table has {int} row(s) for session {string}',
  async function (this: AConversaWorld, expected: number, sessionId: string) {
    const count = await countRows(
      this,
      `SELECT COUNT(*)::int AS count FROM session_annotations WHERE session_id = $1`,
      [sessionId],
    );
    assert.equal(count, expected);
  },
);

// Resolve the annotation id materialized for a node so the cross-session
// cite step can reference it.
Then(
  'I remember the annotation on node {string}',
  async function (this: AConversaWorld, nodeId: string) {
    const res = (await this.db.query(
      `SELECT id FROM annotations WHERE target_node_id = $1 LIMIT 1`,
      [nodeId],
    )) as QueryResult<{ id: string }>;
    const id = res.rows[0]?.id;
    assert.ok(id, `no annotation row found targeting node ${nodeId}`);
    this.scratch['nmAnnotationId'] = id;
  },
);

// ============================================================
// Cross-session citation — the real /include endpoint.
// ============================================================

When(
  '{string} creates a public destination session named {string}',
  async function (this: AConversaWorld, actorScreenName: string, topic: string) {
    const s = scratch(this);
    const app = s.sessionsApp;
    assert.ok(app, 'sessions app not initialized — Background step missing');
    const actorUserId = await lookupUserId(this, actorScreenName);
    const token = await signSessionToken({ sub: actorUserId }, TEST_SESSION_SECRET);
    const response = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      payload: { topic, privacy: 'public' },
    });
    assert.equal(response.statusCode, 201, `create destination failed: ${response.body}`);
    const body = JSON.parse(response.body) as { id?: string };
    assert.ok(body.id, 'create destination response carried no id');
    s.nmDestinationId = body.id;
  },
);

When(
  '{string} includes the edge {string} into the destination session',
  async function (this: AConversaWorld, actorScreenName: string, edgeId: string) {
    await includeEntity(this, actorScreenName, 'edge', edgeId);
  },
);

When(
  '{string} includes the remembered annotation into the destination session',
  async function (this: AConversaWorld, actorScreenName: string) {
    const annotationId = this.scratch['nmAnnotationId'];
    assert.ok(typeof annotationId === 'string', 'no remembered annotation id');
    await includeEntity(this, actorScreenName, 'annotation', annotationId);
  },
);

async function includeEntity(
  world: AConversaWorld,
  actorScreenName: string,
  entityKind: 'edge' | 'annotation',
  entityId: string,
): Promise<void> {
  const s = scratch(world);
  const app = s.sessionsApp;
  assert.ok(app, 'sessions app not initialized — Background step missing');
  const destinationId = s.nmDestinationId;
  assert.ok(destinationId, 'no destination session captured');
  const actorUserId = await lookupUserId(world, actorScreenName);
  const token = await signSessionToken({ sub: actorUserId }, TEST_SESSION_SECRET);
  const response = await app.inject({
    method: 'POST',
    url: `/api/sessions/${destinationId}/include`,
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    payload: { entityKind, entityId },
  });
  s.nmIncludeResponse = { statusCode: response.statusCode, body: response.body };
}

Then('the include response status is {int}', function (this: AConversaWorld, expected: number) {
  const res = scratch(this).nmIncludeResponse;
  assert.ok(res, 'no include response captured');
  assert.equal(res.statusCode, expected, `include body: ${res.body}`);
});

Then(
  'the edge {string} is a member of the destination session',
  async function (this: AConversaWorld, edgeId: string) {
    const destinationId = scratch(this).nmDestinationId;
    assert.ok(destinationId, 'no destination session captured');
    const count = await countRows(
      this,
      `SELECT COUNT(*)::int AS count FROM session_edges WHERE session_id = $1 AND edge_id = $2`,
      [destinationId, edgeId],
    );
    assert.equal(count, 1);
  },
);

Then(
  'the remembered annotation is a member of the destination session',
  async function (this: AConversaWorld) {
    const destinationId = scratch(this).nmDestinationId;
    assert.ok(destinationId, 'no destination session captured');
    const annotationId = this.scratch['nmAnnotationId'];
    assert.ok(typeof annotationId === 'string', 'no remembered annotation id');
    const count = await countRows(
      this,
      `SELECT COUNT(*)::int AS count FROM session_annotations WHERE session_id = $1 AND annotation_id = $2`,
      [destinationId, annotationId],
    );
    assert.equal(count, 1);
  },
);

// ============================================================
// Replay idempotency — materialize the same events twice against the
// migrated schema and assert no duplicate / no error.
// ============================================================

Given(
  'global nodes {string} and {string} and session {string} hosted by {string} exist',
  async function (
    this: AConversaWorld,
    nodeAId: string,
    nodeBId: string,
    sessionId: string,
    creatorScreenName: string,
  ) {
    const creatorId = await lookupUserId(this, creatorScreenName);
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [nodeAId, 'Idempotency source node', creatorId],
    );
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [nodeBId, 'Idempotency target node', creatorId],
    );
    // `session_edges.session_id → sessions(id)`, so the join insert
    // needs a real session row.
    await this.db.query(
      `INSERT INTO sessions (id, host_user_id, privacy, topic) VALUES ($1, $2, 'public', $3)
       ON CONFLICT (id) DO NOTHING`,
      [sessionId, creatorId, 'Idempotency session'],
    );
  },
);

When(
  'edge {string} from {string} to {string} created by {string} is materialized twice in session {string}',
  async function (
    this: AConversaWorld,
    edgeId: string,
    sourceNodeId: string,
    targetNodeId: string,
    creatorScreenName: string,
    sessionId: string,
  ) {
    const creatorId = await lookupUserId(this, creatorScreenName);
    // A minimal transaction-bound client over pglite for the materializer.
    // Bridge the pglite handle to `materializeEntityRow`'s narrower
    // `SessionEventAppendClient` (whose `query` is generic over the row
    // shape); the underlying pglite query satisfies it at runtime.
    const client = {
      query: (text: string, params?: ReadonlyArray<unknown>) =>
        this.db.query(text, params as unknown[] | undefined),
    } as unknown as SessionEventAppendClient;
    const createdAt = '2026-05-11T12:00:00.000Z';
    const edgeCreated = {
      id: randomUUID(),
      sessionId,
      sequence: 1,
      kind: 'edge-created',
      actor: creatorId,
      payload: {
        edge_id: edgeId,
        role: 'supports',
        source_node_id: sourceNodeId,
        target_node_id: targetNodeId,
        created_by: creatorId,
        created_at: createdAt,
      },
      createdAt,
    } as unknown as Event;
    const edgeIncluded = {
      id: randomUUID(),
      sessionId,
      sequence: 2,
      kind: 'entity-included',
      actor: creatorId,
      payload: {
        entity_kind: 'edge',
        entity_id: edgeId,
        included_by: creatorId,
        included_at: createdAt,
      },
      createdAt,
    } as unknown as Event;

    // Replay each event twice — the `ON CONFLICT DO NOTHING` clauses make
    // the second pass a no-op rather than a duplicate-key error.
    for (let pass = 0; pass < 2; pass++) {
      await materializeEntityRow(client, edgeCreated);
      await materializeEntityRow(client, edgeIncluded);
    }
  },
);
