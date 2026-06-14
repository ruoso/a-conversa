// `isSessionLive` — derive whether a replayed session is still live (its
// `ended_at` is unset) from the *already-loaded* event log, with no extra
// network call.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_go_live.md
//   (Decision §D2 — the replay surface loads only the event log via
//    `useSessionEventLog`; it has no `ended_at` in hand. Rather than add a
//    second fetch + a second loading/error branch + a second visibility
//    surface, this small pure helper computes liveness from the loaded
//    `events`. The "go live" affordance renders only when this returns
//    `true`.)
//
// The rule mirrors the SERVER projection exactly
// (`apps/server/src/projection/replay.ts:117–147`, `handleSessionEnded` /
// `handleSessionRestarted`): the session is **ended** iff the *latest*
// session-lifecycle event by `sequence` is `session-ended`; a later
// `session-restarted` (the reopen case) returns it to live. With no
// lifecycle terminator at all (an empty log, or a started session with no
// `session-ended`) the session is open. So the result equals the session's
// `ended_at IS NULL` (live) state without a metadata fetch.
//
// `session-restarted` and `session-ended` are persisted, ascending-sequence
// envelopes surfaced by `GET /sessions/:id/events`; `GraphView` ignores
// these non-graph kinds, so they ride along in `events` rendering nothing —
// exactly the data this helper reads. The determination uses the *latest*
// lifecycle event by `sequence` (not array order), so an out-of-order log
// still resolves correctly.

import type { Event } from '@a-conversa/shared-types';

/**
 * `true` iff the loaded log shows the session is still live (open) — i.e.
 * the highest-`sequence` lifecycle event is not `session-ended`. An empty
 * log, or one with no `session-ended`, is live; a trailing `session-ended`
 * is ended; a `session-restarted` at a higher `sequence` than the last
 * `session-ended` reopens it (live again).
 */
export function isSessionLive(events: readonly Event[]): boolean {
  let latest: Event | undefined;
  for (const event of events) {
    if (event.kind !== 'session-ended' && event.kind !== 'session-restarted') {
      continue;
    }
    if (latest === undefined || event.sequence > latest.sequence) {
      latest = event;
    }
  }
  // No lifecycle terminator → open. Otherwise the latest one decides:
  // `session-ended` → ended, `session-restarted` → reopened (live).
  return latest === undefined || latest.kind !== 'session-ended';
}
