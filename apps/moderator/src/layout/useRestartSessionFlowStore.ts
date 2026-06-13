// `useRestartSessionFlowStore` — module-scoped Zustand slice for the
// "Restart session" confirm-before-restart flow.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// A near-clone of `useEndSessionFlowStore` (Decision §D2 — copy the
// closest sibling, do not extract a shared store at the second use). The
// sidebar button (`<RestartSessionActionButton>`) flips `isConfirmOpen`;
// the modal (`<RestartSessionConfirmModal>`) reads/writes `inFlight` +
// `lastError` across the `POST /api/sessions/:id/restart` lifecycle. The
// one error-code that diverges from the end flow is `session-not-ended`
// (the deliberate non-idempotent 409 — restart refinement D3), resolved
// to a dedicated message by the modal.
//
// `open()` / `close()` are idempotent. `close()` is the symmetric reset
// the modal calls on success / cancel and also clears any prior error and
// in-flight state so a re-opened dialog starts clean.

import { create } from 'zustand';

/**
 * Minimal shape the restart-session modal resolves into a localized
 * message. The restart endpoint's error envelope carries `error.code`;
 * the modal only needs the code to pick between the not-ended message and
 * the generic fallback (Decision §D6 — a local resolver, not a shell
 * mapper).
 */
export interface RestartSessionWireError {
  readonly code: string;
}

interface RestartSessionFlowState {
  readonly isConfirmOpen: boolean;
  readonly inFlight: boolean;
  readonly lastError: RestartSessionWireError | undefined;
  readonly open: () => void;
  readonly close: () => void;
  readonly setInFlight: (inFlight: boolean) => void;
  readonly setError: (error: RestartSessionWireError | undefined) => void;
}

const CLEAN = {
  isConfirmOpen: false,
  inFlight: false,
  lastError: undefined,
} as const;

export const useRestartSessionFlowStore = create<RestartSessionFlowState>((set) => ({
  ...CLEAN,
  open: () => set((state) => (state.isConfirmOpen ? state : { ...state, isConfirmOpen: true })),
  close: () => set((state) => (state.isConfirmOpen ? { ...state, ...CLEAN } : state)),
  setInFlight: (inFlight) => set((state) => ({ ...state, inFlight })),
  setError: (lastError) => set((state) => ({ ...state, lastError })),
}));

/**
 * Test seam — reset the restart-session-flow slice between cases without
 * poking at the store's internals. Mirrors `resetEndSessionFlowStore()`.
 */
export function resetRestartSessionFlowStore(): void {
  useRestartSessionFlowStore.setState({ ...CLEAN });
}
