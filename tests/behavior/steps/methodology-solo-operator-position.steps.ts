// Steps for tests/behavior/methodology/solo-operator-position-acts.feature.
//
// Behavior-layer pin for "the operator holds the position" (ADR 0049
// decision (2) / `sp_operator_position_acts`). In a solo session the
// lone moderator may declare a personal axiom-mark and hold a substance
// stance — acts the methodology otherwise reserves to a debater. The
// neutral-moderator invariant still holds outside solo: a non-solo
// moderator's axiom-mark is rejected with `moderator-cannot-hold-position`,
// a debater's is not.
//
// The Vitest tests at
// `apps/server/src/methodology/handlers/proposeAxiomMark.test.ts` cover
// the propose-side rule in isolation. This file covers the DB-driven
// engine/replay seam: events are round-tripped through pglite's
// `session_events`, replayed through `projectFromLog` (so the projection
// carries the captured `solo` flag), `validateAction` runs against the
// resulting projection, and the emitted events are appended +
// re-projected so the committed attribution is asserted on the read side.
//
// Reused shared steps: `When 'the methodology engine validates the
// propose action against the projected session'`
// (methodology-propose-decompose.steps.ts — reads `proposeProjection` /
// `proposeAction`, writes `methodologyResult`), `Then 'the validation
// result is Valid'` (methodology-engine.steps.ts), and `Then 'the
// validation result is Rejected with reason {string}'`
// (methodology-commit.steps.ts) — all keyed off `methodologyResult`.
//
// Refinement: tasks/refinements/solo_prep/sp_operator_position_acts.md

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
  type ProposeAction,
  type ValidationResult,
} from '../../../apps/server/src/methodology/index.js';

// Distinct UUID prefix (`a90...`) to avoid scratch / DB collisions with
// the solo-agreement (`a50...`) and propose-axiom-mark (`a1ee...`) step
// files that share the same Cucumber World.
const SOP_SESSION_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a90000';
const SOP_MODERATOR_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a90001';
const SOP_DEBATER_A_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a90002';
const SOP_DEBATER_B_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a90003';

const SOP_NODE_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000a';
const SOP_CLASSIFY_PROPOSAL_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000b';
const SOP_CLASSIFY_COMMIT_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000c';
const SOP_MOD_AXIOM_EVENT_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000d';
const SOP_DEBATER_AXIOM_EVENT_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000e';
const SOP_SUBSTANCE_EVENT_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a9000f';
const SOP_COMMIT_EVENT_ID = 'a90a90a9-0a90-4a90-8a90-a90a90a90011';

const TS_BASE = '2026-06-14T18:00:00.000Z';

function tsAt(offsetSeconds: number): string {
  const base = new Date(TS_BASE).getTime();
  return new Date(base + offsetSeconds * 1000).toISOString();
}

async function projectSop(world: AConversaWorld): Promise<Projection> {
  const rows = await selectEvents(world, SOP_SESSION_ID);
  const events: Event[] = rows.map(rowToValidatedEvent);
  return projectFromLog(events, SOP_SESSION_ID);
}

// Insert the moderator user + session row + the `session-created`
// preamble carrying the supplied `solo` flag, then the moderator's
// participant-joined. Leaves per-scenario events to the caller.
async function seedModeratorPreamble(world: AConversaWorld, solo: boolean): Promise<void> {
  await world.db.query(`INSERT INTO users (id, oauth_subject, screen_name) VALUES ($1, $2, $3)`, [
    SOP_MODERATOR_ID,
    'fixture-sop:mod',
    'mod',
  ]);
  await world.db.query(
    `INSERT INTO sessions (id, host_user_id, privacy, topic, solo) VALUES ($1, $2, $3, $4, $5)`,
    [SOP_SESSION_ID, SOP_MODERATOR_ID, 'public', 'Solo operator position acts', solo],
  );
  await insertEventRow(world, SOP_SESSION_ID, {
    id: evId(921),
    sequence: 1,
    kind: 'session-created',
    actor: SOP_MODERATOR_ID,
    payload: {
      host_user_id: SOP_MODERATOR_ID,
      privacy: 'public',
      solo,
      topic: 'Solo operator position acts',
      created_at: tsAt(0),
    },
    createdAt: tsAt(0),
  });
  await insertEventRow(world, SOP_SESSION_ID, {
    id: evId(922),
    sequence: 2,
    kind: 'participant-joined',
    actor: SOP_MODERATOR_ID,
    payload: {
      user_id: SOP_MODERATOR_ID,
      role: 'moderator',
      screen_name: 'mod',
      joined_at: tsAt(1),
    },
    createdAt: tsAt(1),
  });
}

async function insertDebaters(world: AConversaWorld): Promise<void> {
  for (const d of [
    { id: SOP_DEBATER_A_ID, sub: 'fixture-sop:a', name: 'a', role: 'debater-A', seq: 3, ts: 2 },
    { id: SOP_DEBATER_B_ID, sub: 'fixture-sop:b', name: 'b', role: 'debater-B', seq: 4, ts: 3 },
  ]) {
    await world.db.query(`INSERT INTO users (id, oauth_subject, screen_name) VALUES ($1, $2, $3)`, [
      d.id,
      d.sub,
      d.name,
    ]);
    await insertEventRow(world, SOP_SESSION_ID, {
      id: evId(922 + d.seq),
      sequence: d.seq,
      kind: 'participant-joined',
      actor: d.id,
      payload: { user_id: d.id, role: d.role, screen_name: d.name, joined_at: tsAt(d.ts) },
      createdAt: tsAt(d.ts),
    });
  }
}

async function insertVisibleNode(world: AConversaWorld, sequence: number): Promise<void> {
  await insertEventRow(world, SOP_SESSION_ID, {
    id: SOP_NODE_ID,
    sequence,
    kind: 'node-created',
    actor: SOP_MODERATOR_ID,
    payload: {
      node_id: SOP_NODE_ID,
      wording: 'A statement the operator might hold as bedrock or take a stance on.',
      created_by: SOP_MODERATOR_ID,
      created_at: tsAt(5),
    },
    createdAt: tsAt(5),
  });
}

// ---------------------------------------------------------------
// Given steps.
// ---------------------------------------------------------------

Given(
  'a solo session with a lone moderator and a visible node for solo-operator-position tests',
  async function (this: AConversaWorld) {
    await seedModeratorPreamble(this, true);
    await insertVisibleNode(this, 3);
    this.scratch['proposeProjection'] = await projectSop(this);
  },
);

Given(
  'a non-solo session with a moderator, two debaters, and a visible node for solo-operator-position tests',
  async function (this: AConversaWorld) {
    await seedModeratorPreamble(this, false);
    await insertDebaters(this);
    await insertVisibleNode(this, 5);
    this.scratch['proposeProjection'] = await projectSop(this);
  },
);

Given(
  'a solo session with a lone moderator and a node whose classification facet is committed',
  async function (this: AConversaWorld) {
    await seedModeratorPreamble(this, true);
    await insertVisibleNode(this, 3);
    // Land a classify-node commit directly (applyEvent does not
    // re-validate methodology rules) so the classification facet reads
    // `committed` — the accepting predecessor the set-node-substance
    // sequence gate requires before substance may advance.
    await insertEventRow(this, SOP_SESSION_ID, {
      id: SOP_CLASSIFY_PROPOSAL_ID,
      sequence: 4,
      kind: 'proposal',
      actor: SOP_MODERATOR_ID,
      payload: {
        proposal: { kind: 'classify-node', node_id: SOP_NODE_ID, classification: 'value' },
      },
      createdAt: tsAt(6),
    });
    await insertEventRow(this, SOP_SESSION_ID, {
      id: SOP_CLASSIFY_COMMIT_ID,
      sequence: 5,
      kind: 'commit',
      actor: SOP_MODERATOR_ID,
      payload: {
        target: 'facet',
        entity_kind: 'node',
        entity_id: SOP_NODE_ID,
        facet: 'classification',
        committed_by: SOP_MODERATOR_ID,
        committed_at: tsAt(7),
      },
      createdAt: tsAt(7),
    });
    this.scratch['proposeProjection'] = await projectSop(this);
  },
);

// ---------------------------------------------------------------
// When steps — construct the propose action (validated by the shared
// "validates the propose action against the projected session" step).
// ---------------------------------------------------------------

When(
  'the moderator constructs a propose-axiom-mark action on their own behalf against the visible node',
  function (this: AConversaWorld) {
    const projection = this.scratch['proposeProjection'] as Projection;
    const action: ProposeAction = {
      kind: 'propose',
      requester: SOP_MODERATOR_ID,
      sessionId: SOP_SESSION_ID,
      eventId: SOP_MOD_AXIOM_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOP_MODERATOR_ID,
      createdAt: tsAt(20),
      proposal: { kind: 'axiom-mark', node_id: SOP_NODE_ID, participant: SOP_MODERATOR_ID },
    };
    this.scratch['proposeAction'] = action;
  },
);

When(
  'a debater constructs a propose-axiom-mark action on their own behalf against the same node',
  function (this: AConversaWorld) {
    const projection = this.scratch['proposeProjection'] as Projection;
    const action: ProposeAction = {
      kind: 'propose',
      requester: SOP_DEBATER_A_ID,
      sessionId: SOP_SESSION_ID,
      eventId: SOP_DEBATER_AXIOM_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOP_DEBATER_A_ID,
      createdAt: tsAt(21),
      proposal: { kind: 'axiom-mark', node_id: SOP_NODE_ID, participant: SOP_DEBATER_A_ID },
    };
    this.scratch['proposeAction'] = action;
  },
);

When(
  /^the moderator constructs a set-node-substance propose action with value "([^"]+)"$/,
  function (this: AConversaWorld, value: string) {
    const projection = this.scratch['proposeProjection'] as Projection;
    const action: ProposeAction = {
      kind: 'propose',
      requester: SOP_MODERATOR_ID,
      sessionId: SOP_SESSION_ID,
      eventId: SOP_SUBSTANCE_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOP_MODERATOR_ID,
      createdAt: tsAt(20),
      proposal: {
        kind: 'set-node-substance',
        node_id: SOP_NODE_ID,
        value: value as 'agreed' | 'disputed',
      },
    };
    this.scratch['proposeAction'] = action;
  },
);

// ---------------------------------------------------------------
// When steps — append the validated proposal, then commit it, then
// re-project the solo session for read-side assertions.
// ---------------------------------------------------------------

async function appendValidatedEvents(world: AConversaWorld): Promise<void> {
  const result = world.scratch['methodologyResult'] as ValidationResult;
  assert.ok(result.ok, `expected Valid before appending, got ${JSON.stringify(result)}`);
  if (!result.ok) return;
  for (const ev of result.events) {
    await insertEventRow(world, SOP_SESSION_ID, {
      id: ev.id,
      sequence: ev.sequence,
      kind: ev.kind,
      actor: ev.actor,
      payload: ev.payload,
      createdAt: ev.createdAt,
    });
  }
}

When(
  'the resulting axiom-mark proposal is committed and the solo projection is replayed',
  async function (this: AConversaWorld) {
    await appendValidatedEvents(this);
    // Axiom-mark is structural — proposal-keyed commit.
    const projection = await projectSop(this);
    const commit: CommitAction = {
      kind: 'commit',
      target: 'proposal',
      requester: SOP_MODERATOR_ID,
      sessionId: SOP_SESSION_ID,
      eventId: SOP_COMMIT_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOP_MODERATOR_ID,
      createdAt: tsAt(30),
      proposalEventId: SOP_MOD_AXIOM_EVENT_ID,
      committedAt: tsAt(30),
    };
    const result = validateAction(projection, commit);
    assert.ok(result.ok, `expected commit Valid, got ${JSON.stringify(result)}`);
    if (!result.ok) return;
    for (const ev of result.events) {
      await insertEventRow(this, SOP_SESSION_ID, {
        id: ev.id,
        sequence: ev.sequence,
        kind: ev.kind,
        actor: ev.actor,
        payload: ev.payload,
        createdAt: ev.createdAt,
      });
    }
    this.scratch['sopProjection'] = await projectSop(this);
  },
);

When(
  'the resulting set-node-substance proposal is committed and the solo projection is replayed',
  async function (this: AConversaWorld) {
    await appendValidatedEvents(this);
    // Substance is facet-keyed — facet-keyed commit against the
    // node's `substance` facet.
    const projection = await projectSop(this);
    const commit: CommitAction = {
      kind: 'commit',
      target: 'facet',
      requester: SOP_MODERATOR_ID,
      sessionId: SOP_SESSION_ID,
      eventId: SOP_COMMIT_EVENT_ID,
      sequence: nextSequence(projection),
      actor: SOP_MODERATOR_ID,
      createdAt: tsAt(30),
      entityKind: 'node',
      entityId: SOP_NODE_ID,
      facet: 'substance',
      committedAt: tsAt(30),
    };
    const result = validateAction(projection, commit);
    assert.ok(result.ok, `expected commit Valid, got ${JSON.stringify(result)}`);
    if (!result.ok) return;
    for (const ev of result.events) {
      await insertEventRow(this, SOP_SESSION_ID, {
        id: ev.id,
        sequence: ev.sequence,
        kind: ev.kind,
        actor: ev.actor,
        payload: ev.payload,
        createdAt: ev.createdAt,
      });
    }
    this.scratch['sopProjection'] = await projectSop(this);
  },
);

// ---------------------------------------------------------------
// Then steps.
// ---------------------------------------------------------------

Then(
  'the committed projection records an axiom-mark on the node keyed by the moderator',
  function (this: AConversaWorld) {
    const projection = this.scratch['sopProjection'] as Projection;
    const node = projection.getNode(SOP_NODE_ID);
    assert.ok(node, 'expected the node to be present on the projection');
    assert.equal(
      node.axiomMarks.has(SOP_MODERATOR_ID),
      true,
      'expected an axiom-mark keyed by the moderator',
    );
  },
);

Then(
  /^the node's substance facet derives status "([^"]+)" with value "([^"]+)"$/,
  function (this: AConversaWorld, expectedStatus: string, expectedValue: string) {
    const projection = this.scratch['sopProjection'] as Projection;
    const status = deriveFacetStatus(projection, 'node', SOP_NODE_ID, 'substance');
    assert.equal(status, expectedStatus);
    const node = projection.getNode(SOP_NODE_ID);
    assert.ok(node, 'expected the node to be present on the projection');
    assert.equal(node.substanceFacet.value, expectedValue);
  },
);
