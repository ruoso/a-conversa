// Step definitions for tests/behavior/backend/get-session-state.feature.
//
// Refinement: tasks/refinements/backend/get_at_position.md
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md,
//              docs/adr/0023-web-framework-fastify.md
// TaskJuggler: backend.replay_endpoints.get_at_position
//
// **What this layer exercises.** `GET /sessions/:id/state?position=N`
// end-to-end against the real migrated schema in pglite — `sessions`,
// `session_participants`, and `session_events` are real tables; the read
// runs through the production handler (including the real replay
// primitive `projectAtPosition`) against the pglite-backed DbPool
// adapter. Covers the projected-state read at a position (matching the
// WS-snapshot shape), the empty baseline at position 0, the visibility
// gate (private session NOT visible to a non-participant → 404), and the
// out-of-range-position → 400 path.
//
// What's reused (defined elsewhere — Cucumber globs all step files):
//   - "the replay server is built with the pglite-backed pool" and its
//     scenario-end `After` hook closing the replay app
//     → tests/behavior/steps/backend-get-session-events.steps.ts.
//   - "a user with oauth_subject {string} exists with screen_name {string}"
//     and "I have a valid session cookie for that user"
//     → tests/behavior/steps/backend-session-token.steps.ts.
//   - "a public session with topic {string} exists for that user at {string}"
//     and "a private session with topic {string} exists for user {string}"
//     → tests/behavior/steps/backend-list-sessions.steps.ts.
//   - "the response status is {int}"
//     → tests/behavior/steps/http-server.steps.ts.
//   - "the response body's error.code is {string}"
//     → tests/behavior/steps/backend-oauth-callback.steps.ts.

import { Given, Then, When } from '@cucumber/cucumber';
import { strict as assert } from 'node:assert';

import { SESSION_COOKIE_NAME, signSessionToken } from '../../../apps/server/src/auth/index.js';
import { __buildTestReplayApp } from '../../../apps/server/src/replay/routes.js';
import type { AConversaWorld, QueryResult } from '../support/world.js';

type FastifyAppInstance = Awaited<ReturnType<typeof __buildTestReplayApp>>;

interface GetStateScratch {
  replayApp?: FastifyAppInstance;
  sessionCookieValue?: string;
  lastResponse?: {
    statusCode: number;
    body: string;
    headers: Record<string, unknown>;
  };
}

function scratch(world: AConversaWorld): GetStateScratch {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return world.scratch as GetStateScratch;
}

// Shared test secret pinned by the session-token steps.
const TEST_SESSION_SECRET = 'test-session-secret';

// A deterministic node id, so the projection-shape Thens can be precise.
const PROJECTED_NODE_ID = '66666666-6666-4666-8666-666666666666';

// The cross-session cited node — minted in a source session (lands in
// the global `nodes` table), then borrowed by a destination session.
const BORROWED_NODE_ID = '77777777-7777-4777-8777-777777777777';
const BORROWED_NODE_WORDING = 'A claim minted in the source session.';

// The cross-session cited edge + its two endpoint nodes (the transitive
// closure the loader walks), and the cited annotation + its target node.
const BORROWED_EDGE_SOURCE_NODE_ID = '88888888-8888-4888-8888-888888888888';
const BORROWED_EDGE_TARGET_NODE_ID = '99999999-9999-4999-8999-999999999999';
const BORROWED_EDGE_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const BORROWED_ANNOTATION_TARGET_NODE_ID = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';
const BORROWED_ANNOTATION_ID = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const BORROWED_ANNOTATION_CONTENT = 'A note minted in the source session.';

async function mostRecentSessionId(world: AConversaWorld): Promise<string> {
  const res = (await world.db.query(
    'SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1',
  )) as QueryResult<{ id: string }>;
  const id = res.rows[0]?.id;
  assert.ok(id, 'no sessions row found — a Given seeding a session is missing');
  return id;
}

async function injectState(
  world: AConversaWorld,
  sessionId: string,
  position: number,
  cookieValue: string,
): Promise<void> {
  const s = scratch(world);
  const app = s.replayApp;
  assert.ok(app, 'replay app not initialized — Background step missing');
  const response = await app.inject({
    method: 'GET',
    url: `/api/sessions/${sessionId}/state?position=${position}`,
    headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
  });
  s.lastResponse = {
    statusCode: response.statusCode,
    body: response.body,
    headers: response.headers,
  };
}

// ============================================================
// Givens
// ============================================================

Given(
  'the most recently created session has a projectable event log',
  async function (this: AConversaWorld) {
    // Seed a minimal *valid* event log the replay primitive can apply:
    // session-created → participant-joined → node-created, all actored by
    // the host (a real users row, satisfying the `actor` FK). headSequence
    // = 3; the node appears only at position >= 3. Unlike the opaque
    // `proposal` rows the raw-log feature seeds, these must be real events
    // so `projectAtPosition` builds a non-empty projection.
    const res = (await this.db.query(
      'SELECT id, host_user_id FROM sessions ORDER BY created_at DESC LIMIT 1',
    )) as QueryResult<{ id: string; host_user_id: string }>;
    const row = res.rows[0];
    assert.ok(row, 'no sessions row found to seed a projectable log into');
    const seed = async (
      sequence: number,
      kind: string,
      payload: Record<string, unknown>,
    ): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (session_id, sequence, kind, actor, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [row.id, sequence, kind, row.host_user_id, JSON.stringify(payload)],
      );
    };
    await seed(1, 'session-created', {
      host_user_id: row.host_user_id,
      privacy: 'public',
      solo: false,
      topic: 'public debate',
      created_at: '2026-05-10T12:00:00Z',
    });
    await seed(2, 'participant-joined', {
      user_id: row.host_user_id,
      role: 'moderator',
      screen_name: 'alice',
      joined_at: '2026-05-10T12:00:01Z',
    });
    await seed(3, 'node-created', {
      node_id: PROJECTED_NODE_ID,
      wording: 'Claim A',
      created_by: row.host_user_id,
      created_at: '2026-05-10T12:00:02Z',
    });
  },
);

Given(
  'a source session minted a public node, and a destination session cited it',
  async function (this: AConversaWorld) {
    // alice (Background) is the host of both sessions and the creator /
    // includer of the node — a real `users` row satisfying every FK.
    const userRes = (await this.db.query(
      `SELECT id FROM users WHERE oauth_subject = 'authelia:alice' LIMIT 1`,
    )) as QueryResult<{ id: string }>;
    const userId = userRes.rows[0]?.id;
    assert.ok(userId, 'no alice users row — Background step missing');

    const newSession = async (topic: string, createdAt: string): Promise<string> => {
      const res = (await this.db.query(
        `INSERT INTO sessions (host_user_id, privacy, topic, created_at)
         VALUES ($1, 'public', $2, $3) RETURNING id`,
        [userId, topic, createdAt],
      )) as QueryResult<{ id: string }>;
      return res.rows[0]!.id;
    };
    const seedEvent = async (
      sessionId: string,
      sequence: number,
      kind: string,
      payload: Record<string, unknown>,
    ): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (session_id, sequence, kind, actor, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [sessionId, sequence, kind, userId, JSON.stringify(payload)],
      );
    };

    // 1. Source session creates a node — the global `nodes` row is the
    //    loader's canonical source of truth (what `materializeEntityRow`
    //    writes on creation).
    const sourceId = await newSession('Source debate', '2026-05-09T09:00:00.000Z');
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
      [BORROWED_NODE_ID, BORROWED_NODE_WORDING, userId, '2026-05-09T09:00:01.000Z'],
    );
    await seedEvent(sourceId, 1, 'session-created', {
      host_user_id: userId,
      privacy: 'public',
      solo: false,
      topic: 'source debate',
      created_at: '2026-05-09T09:00:00Z',
    });
    await seedEvent(sourceId, 2, 'node-created', {
      node_id: BORROWED_NODE_ID,
      wording: BORROWED_NODE_WORDING,
      created_by: userId,
      created_at: '2026-05-09T09:00:01Z',
    });

    // 2. Destination session cites the source node: its log carries an
    //    `entity-included(node)` with NO in-log `node-created`, plus the
    //    durable `session_nodes` grant. Created last → "the most recently
    //    created session". headSequence = 2; the borrowed node renders at
    //    position >= 2.
    const destId = await newSession('Destination debate', '2026-05-09T10:00:00.000Z');
    await seedEvent(destId, 1, 'session-created', {
      host_user_id: userId,
      privacy: 'public',
      solo: false,
      topic: 'destination debate',
      created_at: '2026-05-09T10:00:00Z',
    });
    await seedEvent(destId, 2, 'entity-included', {
      entity_kind: 'node',
      entity_id: BORROWED_NODE_ID,
      included_by: userId,
      included_at: '2026-05-09T10:00:01Z',
    });
    await this.db.query(
      `INSERT INTO session_nodes (session_id, node_id, included_by, included_at)
       VALUES ($1, $2, $3, $4)`,
      [destId, BORROWED_NODE_ID, userId, '2026-05-09T10:00:01Z'],
    );
  },
);

Given(
  'a source session minted a public edge between two nodes, and a destination session cited the edge',
  async function (this: AConversaWorld) {
    const userRes = (await this.db.query(
      `SELECT id FROM users WHERE oauth_subject = 'authelia:alice' LIMIT 1`,
    )) as QueryResult<{ id: string }>;
    const userId = userRes.rows[0]?.id;
    assert.ok(userId, 'no alice users row — Background step missing');

    const newSession = async (topic: string, createdAt: string): Promise<string> => {
      const res = (await this.db.query(
        `INSERT INTO sessions (host_user_id, privacy, topic, created_at)
         VALUES ($1, 'public', $2, $3) RETURNING id`,
        [userId, topic, createdAt],
      )) as QueryResult<{ id: string }>;
      return res.rows[0]!.id;
    };
    const seedEvent = async (
      sessionId: string,
      sequence: number,
      kind: string,
      payload: Record<string, unknown>,
    ): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (session_id, sequence, kind, actor, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [sessionId, sequence, kind, userId, JSON.stringify(payload)],
      );
    };

    // 1. Source session: two global `nodes` rows + a global `edges` row
    //    between them — the loader's canonical source. The source log is
    //    not needed (the loader resolves from the global tables by id).
    await newSession('Source edge debate', '2026-05-09T09:00:00.000Z');
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
      [BORROWED_EDGE_SOURCE_NODE_ID, 'Source endpoint claim.', userId, '2026-05-09T09:00:01.000Z'],
    );
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
      [BORROWED_EDGE_TARGET_NODE_ID, 'Target endpoint claim.', userId, '2026-05-09T09:00:02.000Z'],
    );
    await this.db.query(
      `INSERT INTO edges (id, role, source_node_id, target_node_id, created_by, created_at)
       VALUES ($1, 'supports', $2, $3, $4, $5)`,
      [
        BORROWED_EDGE_ID,
        BORROWED_EDGE_SOURCE_NODE_ID,
        BORROWED_EDGE_TARGET_NODE_ID,
        userId,
        '2026-05-09T09:00:03.000Z',
      ],
    );

    // 2. Destination session cites the source edge: its log carries an
    //    `entity-included(edge)` with NO in-log `edge-created`, plus the
    //    durable `session_edges` grant. Created last → "the most recently
    //    created session". headSequence = 2; the borrowed edge (and both
    //    endpoint nodes) render at position >= 2.
    const destId = await newSession('Destination edge debate', '2026-05-09T10:00:00.000Z');
    await seedEvent(destId, 1, 'session-created', {
      host_user_id: userId,
      privacy: 'public',
      solo: false,
      topic: 'destination edge debate',
      created_at: '2026-05-09T10:00:00Z',
    });
    await seedEvent(destId, 2, 'entity-included', {
      entity_kind: 'edge',
      entity_id: BORROWED_EDGE_ID,
      included_by: userId,
      included_at: '2026-05-09T10:00:01Z',
    });
    await this.db.query(
      `INSERT INTO session_edges (session_id, edge_id, included_by, included_at)
       VALUES ($1, $2, $3, $4)`,
      [destId, BORROWED_EDGE_ID, userId, '2026-05-09T10:00:01Z'],
    );
  },
);

Given(
  'a source session minted a public annotation on a node, and a destination session cited the annotation',
  async function (this: AConversaWorld) {
    const userRes = (await this.db.query(
      `SELECT id FROM users WHERE oauth_subject = 'authelia:alice' LIMIT 1`,
    )) as QueryResult<{ id: string }>;
    const userId = userRes.rows[0]?.id;
    assert.ok(userId, 'no alice users row — Background step missing');

    const newSession = async (topic: string, createdAt: string): Promise<string> => {
      const res = (await this.db.query(
        `INSERT INTO sessions (host_user_id, privacy, topic, created_at)
         VALUES ($1, 'public', $2, $3) RETURNING id`,
        [userId, topic, createdAt],
      )) as QueryResult<{ id: string }>;
      return res.rows[0]!.id;
    };
    const seedEvent = async (
      sessionId: string,
      sequence: number,
      kind: string,
      payload: Record<string, unknown>,
    ): Promise<void> => {
      await this.db.query(
        `INSERT INTO session_events (session_id, sequence, kind, actor, payload)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [sessionId, sequence, kind, userId, JSON.stringify(payload)],
      );
    };

    // 1. Source session: a global `nodes` row + a global `annotations`
    //    row targeting it. The loader resolves the annotation and walks
    //    to its target node.
    await newSession('Source annotation debate', '2026-05-09T09:00:00.000Z');
    await this.db.query(
      `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
      [BORROWED_ANNOTATION_TARGET_NODE_ID, 'Annotated claim.', userId, '2026-05-09T09:00:01.000Z'],
    );
    await this.db.query(
      `INSERT INTO annotations (id, kind, content, target_node_id, created_by, created_at)
       VALUES ($1, 'note', $2, $3, $4, $5)`,
      [
        BORROWED_ANNOTATION_ID,
        BORROWED_ANNOTATION_CONTENT,
        BORROWED_ANNOTATION_TARGET_NODE_ID,
        userId,
        '2026-05-09T09:00:02.000Z',
      ],
    );

    // 2. Destination session cites the source annotation: its log carries
    //    an `entity-included(annotation)` with NO in-log
    //    `annotation-created`, plus the durable `session_annotations`
    //    grant. Created last → "the most recently created session".
    //    headSequence = 2; the borrowed annotation (and its target node)
    //    render at position >= 2.
    const destId = await newSession('Destination annotation debate', '2026-05-09T10:00:00.000Z');
    await seedEvent(destId, 1, 'session-created', {
      host_user_id: userId,
      privacy: 'public',
      solo: false,
      topic: 'destination annotation debate',
      created_at: '2026-05-09T10:00:00Z',
    });
    await seedEvent(destId, 2, 'entity-included', {
      entity_kind: 'annotation',
      entity_id: BORROWED_ANNOTATION_ID,
      included_by: userId,
      included_at: '2026-05-09T10:00:01Z',
    });
    await this.db.query(
      `INSERT INTO session_annotations (session_id, annotation_id, included_by, included_at)
       VALUES ($1, $2, $3, $4)`,
      [destId, BORROWED_ANNOTATION_ID, userId, '2026-05-09T10:00:01Z'],
    );
  },
);

// ============================================================
// Whens
// ============================================================

When(
  'I GET the state at position {int} for the most recently created session',
  async function (this: AConversaWorld, position: number) {
    const cookieValue = scratch(this).sessionCookieValue;
    assert.ok(cookieValue, 'no session cookie captured — preceding Given missing');
    const sessionId = await mostRecentSessionId(this);
    await injectState(this, sessionId, position, cookieValue);
  },
);

When(
  'I GET the state at position {int} for the most recently created session as user {string}',
  async function (this: AConversaWorld, position: number, screenName: string) {
    // Mint a session cookie for the named user (NOT the Background's
    // alice — this When is the cross-user visibility test).
    const userRes = (await this.db.query('SELECT id FROM users WHERE screen_name = $1 LIMIT 1', [
      screenName,
    ])) as QueryResult<{ id: string }>;
    const userId = userRes.rows[0]?.id;
    assert.ok(userId, `no users row found for screen_name ${screenName}`);
    const token = await signSessionToken({ sub: userId }, TEST_SESSION_SECRET);
    const sessionId = await mostRecentSessionId(this);
    await injectState(this, sessionId, position, token);
  },
);

// ============================================================
// Thens
// ============================================================

Then(
  /^the response body's sequence is (\d+)$/,
  function (this: AConversaWorld, expectedRaw: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as { sequence?: number };
    assert.equal(body.sequence, Number.parseInt(expectedRaw, 10));
  },
);

Then(
  /^the response body's projection\.lastAppliedSequence is (\d+)$/,
  function (this: AConversaWorld, expectedRaw: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as { projection?: { lastAppliedSequence?: number } };
    assert.equal(body.projection?.lastAppliedSequence, Number.parseInt(expectedRaw, 10));
  },
);

Then(
  /^the response body's projection\.nodes\[0\]\.wording is "([^"]*)"$/,
  function (this: AConversaWorld, expected: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as {
      projection?: { nodes?: Array<{ wording?: string }> };
    };
    const nodes = body.projection?.nodes;
    assert.ok(Array.isArray(nodes) && nodes.length > 0, 'projection.nodes is empty');
    assert.equal(nodes[0]?.wording, expected);
  },
);

// Singular/plural tolerant: "has 1 entry" and "has 0 entries".
Then(
  /^the response body's projection\.nodes array has (\d+) entr(?:y|ies)$/,
  function (this: AConversaWorld, expectedRaw: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as { projection?: { nodes?: unknown[] } };
    assert.ok(
      Array.isArray(body.projection?.nodes),
      'response body lacks a projection.nodes array',
    );
    assert.equal(body.projection?.nodes?.length, Number.parseInt(expectedRaw, 10));
  },
);

Then(
  /^the response body's projection\.edges array has (\d+) entr(?:y|ies)$/,
  function (this: AConversaWorld, expectedRaw: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as { projection?: { edges?: unknown[] } };
    assert.ok(
      Array.isArray(body.projection?.edges),
      'response body lacks a projection.edges array',
    );
    assert.equal(body.projection?.edges?.length, Number.parseInt(expectedRaw, 10));
  },
);

Then(
  /^the response body's projection\.annotations array has (\d+) entr(?:y|ies)$/,
  function (this: AConversaWorld, expectedRaw: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as { projection?: { annotations?: unknown[] } };
    assert.ok(
      Array.isArray(body.projection?.annotations),
      'response body lacks a projection.annotations array',
    );
    assert.equal(body.projection?.annotations?.length, Number.parseInt(expectedRaw, 10));
  },
);

// Pins the borrowed edge's transitive closure: its endpoints are the two
// borrowed nodes the loader walked to and seeded before the edge.
Then(
  /^the response body's projection\.edges\[0\] connects the two borrowed nodes$/,
  function (this: AConversaWorld) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as {
      projection?: {
        edges?: Array<{ sourceNodeId?: string | null; targetNodeId?: string | null }>;
      };
    };
    const edge = body.projection?.edges?.[0];
    assert.ok(edge, 'projection.edges is empty');
    assert.equal(edge.sourceNodeId, BORROWED_EDGE_SOURCE_NODE_ID);
    assert.equal(edge.targetNodeId, BORROWED_EDGE_TARGET_NODE_ID);
  },
);

Then(
  /^the response body's projection\.annotations\[0\]\.content is "([^"]*)"$/,
  function (this: AConversaWorld, expected: string) {
    const res = scratch(this).lastResponse;
    assert.ok(res, 'no response captured');
    const body = JSON.parse(res.body) as {
      projection?: { annotations?: Array<{ content?: string }> };
    };
    const annotations = body.projection?.annotations;
    assert.ok(
      Array.isArray(annotations) && annotations.length > 0,
      'projection.annotations is empty',
    );
    assert.equal(annotations[0]?.content, expected);
  },
);
