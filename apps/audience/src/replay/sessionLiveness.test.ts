// Vitest unit cases for `isSessionLive` — the pure liveness derivation that
// drives the replay surface's "go live" affordance.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_go_live.md
//   (Acceptance §1 — the live/ended matrix the helper must satisfy, mirroring
//    the server projection rule `apps/server/src/projection/replay.ts:117–147`.)
// ADRs: 0006 (Vitest), 0022 (durable, committed).

import { describe, expect, it } from 'vitest';
import type { Event } from '@a-conversa/shared-types';

import { isSessionLive } from './sessionLiveness';

const SESSION = '00000000-0000-4000-8000-000000000099';

function makeEvent(sequence: number, kind: string): Event {
  return {
    id: `00000000-0000-4000-8000-0000000${String(100 + sequence)}`,
    sessionId: SESSION,
    sequence,
    kind,
    actor: '00000000-0000-4000-8000-000000000001',
    payload: {},
    createdAt: `2026-06-01T10:00:0${String(sequence)}.000Z`,
  } as unknown as Event;
}

describe('isSessionLive', () => {
  it('a log with no session-ended event is live', () => {
    const log = [
      makeEvent(1, 'session-created'),
      makeEvent(2, 'participant-joined'),
      makeEvent(3, 'node-created'),
    ];
    expect(isSessionLive(log)).toBe(true);
  });

  it('a log ending in session-ended (no later restart) is ended', () => {
    const log = [
      makeEvent(1, 'session-created'),
      makeEvent(2, 'node-created'),
      makeEvent(3, 'session-ended'),
    ];
    expect(isSessionLive(log)).toBe(false);
  });

  it('a session-ended followed by a higher-sequence session-restarted is live (reopened)', () => {
    const log = [
      makeEvent(1, 'session-created'),
      makeEvent(2, 'session-ended'),
      makeEvent(3, 'session-restarted'),
    ];
    expect(isSessionLive(log)).toBe(true);
  });

  it('an empty log is live (a started session with no lifecycle terminator)', () => {
    expect(isSessionLive([])).toBe(true);
  });

  it('uses the latest lifecycle event by sequence, not array order', () => {
    // Out-of-order: the `session-restarted` (sequence 3) is the LATEST
    // lifecycle event, so the session is live — even though `session-ended`
    // (sequence 2) appears last in the array.
    const reopenedOutOfOrder = [
      makeEvent(1, 'session-created'),
      makeEvent(3, 'session-restarted'),
      makeEvent(2, 'session-ended'),
    ];
    expect(isSessionLive(reopenedOutOfOrder)).toBe(true);

    // The inverse: `session-ended` (sequence 3) is the latest, so ended —
    // even though `session-restarted` (sequence 2) appears later in the array.
    const endedOutOfOrder = [
      makeEvent(1, 'session-created'),
      makeEvent(3, 'session-ended'),
      makeEvent(2, 'session-restarted'),
    ];
    expect(isSessionLive(endedOutOfOrder)).toBe(false);
  });
});
