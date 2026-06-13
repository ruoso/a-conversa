// Unit tests for `isSessionEnded(events)` — the restart button's
// visibility gate (Decision §D4).
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in the
// "currently ended" derivation across the end → restart → end sequences:
// a session is ended iff the highest-`sequence` lifecycle event is
// `session-ended` (no later `session-restarted`). Sequence — not array
// order — decides.

import { describe, expect, it } from 'vitest';

import type { Event } from '@a-conversa/shared-types';

import { isSessionEnded } from './isSessionEnded';

const SESSION = '00000000-0000-4000-8000-000000000001';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const NODE = '00000000-0000-4000-8000-00000000000a';

function endedEvent(seq: number): Event {
  return {
    id: `00000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`,
    sessionId: SESSION,
    sequence: seq,
    kind: 'session-ended',
    actor: ACTOR,
    payload: { ended_at: '2026-06-13T00:00:00.000Z' },
    createdAt: '2026-06-13T00:00:00.000Z',
  };
}

function restartedEvent(seq: number): Event {
  return {
    id: `00000000-0000-4000-8000-${(0x100000 + seq).toString(16).padStart(12, '0')}`,
    sessionId: SESSION,
    sequence: seq,
    kind: 'session-restarted',
    actor: ACTOR,
    payload: {},
    createdAt: '2026-06-13T00:00:00.000Z',
  };
}

// A non-lifecycle event the gate must ignore (can hold the highest
// sequence overall, but is irrelevant to ended-status).
function nodeCreatedEvent(seq: number): Event {
  return {
    id: `00000000-0000-4000-8000-${(0x200000 + seq).toString(16).padStart(12, '0')}`,
    sessionId: SESSION,
    sequence: seq,
    kind: 'node-created',
    actor: ACTOR,
    payload: {
      node_id: NODE,
      wording: 'x',
      created_by: ACTOR,
      created_at: '2026-06-13T00:00:00.000Z',
    },
    createdAt: '2026-06-13T00:00:00.000Z',
  };
}

describe('isSessionEnded', () => {
  it('is false for an undefined event log', () => {
    expect(isSessionEnded(undefined)).toBe(false);
  });

  it('is false for an empty event log', () => {
    expect(isSessionEnded([])).toBe(false);
  });

  it('is false for a live/lobby log with no lifecycle events', () => {
    expect(isSessionEnded([nodeCreatedEvent(1), nodeCreatedEvent(2)])).toBe(false);
  });

  it('is true when the latest lifecycle event is session-ended', () => {
    expect(isSessionEnded([nodeCreatedEvent(1), endedEvent(2)])).toBe(true);
  });

  it('is false after a session-ended is followed by a session-restarted', () => {
    expect(isSessionEnded([endedEvent(1), restartedEvent(2)])).toBe(false);
  });

  it('is true again after end → restart → end', () => {
    expect(isSessionEnded([endedEvent(1), restartedEvent(2), endedEvent(3)])).toBe(true);
  });

  it('decides by sequence, not array order', () => {
    // The restart (seq 3) is the latest lifecycle event even though the
    // end (seq 2) appears later in the array.
    expect(isSessionEnded([restartedEvent(3), endedEvent(2)])).toBe(false);
  });

  it('ignores non-lifecycle events with a higher sequence', () => {
    expect(isSessionEnded([endedEvent(2), nodeCreatedEvent(9)])).toBe(true);
  });
});
