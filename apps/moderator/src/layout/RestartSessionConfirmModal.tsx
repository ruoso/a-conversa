// `<RestartSessionConfirmModal>` — confirm-before-restart overlay dialog
// for the session-restart lifecycle action.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// A near-clone of `<EndSessionConfirmModal>` (Decision §D2 — copy the
// closest sibling, do not extract a shared `ConfirmActionModal` at the
// second use): the same accessibility scaffold (fixed backdrop + centered
// card, `role="dialog"` + `aria-modal` + `aria-labelledby`, Escape /
// backdrop / Cancel close paths gated on `!inFlight`, inline
// `role="alert"` error block) and the same confirm/cancel pair. Reopening
// a closed debate is a visible state change, so a single click must never
// restart it; the confirm button is the deliberate second gesture
// (Constraint #3).
//
// The action is a plain REST `POST /api/sessions/:id/restart` with
// `credentials: 'include'` and no body (Decision §D1). On a `200` the
// dialog closes (Decision §D5 — no forced navigation; the
// `session-restarted` event flows over the same WS stream and clears any
// ended treatment). The `409 session-not-ended` race (the session was
// restarted out from under the operator on another tab, so it is no
// longer ended) is surfaced as a localized inline error rather than
// swallowed (Constraint #5) — this is the authoritative race fallback
// that backstops the best-effort visibility gate. Any other non-2xx /
// network failure falls back to a generic localized message.

import { useEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useRestartSessionFlowStore,
  type RestartSessionWireError,
} from './useRestartSessionFlowStore';

/** Narrow `fetch` seam so component tests can inject a stub without a
 * global override. Mirrors the end modal's `fetchImpl` test seam. */
export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

/**
 * Resolve a localized error message for a restart-session `WireError`.
 * `session-not-ended` (the documented 409 race) gets the dedicated
 * not-ended message; everything else — 403 / 404 / network / unknown —
 * falls back to the generic message. A local resolver, not a new
 * shell-package mapper (Decision §D6).
 */
export function resolveRestartSessionErrorMessage(
  error: RestartSessionWireError,
  t: (key: string) => string,
): string {
  if (error.code === 'session-not-ended') {
    return t('moderator.restartSessionConfirm.errors.notEnded');
  }
  return t('moderator.restartSessionConfirm.errors.generic');
}

/**
 * Pull `error.code` out of the restart endpoint's JSON envelope
 * (`{ error: { code } }`), mirroring `CreateSession`'s boundary parse.
 * Returns `'unknown'` when the body is absent / not JSON / not shaped.
 */
async function readErrorCode(response: Pick<Response, 'json'>): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      body !== null &&
      typeof body === 'object' &&
      'error' in body &&
      typeof (body as { error?: unknown }).error === 'object' &&
      (body as { error: Record<string, unknown> }).error !== null &&
      typeof (body as { error: Record<string, unknown> }).error['code'] === 'string'
    ) {
      return (body as { error: { code: string } }).error.code;
    }
  } catch {
    // Body wasn't JSON — fall through to the generic code.
  }
  return 'unknown';
}

export interface RestartSessionConfirmModalProps {
  /** The session UUID the restart `POST` targets. */
  readonly sessionId: string;
  /**
   * Test seam — inject a `fetch` stub. Defaults to the global `fetch`.
   * Mirrors the end modal's `fetchImpl` so unit tests can stub the
   * network surface without `vi.stubGlobal`.
   */
  readonly fetchImpl?: FetchLike;
}

export function RestartSessionConfirmModal(props: RestartSessionConfirmModalProps): ReactElement {
  const { sessionId, fetchImpl } = props;
  const { t } = useTranslation();

  const doFetch: FetchLike = fetchImpl ?? ((input, init) => fetch(input, init));

  const inFlight = useRestartSessionFlowStore((s) => s.inFlight);
  const error = useRestartSessionFlowStore((s) => s.lastError);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // One-shot mount focus on the non-destructive Cancel button — keeps
  // focus inside the dialog (mirrors the end modal's mount-focus, minus
  // `autoFocus` so Playwright's keyboard assertions stay deterministic).
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // Window-level Escape listener. Reads the LIVE in-flight flag so the
  // closure can't capture a stale value; gated on `!inFlight` so the
  // operator can't abandon an outstanding request (Constraint #6).
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      if (useRestartSessionFlowStore.getState().inFlight) return;
      useRestartSessionFlowStore.getState().close();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const hasError = error !== undefined;

  const handleCancel = (): void => {
    if (useRestartSessionFlowStore.getState().inFlight) return;
    useRestartSessionFlowStore.getState().close();
  };

  const handleBackdropMouseDown = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (useRestartSessionFlowStore.getState().inFlight) return;
    if (event.target !== backdropRef.current) return;
    useRestartSessionFlowStore.getState().close();
  };

  const handleConfirm = (): void => {
    const store = useRestartSessionFlowStore.getState();
    if (store.inFlight) return;
    store.setInFlight(true);
    store.setError(undefined);
    void (async () => {
      try {
        const response = await doFetch(`/api/sessions/${sessionId}/restart`, {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (response.ok) {
          // 200 — the session is live again. Close the dialog; the
          // operate view returns to its live appearance through the
          // existing WS/projection stream (Decision §D5).
          useRestartSessionFlowStore.getState().close();
          return;
        }
        const code = await readErrorCode(response);
        useRestartSessionFlowStore.getState().setInFlight(false);
        useRestartSessionFlowStore.getState().setError({ code });
      } catch {
        useRestartSessionFlowStore.getState().setInFlight(false);
        useRestartSessionFlowStore.getState().setError({ code: 'network' });
      }
    })();
  };

  return (
    <div
      ref={backdropRef}
      data-testid="restart-session-confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="restart-session-confirm-title"
      aria-describedby="restart-session-confirm-body"
      onMouseDown={handleBackdropMouseDown}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40"
    >
      <div className="w-[28rem] max-w-[90vw] rounded-md border border-slate-200 bg-white p-4 shadow-md">
        <h2
          id="restart-session-confirm-title"
          className="mb-2 text-sm font-semibold text-slate-900"
        >
          {t('moderator.restartSessionConfirm.title')}
        </h2>
        <p id="restart-session-confirm-body" className="text-sm text-slate-700">
          {t('moderator.restartSessionConfirm.body')}
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="restart-session-confirm-cancel"
            disabled={inFlight}
            onClick={handleCancel}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('moderator.restartSessionConfirm.cancelLabel')}
          </button>
          <button
            type="button"
            data-testid="restart-session-confirm-submit"
            data-restart-session-state={inFlight ? 'in-flight' : 'idle'}
            disabled={inFlight}
            onClick={handleConfirm}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {inFlight
              ? t('moderator.restartSessionConfirm.inFlightLabel')
              : t('moderator.restartSessionConfirm.confirmLabel')}
          </button>
        </div>
        {hasError ? (
          <div
            id="restart-session-confirm-error"
            data-testid="restart-session-confirm-error"
            data-error-code={error.code}
            role="alert"
            className="mt-3 rounded bg-rose-50 px-2 py-1 text-xs text-rose-700"
          >
            {resolveRestartSessionErrorMessage(error, t)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
