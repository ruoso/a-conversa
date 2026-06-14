// Steps for tests/behavior/methodology/commit-solo-agreement.feature.
//
// Behavior-layer pin for the solo (party-of-one) agreement corollary
// (ADR 0049 / `sp_agreement_satisfied`). A solo session's empty
// non-moderator participant set is vacuously satisfied, so the lone
// moderator's commit lands without any debater vote — both on the
// write-side commit gate (`validateAction`) and the read-side facet-
// status derivation (`deriveFacetStatus`). The Vitest tests at
// `apps/server/src/methodology/handlers/commit.test.ts` and
// `apps/server/src/projection/facet-status.test.ts` cover the in-memory
// rule set; this file covers the DB-driven integration path: events are
// round-tripped through pglite's `session_events` (JSONB / TIMESTAMPTZ /
// BIGINT), replayed through `projectFromLog`, then `validateAction` runs
// against the resulting projection (which now carries `solo` captured
// from the `session-created` payload).
//
// The shared `When 'the methodology engine validates the commit action
// against the projected session'` (methodology-commit.steps.ts), the
// shared `Then 'the validation result is Valid'` (methodology-engine.steps.ts)
// and `Then 'the validation result is Rejected with reason {string}'`
// (methodology-commit.steps.ts) are reused — they read/write the shared
// `commitProjection` / `commitAction` / `methodologyResult` scratch
// keys this file sets.
//
// Refinement: tasks/refinements/solo_prep/sp_agreement_satisfied.md

import { Given, Then, When } from '@cucumber/cucumber';
import { strict as assert } from 'node:assert';
import type { AConversaWorld } from '../support/world.js';
import { evId, insertEventRow, rowToValidatedEvent, selectEvents } from '../support/event-rows.js';
import {
  deriveFacetStatus,
  projectFromLog,
  type Event,
  type Projection,
} from '../../../apps/server/src/projection/index.js';
import {
  nextSequence,
  validateAction,
  type CommitAction,
} from '../../../apps/server/src/methodology/index.js';

// Distinct UUID prefix to avoid scratch / DB collisions with the other
// methodology step files that share a Cucumber World.
const SOLO_SESSION_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a50000';
const SOLO_MODERATOR_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a50001';

const SOLO_NODE_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000a';
const SOLO_PROPOSAL_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000b';
const SOLO_COMMIT_EVENT_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000c';

const SOLO_PARENT_NODE_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000d';
const SOLO_DECOMPOSE_PROPOSAL_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000e';
const SOLO_DECOMPOSE_COMMIT_EVENT_ID = 'a50a50a5-0a50-4a50-8a50-a50a50a5000f';
const SOLO_COMPONENT_NODE_ID_1 = 'a50a50a5-0a50-4a50-8a50-a50a50a50011';
const SOLO_COMPONENT_NODE_ID_2 = 'a50a50a5-0a50-4a50-8a50-a50a50a50012';

const TS_BASE = '2026-06-14T16:00:00.000Z';

function tsAt(offsetSeconds: number): string {
  const base = new Date(TS_BASE).getTime();
  return new Date(base + offsetSeconds * 1000).toISOString();
}

// Insert the moderator user + session row + the moderator-only session
// preamble (session-created with the supplied `solo` flag, then
// participant-joined for the moderator). Leaves the per-scenario
// `node-created` / `proposal` events to the caller.
async function seedModeratorOnly(world: AConversaWorld, solo: boolean): Promise<void> {
  await world.db.query(`INSERT INTO users (id, oauth_subject, screen_name) VALUES ($1, $2, $3)`, [
    SOLO_MODERATOR_ID,
    'fixture-solo:mod',
    'mod',
  ]);
  await world.db.query(
    `INSERT INTO sessions (id, host_user_id, privacy, topic, solo) VALUES ($1, $2, $3, $4, $5)`,
    [SOLO_SESSION_ID, SOLO_MODERATOR_ID, 'public', 'Solo agreement behavior tests', solo],
  );
  await insertEventRow(world, SOLO_SESSION_ID, {
    id: evId(901),
    sequence: 1,
    kind: 'session-created',
    actor: SOLO_MODERATOR_ID,
    payload: {
      host_user_id: SOLO_MODERATOR_ID,
      privacy: 'public',
      solo,
      topic: 'Solo agreement behavior tests',
      created_at: tsAt(0),
    },
    createdAt: tsAt(0),
  });
  await insertEventRow(world, SOLO_SESSION_ID, {
    id: evId(902),
    sequence: 2,
    kind: 'participant-joined',
    actor: SOLO_MODERATOR_ID,
    payload: {
      user_id: SOLO_MODERATOR_ID,
      role: 'moderator',
      screen_name: 'mod',
      joined_at: tsAt(1),
    },
    createdAt: tsAt(1),
  });
}

async function projectSolo(world: AConversaWorld): Promise<Projection> {
  const rows = await selectEvents(world, SOLO_SESSION_ID);
  const events: Event[] = rows.map(rowToValidatedEvent);
  return projectFromLog(events, SOLO_SESSION_ID);
}

// ---------------------------------------------------------------
// Given steps.
// ---------------------------------------------------------------

async function seedClassifyNode(world: AConversaWorld, solo: boolean): Promise<void> {
  await seedModeratorOnly(world, solo);
  await insertEventRow(world, SOLO_SESSION_ID, {
    id: SOLO_NODE_ID,
    sequence: 3,
    kind: 'node-created',
    actor: SOLO_MODERATOR_ID,
    payload: {
      node_id: SOLO_NODE_ID,
      wording: 'A solo-session claim.',
      created_by: SOLO_MODERATOR_ID,
      created_at: tsAt(2),
    },
    createdAt: tsAt(2),
  });
  await insertEventRow(world, SOLO_SESSION_ID, {
    id: SOLO_PROPOSAL_ID,
    sequence: 4,
    kind: 'proposal',
    actor: SOLO_MODERATOR_ID,
    payload: {
      proposal: { kind: 'classify-node', node_id: SOLO_NODE_ID, classification: 'fact' },
    },
    createdAt: tsAt(3),
  });
  world.scratch['commitProjection'] = await projectSolo(world);
}

Given(
  'a solo session with only the moderator and a pending classify-node proposal',
  async function (this: AConversaWorld) {
    await seedClassifyNode(this, true);
  },
);

Given(
  'a non-solo session with only the moderator and a pending classify-node proposal',
  async function (this: AConversaWorld) {
    await seedClassifyNode(this, false);
  },
);

Given(
  'a solo session with only the moderator and a pending decompose proposal',
  async function (this: AConversaWorld) {
    await seedModeratorOnly(this, true);
    // Parent node to decompose.
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: SOLO_PARENT_NODE_ID,
      sequence: 3,
      kind: 'node-created',
      actor: SOLO_MODERATOR_ID,
      payload: {
        node_id: SOLO_PARENT_NODE_ID,
        wording: 'A solo parent to decompose.',
        created_by: SOLO_MODERATOR_ID,
        created_at: tsAt(2),
      },
      createdAt: tsAt(2),
    });
    // Propose-time component fan-out — node-created + entity-included
    // per ADR 0027.
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: SOLO_COMPONENT_NODE_ID_1,
      sequence: 4,
      kind: 'node-created',
      actor: SOLO_MODERATOR_ID,
      payload: {
        node_id: SOLO_COMPONENT_NODE_ID_1,
        wording: 'Component one.',
        created_by: SOLO_MODERATOR_ID,
        created_at: tsAt(3),
      },
      createdAt: tsAt(3),
    });
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: evId(910),
      sequence: 5,
      kind: 'entity-included',
      actor: SOLO_MODERATOR_ID,
      payload: {
        entity_kind: 'node',
        entity_id: SOLO_COMPONENT_NODE_ID_1,
        included_by: SOLO_MODERATOR_ID,
        included_at: tsAt(3),
      },
      createdAt: tsAt(3),
    });
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: SOLO_COMPONENT_NODE_ID_2,
      sequence: 6,
      kind: 'node-created',
      actor: SOLO_MODERATOR_ID,
      payload: {
        node_id: SOLO_COMPONENT_NODE_ID_2,
        wording: 'Component two.',
        created_by: SOLO_MODERATOR_ID,
        created_at: tsAt(4),
      },
      createdAt: tsAt(4),
    });
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: evId(911),
      sequence: 7,
      kind: 'entity-included',
      actor: SOLO_MODERATOR_ID,
      payload: {
        entity_kind: 'node',
        entity_id: SOLO_COMPONENT_NODE_ID_2,
        included_by: SOLO_MODERATOR_ID,
        included_at: tsAt(4),
      },
      createdAt: tsAt(4),
    });
    await insertEventRow(this, SOLO_SESSION_ID, {
      id: SOLO_DECOMPOSE_PROPOSAL_ID,
      sequence: 8,
      kind: 'proposal',
      actor: SOLO_MODERATOR_ID,
      payload: {
        proposal: {
          kind: 'decompose',
          parent_node_id: SOLO_PARENT_NODE_ID,
          components: [
            {
              wording: 'Component one.',
              classification: 'fact',
              node_id: SOLO_COMPONENT_NODE_ID_1,
            },
            {
              wording: 'Component two.',
              classification: 'value',
              node_id: SOLO_COMPONENT_NODE_ID_2,
            },
          ],
        },
      },
      createdAt: tsAt(5),
    });
    this.scratch['commitProjection'] = await projectSolo(this);
  },
);

// ---------------------------------------------------------------
// When steps.
// ---------------------------------------------------------------

When(
  'the moderator constructs a facet-keyed commit action against the classification facet',
  function (this: AConversaWorld) {
    const projection = this.scratch['commitProjection'] as Projection;
    const action: CommitAction = {
      kind: 'commit',
      target: 'facet',
      requester: SOLO_MODERATOR_ID,
      sessionId: SOLO_SESSION_ID,
      eventId: SOLO_COMMIT_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOLO_MODERATOR_ID,
      createdAt: tsAt(10),
      entityKind: 'node',
      entityId: SOLO_NODE_ID,
      facet: 'classification',
      committedAt: tsAt(10),
    };
    this.scratch['commitAction'] = action;
  },
);

When(
  'the moderator constructs a proposal-keyed commit action against the decompose proposal',
  function (this: AConversaWorld) {
    const projection = this.scratch['commitProjection'] as Projection;
    const action: CommitAction = {
      kind: 'commit',
      target: 'proposal',
      requester: SOLO_MODERATOR_ID,
      sessionId: SOLO_SESSION_ID,
      eventId: SOLO_DECOMPOSE_COMMIT_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOLO_MODERATOR_ID,
      createdAt: tsAt(10),
      proposalEventId: SOLO_DECOMPOSE_PROPOSAL_ID,
      committedAt: tsAt(10),
    };
    this.scratch['commitAction'] = action;
  },
);

When(
  'the resulting commit event is appended to the solo session log and the projection is replayed',
  async function (this: AConversaWorld) {
    const result = this.scratch['methodologyResult'] as ReturnType<typeof validateAction>;
    assert.ok(result.ok, `expected Valid before appending, got ${JSON.stringify(result)}`);
    if (!result.ok) return;
    for (const ev of result.events) {
      await insertEventRow(this, SOLO_SESSION_ID, {
        id: ev.id,
        sequence: ev.sequence,
        kind: ev.kind,
        actor: ev.actor,
        payload: ev.payload,
        createdAt: ev.createdAt,
      });
    }
    this.scratch['commitProjection'] = await projectSolo(this);
  },
);

// ---------------------------------------------------------------
// Then steps.
// ---------------------------------------------------------------

Then(
  /^the classification facet's derived status is "([^"]+)"$/,
  function (this: AConversaWorld, expectedStatus: string) {
    const projection = this.scratch['commitProjection'] as Projection;
    const status = deriveFacetStatus(projection, 'node', SOLO_NODE_ID, 'classification');
    assert.equal(status, expectedStatus);
  },
);
