// `useEndSessionFlowStore` — module-scoped Zustand slice for the
// "End session" confirm-before-end flow.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Mirrors `useSnapshotFlowStore` (the sidebar button + modal share one
// source of truth without provider wiring), but — because the end
// action is a plain REST `POST` rather than a WS send (Decision §D1) —
// this slice also owns the in-flight flag and the last wire error that
// the snapshot flow keeps in its WS hook store. The sidebar button
// (`<EndSessionActionButton>`) flips `isConfirmOpen`; the modal
// (`<EndSessionConfirmModal>`) reads/writes `inFlight` + `lastError`
// across the `POST` lifecycle.
//
// `open()` / `close()` are idempotent. `close()` is the symmetric reset
// the modal calls on success / cancel and also clears any prior error
// and in-flight state so a re-opened dialog starts clean.

import { create } from 'zustand';

/**
 * Minimal shape the end-session modal resolves into a localized message.
 * The end endpoint's error envelope carries `error.code`; the modal only
 * needs the code to pick between the already-ended message and the
 * generic fallback (Decision §D4 — a local resolver, not a shell mapper).
 */
export interface EndSessionWireError {
  readonly code: string;
}

interface EndSessionFlowState {
  readonly isConfirmOpen: boolean;
  readonly inFlight: boolean;
  readonly lastError: EndSessionWireError | undefined;
  readonly open: () => void;
  readonly close: () => void;
  readonly setInFlight: (inFlight: boolean) => void;
  readonly setError: (error: EndSessionWireError | undefined) => void;
}

const CLEAN = {
  isConfirmOpen: false,
  inFlight: false,
  lastError: undefined,
} as const;

export const useEndSessionFlowStore = create<EndSessionFlowState>((set) => ({
  ...CLEAN,
  open: () => set((state) => (state.isConfirmOpen ? state : { ...state, isConfirmOpen: true })),
  close: () => set((state) => (state.isConfirmOpen ? { ...state, ...CLEAN } : state)),
  setInFlight: (inFlight) => set((state) => ({ ...state, inFlight })),
  setError: (lastError) => set((state) => ({ ...state, lastError })),
}));

/**
 * Test seam — reset the end-session-flow slice between cases without
 * poking at the store's internals. Mirrors `resetSnapshotFlowStore()`.
 */
export function resetEndSessionFlowStore(): void {
  useEndSessionFlowStore.setState({ ...CLEAN });
}
