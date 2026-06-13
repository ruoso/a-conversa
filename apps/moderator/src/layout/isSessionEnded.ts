// `isSessionEnded(events)` — derive "is this session currently ended?"
// from the operate console's live WS event log.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// The operate console has no pre-built `endedAt` / `status` field — it
// reads the dedup'd event log from `useWsStore` (Decision §D4). A session
// is **currently ended** iff, among the events of kind `session-ended` /
// `session-restarted`, the highest-`sequence` one is `session-ended`
// (equivalently: an unmatched `session-ended` with no later
// `session-restarted`). `session-restarted` is the literal inverse of
// `session-ended` (`packages/shared-types/src/events.ts`), so the latest
// of the two by sequence decides.
//
// This is a small local helper over an existing data source, deliberately
// NOT a new derived selector on the shared wsStore contract (Decision §D4
// — premature for one consumer). If a second consumer of derived
// ended-status appears, promoting it into the store is the natural
// follow-on.

import type { Event } from '@a-conversa/shared-types';

/**
 * True when the latest lifecycle event (by `sequence`) is `session-ended`
 * with no later `session-restarted`. Returns false for an undefined /
 * empty log and for a log whose latest lifecycle event is a restart.
 */
export function isSessionEnded(events: readonly Event[] | undefined): boolean {
  if (events === undefined) {
    return false;
  }
  let latest: Event | undefined;
  for (const event of events) {
    if (event.kind !== 'session-ended' && event.kind !== 'session-restarted') {
      continue;
    }
    if (latest === undefined || event.sequence > latest.sequence) {
      latest = event;
    }
  }
  return latest?.kind === 'session-ended';
}
