// Tests for `derivePerProposalFacets` — the pure selector behind the
// right-sidebar's per-proposal facet breakdown.
//
// Refinement: tasks/refinements/moderator-ui/mod_per_facet_breakdown.md
//
// Per ADR 0022 these are committed Vitest cases. They pin the selector
// contract enumerated in the refinement's Acceptance criteria:
//
//   (a) Each of the four facet-targeting sub-kinds emits one entry
//       with the expected `facet` value
//       (classify-node → classification; set-node-substance → substance;
//       set-edge-substance → substance; edit-wording → wording).
//   (b) Each of the seven structural sub-kinds emits one entry with
//       `facet: 'proposal'`.
//   (c) Merged `facetStatusIndex` value is returned when present for
//       the facet (per `part_migrate_to_pending_proposal_facet_status`
//       D2 — the three-tier server precedence collapsed to two tiers).
//   (d) Default-to-`'proposed'` when the merged index does NOT carry
//       the facet.
//   (e) Default-to-`'proposed'` when neither surface carries the facet.
//   (f) The function is pure (two calls with the same inputs return
//       deep-equal outputs).
//   (g) The `labelKey` field is the canonical `methodology.facet.<facet>`
//       form for both real facets and the synthetic `'proposal'` entry.

import { describe, expect, it } from 'vitest';
import type { ProposalPayload } from '@a-conversa/shared-types';

import {
  deriveAllAgree,
  deriveCurrentParticipants,
  deriveSessionSolo,
  derivePerProposalFacets,
  type ProposalFacetEntry,
} from './proposalFacets';
import {
  EMPTY_VOTES,
  type FacetName,
  type FacetStatus,
  type FacetStatusIndex,
  type Vote,
  type VotesByFacetIndex,
} from '@a-conversa/shell';
import type { Event } from '@a-conversa/shared-types';

const NODE_X = '00000000-0000-4000-8000-00000000000a';
const NODE_Y = '00000000-0000-4000-8000-00000000000b';
const EDGE_E = '00000000-0000-4000-8000-00000000000e';
const PARTICIPANT_A = '00000000-0000-4000-8000-0000000000c1';
const PARTICIPANT_B = '00000000-0000-4000-8000-0000000000c2';
const PARTICIPANT_C = '00000000-0000-4000-8000-0000000000c3';

const EMPTY_VOTES_INDEX: VotesByFacetIndex = new Map();

function votesIndexWith(
  entityId: string,
  facet: FacetName,
  votes: readonly Vote[],
): VotesByFacetIndex {
  return new Map([[entityId, new Map([[facet, votes]])]]);
}

const EMPTY_INDEX: FacetStatusIndex = {
  nodes: new Map(),
  edges: new Map(),
  annotations: new Map(),
};

function indexWith(
  entityKind: 'node' | 'edge',
  entityId: string,
  facet: FacetName,
  status: FacetStatus,
): FacetStatusIndex {
  const inner: Partial<Record<FacetName, FacetStatus>> = { [facet]: status };
  if (entityKind === 'node') {
    return {
      nodes: new Map([[entityId, inner]]),
      edges: new Map(),
      annotations: new Map(),
    };
  }
  return {
    nodes: new Map(),
    edges: new Map([[entityId, inner]]),
    annotations: new Map(),
  };
}

describe('derivePerProposalFacets — facet-targeting sub-kinds emit the expected facet entry', () => {
  it('classify-node → one entry { facet: "classification" }', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out).toHaveLength(1);
    expect(out[0]?.facet).toBe('classification');
    expect(out[0]?.labelKey).toBe('methodology.facet.classification');
  });

  it('set-node-substance → one entry { facet: "substance" }', () => {
    const proposal: ProposalPayload = {
      kind: 'set-node-substance',
      node_id: NODE_X,
      value: 'agreed',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out).toHaveLength(1);
    expect(out[0]?.facet).toBe('substance');
    expect(out[0]?.labelKey).toBe('methodology.facet.substance');
  });

  it('set-edge-substance → one entry { facet: "substance" }', () => {
    const proposal: ProposalPayload = {
      kind: 'set-edge-substance',
      edge_id: EDGE_E,
      value: 'agreed',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out).toHaveLength(1);
    expect(out[0]?.facet).toBe('substance');
    expect(out[0]?.labelKey).toBe('methodology.facet.substance');
  });

  it('edit-wording (reword) → one entry { facet: "wording" }', () => {
    const proposal: ProposalPayload = {
      kind: 'edit-wording',
      edit_kind: 'reword',
      node_id: NODE_X,
      new_wording: 'updated wording',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out).toHaveLength(1);
    expect(out[0]?.facet).toBe('wording');
    expect(out[0]?.labelKey).toBe('methodology.facet.wording');
  });

  it('edit-wording (restructure) → one entry { facet: "wording" }', () => {
    const proposal: ProposalPayload = {
      kind: 'edit-wording',
      edit_kind: 'restructure',
      node_id: NODE_X,
      new_wording: 'rebuilt wording',
      new_node_id: NODE_Y,
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out).toHaveLength(1);
    expect(out[0]?.facet).toBe('wording');
  });
});

describe('derivePerProposalFacets — structural sub-kinds emit one synthetic "proposal" entry', () => {
  // Per `mod_per_component_decompose_sidebar_breakdown` Decision §7: the
  // structural-synthetic group narrows to the five non-componented
  // sub-kinds (`axiom-mark`, `meta-move`, `break-edge`, `amend-node`,
  // `annotate`). `decompose` + `interpretive-split` now fan out per-
  // component classification chips covered by the sibling describe
  // below.
  const cases: { name: string; payload: ProposalPayload }[] = [
    {
      name: 'axiom-mark',
      payload: { kind: 'axiom-mark', node_id: NODE_X, participant: PARTICIPANT_A },
    },
    {
      name: 'meta-move',
      payload: {
        kind: 'meta-move',
        meta_kind: 'reframe',
        content: 'reframing',
        target_kind: 'node',
        target_id: NODE_X,
      },
    },
    {
      name: 'break-edge',
      payload: { kind: 'break-edge', edge_id: EDGE_E },
    },
    {
      name: 'amend-node',
      payload: { kind: 'amend-node', node_id: NODE_X, new_content: 'amended' },
    },
    {
      name: 'annotate',
      payload: {
        kind: 'annotate',
        target_kind: 'node',
        target_id: NODE_X,
        annotation_kind: 'note',
        content: 'a clarifying note',
      },
    },
  ];

  for (const { name, payload } of cases) {
    it(`${name} → one entry { facet: "proposal", labelKey: "methodology.facet.proposal" }`, () => {
      const out = derivePerProposalFacets(payload, EMPTY_INDEX);
      expect(out).toHaveLength(1);
      expect(out[0]?.facet).toBe('proposal');
      expect(out[0]?.labelKey).toBe('methodology.facet.proposal');
    });
  }
});

// -- Per-component fan-out (`mod_per_component_decompose_sidebar_breakdown`)
//
// `decompose` + `interpretive-split` payloads carry a per-component list;
// the server emits one `proposal-status` envelope per component keyed by
// `(node, component.node_id, 'classification')`. The selector now fans
// out one `'classification'` entry per component, each resolving status
// against the merged index by the component's `node_id`. The `votes`
// field stays the shared proposal-arm bucket (Decision §3).

const COMPONENT_1 = '00000000-0000-4000-8000-00000000f001';
const COMPONENT_2 = '00000000-0000-4000-8000-00000000f002';
const COMPONENT_3 = '00000000-0000-4000-8000-00000000f003';
const PROPOSAL_DECOMPOSE = '00000000-0000-4000-8000-00000000d010';

describe('derivePerProposalFacets — per-component fan-out (decompose + interpretive-split)', () => {
  it('(m) decompose with 2 components, both cells absent → 2 entries, each facet="classification", both status="proposed", labelKey="methodology.facet.classification"', () => {
    const proposal: ProposalPayload = {
      kind: 'decompose',
      parent_node_id: NODE_X,
      components: [
        { wording: 'first', classification: 'fact', node_id: COMPONENT_1 },
        { wording: 'second', classification: 'fact', node_id: COMPONENT_2 },
      ],
    };
    const out = derivePerProposalFacets(
      proposal,
      EMPTY_INDEX,
      EMPTY_VOTES_INDEX,
      PROPOSAL_DECOMPOSE,
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.facet).toBe('classification');
    expect(out[1]?.facet).toBe('classification');
    expect(out[0]?.status).toBe('proposed');
    expect(out[1]?.status).toBe('proposed');
    expect(out[0]?.labelKey).toBe('methodology.facet.classification');
    expect(out[1]?.labelKey).toBe('methodology.facet.classification');
  });

  it('(n) decompose with 2 components, one cell carries "committed" → 2 entries in payload order; statuses ["proposed", "committed"] (NOT sorted by status)', () => {
    const proposal: ProposalPayload = {
      kind: 'decompose',
      parent_node_id: NODE_X,
      components: [
        { wording: 'first', classification: 'fact', node_id: COMPONENT_1 },
        { wording: 'second', classification: 'fact', node_id: COMPONENT_2 },
      ],
    };
    // Only COMPONENT_2 has a cell, and it's `'committed'`. COMPONENT_1
    // falls back to the default `'proposed'`. Payload order is C1 then
    // C2, so the entries surface as `['proposed', 'committed']` — NOT
    // sorted by status.
    const index: FacetStatusIndex = {
      nodes: new Map([[COMPONENT_2, { classification: 'committed' }]]),
      edges: new Map(),
      annotations: new Map(),
    };
    const out = derivePerProposalFacets(proposal, index, EMPTY_VOTES_INDEX, PROPOSAL_DECOMPOSE);
    expect(out).toHaveLength(2);
    expect(out[0]?.status).toBe('proposed');
    expect(out[1]?.status).toBe('committed');
    expect(out[0]?.facet).toBe('classification');
    expect(out[1]?.facet).toBe('classification');
  });

  it('(o) interpretive-split with 3 readings → 3 entries, each facet="classification", each status resolved against facetStatusIndex.nodes', () => {
    const proposal: ProposalPayload = {
      kind: 'interpretive-split',
      parent_node_id: NODE_X,
      readings: [
        { wording: 'reading 1', classification: 'value', node_id: COMPONENT_1 },
        { wording: 'reading 2', classification: 'value', node_id: COMPONENT_2 },
        { wording: 'reading 3', classification: 'value', node_id: COMPONENT_3 },
      ],
    };
    const index: FacetStatusIndex = {
      nodes: new Map([
        [COMPONENT_1, { classification: 'agreed' }],
        [COMPONENT_3, { classification: 'disputed' }],
      ]),
      edges: new Map(),
      annotations: new Map(),
    };
    const out = derivePerProposalFacets(proposal, index, EMPTY_VOTES_INDEX, PROPOSAL_DECOMPOSE);
    expect(out).toHaveLength(3);
    expect(out[0]?.facet).toBe('classification');
    expect(out[1]?.facet).toBe('classification');
    expect(out[2]?.facet).toBe('classification');
    expect(out[0]?.status).toBe('agreed');
    expect(out[1]?.status).toBe('proposed');
    expect(out[2]?.status).toBe('disputed');
  });

  it('per-component entries share the proposal-arm votes bucket from votesByProposalIndex.get(proposalEventId)', () => {
    // Decision §3: per-component chips share one `votes` array (by
    // reference) sourced from the same `votesByProposalIndex` bucket the
    // synthetic-`'proposal'` arm uses. The commit-gate predicate counts
    // the bucket once per proposal regardless of chip count.
    const proposal: ProposalPayload = {
      kind: 'decompose',
      parent_node_id: NODE_X,
      components: [
        { wording: 'first', classification: 'fact', node_id: COMPONENT_1 },
        { wording: 'second', classification: 'fact', node_id: COMPONENT_2 },
      ],
    };
    const votes: readonly Vote[] = [
      { participantId: PARTICIPANT_A, choice: 'agree' },
      { participantId: PARTICIPANT_B, choice: 'agree' },
    ];
    const votesByProposal: ReadonlyMap<string, readonly Vote[]> = new Map([
      [PROPOSAL_DECOMPOSE, votes],
    ]);
    const out = derivePerProposalFacets(
      proposal,
      EMPTY_INDEX,
      EMPTY_VOTES_INDEX,
      PROPOSAL_DECOMPOSE,
      votesByProposal,
    );
    expect(out).toHaveLength(2);
    // Both per-component chips share the SAME `votes` reference (the
    // proposal-arm bucket).
    expect(out[0]?.votes).toBe(votes);
    expect(out[1]?.votes).toBe(votes);
  });
});

describe('derivePerProposalFacets — status precedence: merged-index → default', () => {
  // Per `tasks/refinements/participant-ui/part_migrate_to_pending_proposal_facet_status.md`
  // D2 — the pane now passes a `FacetStatusIndex` that already merges
  // broadcast-derived and events-derived sources with broadcast winning
  // per cell. The three-tier precedence collapses to two tiers.
  const classifyNode: ProposalPayload = {
    kind: 'classify-node',
    node_id: NODE_X,
    classification: 'fact',
  };

  it('returns the merged-index value when present for the facet', () => {
    const index = indexWith('node', NODE_X, 'classification', 'agreed');
    const out = derivePerProposalFacets(classifyNode, index);
    expect(out[0]?.status).toBe('agreed');
  });

  it('default-to-"proposed" when the merged index does not carry the facet', () => {
    const out = derivePerProposalFacets(classifyNode, EMPTY_INDEX);
    expect(out[0]?.status).toBe('proposed');
  });

  it('structural sub-kind defaults to "proposed" with an empty merged index', () => {
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: NODE_X,
      participant: PARTICIPANT_A,
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out[0]?.status).toBe('proposed');
  });
});

describe('derivePerProposalFacets — purity', () => {
  it('two calls with the same inputs return deep-equal outputs', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const index = indexWith('node', NODE_X, 'classification', 'disputed');
    const a = derivePerProposalFacets(proposal, index);
    const b = derivePerProposalFacets(proposal, index);
    expect(a).toEqual(b);
  });

  it('does not mutate its inputs', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const index = indexWith('node', NODE_X, 'classification', 'disputed');
    derivePerProposalFacets(proposal, index);
    // The index's inner maps stay the same shape (no spurious entries).
    expect(index.nodes.get(NODE_X)).toEqual({ classification: 'disputed' });
  });
});

describe('derivePerProposalFacets — entity-kind isolation for substance', () => {
  it('a set-node-substance proposal does not pick up a same-id edge substance status from the mirror', () => {
    // Same entity id collision (extremely unlikely in practice — node
    // ids and edge ids share the UUID namespace) — the selector
    // disambiguates via entityKind.
    const indexWithEdge = indexWith('edge', NODE_X, 'substance', 'agreed');
    const proposal: ProposalPayload = {
      kind: 'set-node-substance',
      node_id: NODE_X,
      value: 'disputed',
    };
    const out = derivePerProposalFacets(proposal, indexWithEdge);
    // The node side of the mirror has no entry, so the default applies.
    expect(out[0]?.status).toBe('proposed');
  });

  it('a set-edge-substance proposal picks up the edge mirror entry', () => {
    const indexWithEdge = indexWith('edge', EDGE_E, 'substance', 'agreed');
    const proposal: ProposalPayload = {
      kind: 'set-edge-substance',
      edge_id: EDGE_E,
      value: 'agreed',
    };
    const out = derivePerProposalFacets(proposal, indexWithEdge);
    expect(out[0]?.status).toBe('agreed');
  });
});

// Refinement: tasks/refinements/moderator-ui/mod_vote_indicators_in_sidebar.md
//
// The selector grows a fourth `votesByFacetIndex` parameter and a fourth
// `votes: readonly Vote[]` field on each `ProposalFacetEntry`. These
// cases pin the contract enumerated in the refinement's Acceptance
// criteria:
//   - (a) each facet-targeting sub-kind's `votes` field defaults to
//     `EMPTY_VOTES` when the index is empty;
//   - (b) when the index carries a vote for the (entityId, facet) pair,
//     the field surfaces it;
//   - (c) the structural `'proposal'` synthetic entry always emits
//     `EMPTY_VOTES` regardless of the index;
//   - (d) `set-edge-substance` resolves votes from the same index keyed
//     by `edge_id` (Decision §4);
//   - (e) the selector remains pure (two calls with the same args
//     return deep-equal outputs);
//   - (f) two participants on the same facet surface in arrival order.
describe('derivePerProposalFacets — per-participant votes field', () => {
  it('defaults to EMPTY_VOTES when the index is empty (classify-node)', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, EMPTY_VOTES_INDEX);
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });

  it('defaults to EMPTY_VOTES when the index argument is omitted (back-compat)', () => {
    // Older callers that pre-date the sidebar indicator task pass three
    // arguments; the new parameter has a default of an empty map, so
    // the `votes` field still resolves to the shared `EMPTY_VOTES`
    // reference.
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX);
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });

  it('surfaces the matching (nodeId, facet) bucket for classify-node', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const votes: readonly Vote[] = [{ participantId: PARTICIPANT_A, choice: 'agree' }];
    const index = votesIndexWith(NODE_X, 'classification', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes).toEqual(votes);
  });

  it('surfaces the matching (nodeId, facet) bucket for set-node-substance', () => {
    const proposal: ProposalPayload = {
      kind: 'set-node-substance',
      node_id: NODE_X,
      value: 'agreed',
    };
    const votes: readonly Vote[] = [{ participantId: PARTICIPANT_A, choice: 'dispute' }];
    const index = votesIndexWith(NODE_X, 'substance', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes).toEqual(votes);
  });

  it('surfaces the matching (nodeId, facet) bucket for edit-wording', () => {
    const proposal: ProposalPayload = {
      kind: 'edit-wording',
      edit_kind: 'reword',
      node_id: NODE_X,
      new_wording: 'updated',
    };
    const votes: readonly Vote[] = [{ participantId: PARTICIPANT_A, choice: 'dispute' }];
    const index = votesIndexWith(NODE_X, 'wording', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes).toEqual(votes);
  });

  it('surfaces the matching (edgeId, facet) bucket for set-edge-substance', () => {
    // Decision §4 — the index is keyed by `entityId` (node UUID OR edge
    // UUID — disjoint keyspaces). The set-edge-substance selector
    // resolves its target to `entityId = edge_id`, then reads the same
    // map. The projection extension and the selector extension agree on
    // the keying scheme; this case is the round-trip cover.
    const proposal: ProposalPayload = {
      kind: 'set-edge-substance',
      edge_id: EDGE_E,
      value: 'agreed',
    };
    const votes: readonly Vote[] = [
      { participantId: PARTICIPANT_A, choice: 'agree' },
      { participantId: PARTICIPANT_B, choice: 'dispute' },
    ];
    const index = votesIndexWith(EDGE_E, 'substance', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes).toEqual(votes);
  });

  it('preserves arrival order across multiple participants', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const votes: readonly Vote[] = [
      { participantId: PARTICIPANT_A, choice: 'agree' },
      { participantId: PARTICIPANT_B, choice: 'dispute' },
      { participantId: PARTICIPANT_C, choice: 'agree' },
    ];
    const index = votesIndexWith(NODE_X, 'classification', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes.map((v) => v.participantId)).toEqual([
      PARTICIPANT_A,
      PARTICIPANT_B,
      PARTICIPANT_C,
    ]);
  });

  it('an index entry for a different facet on the same entity is not picked up', () => {
    // classify-node targets `classification`; the index carries a vote
    // for the same node's `substance` facet — they don't cross.
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const votes: readonly Vote[] = [{ participantId: PARTICIPANT_A, choice: 'agree' }];
    const index = votesIndexWith(NODE_X, 'substance', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });

  it('structural sub-kind always emits EMPTY_VOTES regardless of the index', () => {
    // Decision §5 — structural proposals don't carry per-(entity, facet)
    // votes today; the synthetic `'proposal'` lifecycle chip's `votes`
    // field is always the shared empty reference.
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: NODE_X,
      participant: PARTICIPANT_A,
    };
    // Even if the index happened to carry an entry under the node id
    // (it shouldn't — `projectVotesByFacet` doesn't bucket axiom-mark
    // proposals — but a defensive test for the synthetic entry's
    // contract), the selector still returns EMPTY_VOTES.
    const votes: readonly Vote[] = [{ participantId: PARTICIPANT_A, choice: 'agree' }];
    const index = votesIndexWith(NODE_X, 'classification', votes);
    const out = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(out[0]?.facet).toBe('proposal');
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });

  it('purity — two calls with the same args return deep-equal outputs (votes too)', () => {
    const proposal: ProposalPayload = {
      kind: 'classify-node',
      node_id: NODE_X,
      classification: 'fact',
    };
    const votes: readonly Vote[] = [
      { participantId: PARTICIPANT_A, choice: 'agree' },
      { participantId: PARTICIPANT_B, choice: 'dispute' },
    ];
    const index = votesIndexWith(NODE_X, 'classification', votes);
    const a = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    const b = derivePerProposalFacets(proposal, EMPTY_INDEX, index);
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------------
// `deriveCurrentParticipants` tests
//
// Refinement: tasks/refinements/moderator-ui/mod_commit_button.md
// Acceptance criterion 5.1, 5.2: excludes moderator role; excludes left
// participants. Pure; same `events`-keyed cadence as the other
// pane-level memos.
// ---------------------------------------------------------------------

const MODERATOR_ID = '00000000-0000-4000-8000-0000000000a0';
const DEBATER_A_ID = '00000000-0000-4000-8000-0000000000a1';
const DEBATER_B_ID = '00000000-0000-4000-8000-0000000000a2';
const SESSION_ID = '00000000-0000-4000-8000-0000000000aa';

function joinedEvent(
  seq: number,
  userId: string,
  role: 'moderator' | 'debater-A' | 'debater-B',
): Event {
  return {
    id: `00000000-0000-4000-8000-${(seq + 0x1000).toString(16).padStart(12, '0')}`,
    sessionId: SESSION_ID,
    sequence: seq,
    kind: 'participant-joined',
    actor: userId,
    payload: {
      user_id: userId,
      role,
      screen_name: `User-${role}`,
      joined_at: '2026-05-16T00:00:00.000Z',
    },
    createdAt: '2026-05-16T00:00:00.000Z',
  };
}

function leftEvent(seq: number, userId: string): Event {
  return {
    id: `00000000-0000-4000-8000-${(seq + 0x2000).toString(16).padStart(12, '0')}`,
    sessionId: SESSION_ID,
    sequence: seq,
    kind: 'participant-left',
    actor: userId,
    payload: {
      user_id: userId,
      left_at: '2026-05-16T00:05:00.000Z',
    },
    createdAt: '2026-05-16T00:05:00.000Z',
  };
}

function sessionCreatedEvent(seq: number, solo: boolean): Event {
  return {
    id: `00000000-0000-4000-8000-${(seq + 0x3000).toString(16).padStart(12, '0')}`,
    sessionId: SESSION_ID,
    sequence: seq,
    kind: 'session-created',
    actor: MODERATOR_ID,
    payload: {
      host_user_id: MODERATOR_ID,
      privacy: 'private',
      solo,
      topic: 'Test topic',
      created_at: '2026-05-16T00:00:00.000Z',
    },
    createdAt: '2026-05-16T00:00:00.000Z',
  };
}

describe('deriveCurrentParticipants — current non-moderator participants only', () => {
  it('excludes the moderator role', () => {
    const events: Event[] = [
      joinedEvent(1, MODERATOR_ID, 'moderator'),
      joinedEvent(2, DEBATER_A_ID, 'debater-A'),
      joinedEvent(3, DEBATER_B_ID, 'debater-B'),
    ];
    const out = deriveCurrentParticipants(events);
    expect(out.has(MODERATOR_ID)).toBe(false);
    expect(out.has(DEBATER_A_ID)).toBe(true);
    expect(out.has(DEBATER_B_ID)).toBe(true);
    expect(out.size).toBe(2);
  });

  it('excludes participants who emitted participant-left after participant-joined', () => {
    const events: Event[] = [
      joinedEvent(1, DEBATER_A_ID, 'debater-A'),
      joinedEvent(2, DEBATER_B_ID, 'debater-B'),
      leftEvent(3, DEBATER_A_ID),
    ];
    const out = deriveCurrentParticipants(events);
    expect(out.has(DEBATER_A_ID)).toBe(false);
    expect(out.has(DEBATER_B_ID)).toBe(true);
    expect(out.size).toBe(1);
  });

  it('re-adds a participant who left and then rejoined', () => {
    const events: Event[] = [
      joinedEvent(1, DEBATER_A_ID, 'debater-A'),
      leftEvent(2, DEBATER_A_ID),
      joinedEvent(3, DEBATER_A_ID, 'debater-A'),
    ];
    const out = deriveCurrentParticipants(events);
    expect(out.has(DEBATER_A_ID)).toBe(true);
  });

  it('empty event log → empty set', () => {
    const out = deriveCurrentParticipants([]);
    expect(out.size).toBe(0);
  });

  it('purity — two calls with the same input return a set with the same membership', () => {
    const events: Event[] = [
      joinedEvent(1, DEBATER_A_ID, 'debater-A'),
      joinedEvent(2, DEBATER_B_ID, 'debater-B'),
    ];
    const a = deriveCurrentParticipants(events);
    const b = deriveCurrentParticipants(events);
    expect([...a].sort()).toEqual([...b].sort());
  });
});

// ---------------------------------------------------------------------
// `deriveAllAgree` tests
//
// Refinement: tasks/refinements/moderator-ui/mod_commit_button.md
// Acceptance criteria 5.3–5.7. The predicate mirrors the engine's
// `commitHandler` rule 4 (unanimous agree across current participants
// for facet-targeting sub-kinds; structural sub-kinds rejected with
// `structural-sub-kind-not-supported`).
// ---------------------------------------------------------------------

/**
 * Build a facet entry for testing the commit-gate predicate. The
 * `facet` defaults to `'classification'` (a real facet); structural
 * sub-kinds set `facet: 'proposal'`.
 */
function makeEntry(
  votes: readonly Vote[],
  overrides: Partial<ProposalFacetEntry> = {},
): ProposalFacetEntry {
  return {
    facet: 'classification',
    status: 'proposed',
    labelKey: 'methodology.facet.classification',
    votes,
    ...overrides,
  };
}

describe('deriveAllAgree — unanimous agree across current non-moderator participants', () => {
  it('returns { ok: true } when every entry has every participant voting agree', () => {
    const entry = makeEntry([
      { participantId: DEBATER_A_ID, choice: 'agree' },
      { participantId: DEBATER_B_ID, choice: 'agree' },
    ]);
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out.ok).toBe(true);
  });

  it('returns { ok: false, reason: participants-not-voted } when a participant has no vote on one facet', () => {
    const entry = makeEntry([{ participantId: DEBATER_A_ID, choice: 'agree' }]);
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });

  it('returns { ok: false, reason: participants-disagree } when a participant voted dispute', () => {
    const entry = makeEntry([
      { participantId: DEBATER_A_ID, choice: 'agree' },
      { participantId: DEBATER_B_ID, choice: 'dispute' },
    ]);
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'participants-disagree' });
  });

  // The legacy "participant voted withdraw blocks commit" case was
  // deleted by `pf_unit_test_audit`: per ADR 0030 §3 +
  // `pf_facet_keyed_vote_payload` the wire `vote.choice` enum collapsed
  // to `'agree' | 'dispute'`; withdrawal is its own first-class event
  // kind (`withdraw-agreement`). The `'dispute'` case above is the
  // load-bearing pin for the not-agree → participants-disagree path.

  it('returns { ok: false, reason: proposal-meta-disagreement } when any entry status is meta-disagreement', () => {
    const entry = makeEntry(
      [
        { participantId: DEBATER_A_ID, choice: 'agree' },
        { participantId: DEBATER_B_ID, choice: 'agree' },
      ],
      { status: 'meta-disagreement' },
    );
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'proposal-meta-disagreement' });
  });

  it('returns { ok: false, reason: participants-not-voted } for an empty synthetic proposal facet (no per-proposal votes threaded)', () => {
    // Per commit `421353f` the server's commit handler accepts every
    // structural sub-kind via `checkUnanimousAgreeStructural` — the
    // synthetic `'proposal'` facet entry is no longer auto-blocked.
    // With no votes threaded through (legacy caller / pre-projection
    // index), the predicate falls through to the standard
    // `participants-not-voted` branch.
    const entry = makeEntry([], { facet: 'proposal', labelKey: 'methodology.facet.proposal' });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });

  it('returns { ok: true } for a structural "proposal" facet when both debaters voted agree', () => {
    // The server-side `checkUnanimousAgreeStructural` walks the pending
    // proposal's `perParticipantVotes` map; the client mirrors that
    // walk via the synthetic `'proposal'` entry's `votes` field
    // (populated by `derivePerProposalFacets`'s `votesByProposalIndex`
    // argument). Unanimous agree → gate opens.
    const entry = makeEntry(
      [
        { participantId: DEBATER_A_ID, choice: 'agree' },
        { participantId: DEBATER_B_ID, choice: 'agree' },
      ],
      { facet: 'proposal', labelKey: 'methodology.facet.proposal' },
    );
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out.ok).toBe(true);
  });

  it('returns { ok: false, reason: participants-disagree } for a structural "proposal" with one dispute', () => {
    const entry = makeEntry(
      [
        { participantId: DEBATER_A_ID, choice: 'agree' },
        { participantId: DEBATER_B_ID, choice: 'dispute' },
      ],
      { facet: 'proposal', labelKey: 'methodology.facet.proposal' },
    );
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'participants-disagree' });
  });

  it('returns { ok: false, reason: no-current-participants } when the participant set is empty', () => {
    const entry = makeEntry([]);
    const out = deriveAllAgree([entry], new Set());
    expect(out).toEqual({ ok: false, reason: 'no-current-participants' });
  });

  it('ignores votes from non-current participants (e.g., a participant who left)', () => {
    const entry = makeEntry([
      { participantId: DEBATER_A_ID, choice: 'agree' },
      // DEBATER_B left — their stale vote should not gate the result.
      { participantId: DEBATER_B_ID, choice: 'dispute' },
    ]);
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID]));
    expect(out.ok).toBe(true);
  });

  it('meta-disagreement takes priority over participants-not-voted', () => {
    const entry = makeEntry([], { status: 'meta-disagreement' });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID]));
    expect(out).toEqual({ ok: false, reason: 'proposal-meta-disagreement' });
  });

  it('multi-entry — one entry blocks even when other entries are agree', () => {
    const ok = makeEntry([
      { participantId: DEBATER_A_ID, choice: 'agree' },
      { participantId: DEBATER_B_ID, choice: 'agree' },
    ]);
    const blocked = makeEntry([{ participantId: DEBATER_A_ID, choice: 'agree' }], {
      facet: 'substance',
      labelKey: 'methodology.facet.substance',
    });
    const out = deriveAllAgree([ok, blocked], new Set([DEBATER_A_ID, DEBATER_B_ID]));
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });
});

// ---------------------------------------------------------------------
// `deriveAllAgree` — axiom-mark exclusion. Per docs/methodology.md
// § "Axioms / terminal values": the participant whose bedrock is being
// declared is the proposer; their proposal IS the declaration. The
// server's `checkUnanimousAgreeStructural` excludes them from the
// required-voters set (per commit `421353f`). The client predicate
// mirrors that exclusion when the caller passes the proposal payload.
// ---------------------------------------------------------------------

describe('deriveAllAgree — axiom-mark exclusion', () => {
  it('opens the gate when DEBATER_B voted agree on DEBATER_A’s axiom-mark proposal (A is excluded)', () => {
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: '00000000-0000-4000-8000-00000000aaaa',
      participant: DEBATER_A_ID,
    };
    // The synthetic `'proposal'` entry carries only B's vote — A is
    // the declared participant and doesn't vote on their own
    // declaration.
    const entry = makeEntry([{ participantId: DEBATER_B_ID, choice: 'agree' }], {
      facet: 'proposal',
      labelKey: 'methodology.facet.proposal',
    });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]), proposal);
    expect(out.ok).toBe(true);
  });

  it('still requires the other debaters to vote — missing B’s vote blocks', () => {
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: '00000000-0000-4000-8000-00000000aaaa',
      participant: DEBATER_A_ID,
    };
    const entry = makeEntry([], {
      facet: 'proposal',
      labelKey: 'methodology.facet.proposal',
    });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]), proposal);
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });

  it('ignores A’s vote on their own axiom-mark proposal (the excluded participant doesn’t gate or block)', () => {
    // Defensive — if A somehow voted dispute on their own axiom-mark
    // (out-of-band; the participant UI suppresses the row, but a
    // sibling caller may inject one), the predicate still ignores it
    // because A is the excluded participant.
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: '00000000-0000-4000-8000-00000000aaaa',
      participant: DEBATER_A_ID,
    };
    const entry = makeEntry(
      [
        { participantId: DEBATER_A_ID, choice: 'dispute' },
        { participantId: DEBATER_B_ID, choice: 'agree' },
      ],
      { facet: 'proposal', labelKey: 'methodology.facet.proposal' },
    );
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]), proposal);
    expect(out.ok).toBe(true);
  });

  it('returns no-current-participants when the axiom-mark exclusion drains the required set', () => {
    // Lone-debater session — A is the declared participant; excluding
    // A leaves no required voters. Surface the typed signal rather
    // than open the gate against a vacuum.
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: '00000000-0000-4000-8000-00000000aaaa',
      participant: DEBATER_A_ID,
    };
    const entry = makeEntry([], {
      facet: 'proposal',
      labelKey: 'methodology.facet.proposal',
    });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID]), proposal);
    expect(out).toEqual({ ok: false, reason: 'no-current-participants' });
  });

  it('non-axiom-mark structural sub-kinds do not apply the exclusion', () => {
    // `decompose` is a structural sub-kind that DOES require every
    // current debater (including the proposer) to vote. Confirm the
    // exclusion is axiom-mark-specific.
    const proposal: ProposalPayload = {
      kind: 'decompose',
      parent_node_id: NODE_X,
      components: [
        {
          wording: 'first',
          classification: 'fact',
          node_id: '00000000-0000-4000-8000-00000000f041',
        },
        {
          wording: 'second',
          classification: 'fact',
          node_id: '00000000-0000-4000-8000-00000000f042',
        },
      ],
    };
    // Only B voted — A is required (not excluded) → block on missing.
    const entry = makeEntry([{ participantId: DEBATER_B_ID, choice: 'agree' }], {
      facet: 'proposal',
      labelKey: 'methodology.facet.proposal',
    });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID, DEBATER_B_ID]), proposal);
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });
});

// ---------------------------------------------------------------------
// `deriveAllAgree` — solo corollary. Per ADR 0049 / `sp_agreement_satisfied`
// a solo-prep session's empty non-moderator set is vacuously satisfied, so a
// structural (or facet) proposal commits from the lone operator alone —
// mirroring the server's `checkUnanimousAgreeStructural` solo short-circuit
// and the facet-status Rule 7 solo arm. The on-card facet affordances already
// reach this via the facet-status projection; this arm makes the structural
// pending-proposal commit gate agree with them for solo.
// ---------------------------------------------------------------------

describe('deriveAllAgree — solo corollary', () => {
  it('opens the gate for a solo session with an empty participant set (structural proposal)', () => {
    const entry = makeEntry([], { facet: 'proposal', labelKey: 'methodology.facet.proposal' });
    const out = deriveAllAgree([entry], new Set(), undefined, true);
    expect(out).toEqual({ ok: true });
  });

  it('opens the gate for a solo axiom-mark with an empty participant set (mirrors the server pre-exclusion short-circuit)', () => {
    const proposal: ProposalPayload = {
      kind: 'axiom-mark',
      node_id: '00000000-0000-4000-8000-00000000aaaa',
      participant: MODERATOR_ID,
    };
    const entry = makeEntry([], { facet: 'proposal', labelKey: 'methodology.facet.proposal' });
    const out = deriveAllAgree([entry], new Set(), proposal, true);
    expect(out).toEqual({ ok: true });
  });

  it('still blocks an empty participant set in a NON-solo session (incomplete setup)', () => {
    const entry = makeEntry([], { facet: 'proposal', labelKey: 'methodology.facet.proposal' });
    const out = deriveAllAgree([entry], new Set(), undefined, false);
    expect(out).toEqual({ ok: false, reason: 'no-current-participants' });
  });

  it('meta-disagreement still blocks a solo commit (priority over the solo corollary)', () => {
    const entry = makeEntry([], {
      facet: 'proposal',
      labelKey: 'methodology.facet.proposal',
      status: 'meta-disagreement',
    });
    const out = deriveAllAgree([entry], new Set(), undefined, true);
    expect(out).toEqual({ ok: false, reason: 'proposal-meta-disagreement' });
  });

  it('does not short-circuit when a solo session somehow has a current participant — normal walk applies', () => {
    // Defensive: the `solo` flag only forgives the EMPTY set. With a
    // current participant present the predicate falls through to the
    // ordinary vote walk (here: A has not voted → blocked).
    const entry = makeEntry([], { facet: 'proposal', labelKey: 'methodology.facet.proposal' });
    const out = deriveAllAgree([entry], new Set([DEBATER_A_ID]), undefined, true);
    expect(out).toEqual({ ok: false, reason: 'participants-not-voted' });
  });
});

describe('deriveSessionSolo — reads the solo flag off session-created', () => {
  it('returns true when session-created carries solo: true', () => {
    expect(deriveSessionSolo([sessionCreatedEvent(0, true)])).toBe(true);
  });

  it('returns false when session-created carries solo: false', () => {
    expect(deriveSessionSolo([sessionCreatedEvent(0, false)])).toBe(false);
  });

  it('returns false when no session-created event is present', () => {
    expect(deriveSessionSolo([joinedEvent(1, DEBATER_A_ID, 'debater-A')])).toBe(false);
  });

  it('empty event log → false', () => {
    expect(deriveSessionSolo([])).toBe(false);
  });
});

// ---------------------------------------------------------------------
// `derivePerProposalFacets` — structural sub-kind `votes` field surfaces
// the matching `votesByProposalIndex` bucket. Added by the structural-
// commit-UI refinement so the moderator commit-gate predicate can walk
// per-participant votes for structural proposals the same way it does
// for facet-targeting ones.
// ---------------------------------------------------------------------

describe('derivePerProposalFacets — structural sub-kind votes (votesByProposalIndex)', () => {
  // Per `mod_per_component_decompose_sidebar_breakdown` Decision §7,
  // the synthetic-`'proposal'` arm now fires only for the five non-
  // componented structural sub-kinds (`axiom-mark`, `meta-move`,
  // `break-edge`, `amend-node`, `annotate`). Retarget this group's
  // case fixture onto `axiom-mark` to keep covering the synthetic chip's
  // per-proposal votes contract.
  const axiomMarkProposal: ProposalPayload = {
    kind: 'axiom-mark',
    node_id: NODE_X,
    participant: PARTICIPANT_A,
  };
  const PROPOSAL_ID = '00000000-0000-4000-8000-00000000d001';

  it('surfaces the matching per-proposal votes bucket on the synthetic "proposal" entry', () => {
    const votes: readonly Vote[] = [
      { participantId: PARTICIPANT_A, choice: 'agree' },
      { participantId: PARTICIPANT_B, choice: 'agree' },
    ];
    const votesByProposal: ReadonlyMap<string, readonly Vote[]> = new Map([[PROPOSAL_ID, votes]]);
    const out = derivePerProposalFacets(
      axiomMarkProposal,
      EMPTY_INDEX,
      EMPTY_VOTES_INDEX,
      PROPOSAL_ID,
      votesByProposal,
    );
    expect(out[0]?.facet).toBe('proposal');
    expect(out[0]?.votes).toEqual(votes);
  });

  it('defaults to EMPTY_VOTES when the per-proposal index has no entry for the id', () => {
    const out = derivePerProposalFacets(
      axiomMarkProposal,
      EMPTY_INDEX,
      EMPTY_VOTES_INDEX,
      PROPOSAL_ID,
      new Map(),
    );
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });

  it('back-compat — when the proposalEventId is omitted the structural entry stays at EMPTY_VOTES', () => {
    const out = derivePerProposalFacets(axiomMarkProposal, EMPTY_INDEX);
    expect(out[0]?.facet).toBe('proposal');
    expect(out[0]?.votes).toBe(EMPTY_VOTES);
  });
});
