// `<EndSessionConfirmModal>` — confirm-before-end overlay dialog for the
// session-end lifecycle action.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Reuses `<SnapshotLabelInputModal>`'s accessibility scaffold (fixed
// backdrop + centered card, `role="dialog"` + `aria-modal` +
// `aria-labelledby`, Escape / backdrop / Cancel close paths gated on
// `!inFlight`, inline `role="alert"` error block) MINUS the text field —
// a confirm/cancel pair (Decision §D2). Ending a debate is a visible,
// non-idempotent state change, so a single click must never end it; the
// confirm button is the deliberate second gesture (Constraint #2).
//
// The action is a plain REST `POST /api/sessions/:id/end` with
// `credentials: 'include'` and no body — the same shape `CreateSession`
// and `start` already call, NOT the WS send the snapshot action uses
// (Decision §D1). On a `200` the dialog closes (Decision §D5 — no forced
// navigation). The `409 session-already-ended` race (the session was
// ended out from under the operator on another tab/path) is surfaced as
// a localized inline error rather than swallowed (Constraint #4); any
// other non-2xx / network failure falls back to a generic localized
// message.

import { useEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useEndSessionFlowStore, type EndSessionWireError } from './useEndSessionFlowStore';

/** Narrow `fetch` seam so component tests can inject a stub without a
 * global override. Mirrors the `hookOverride` test seam on the snapshot
 * modal. */
export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

/**
 * Resolve a localized error message for an end-session `WireError`.
 * `session-already-ended` (the documented 409 race) gets the dedicated
 * already-ended message; everything else — 403 / 404 / network / unknown
 * — falls back to the generic message. Mirrors
 * `resolveSnapshotLabelInputErrorMessage`; a local resolver, not a new
 * shell-package mapper (Decision §D4).
 */
export function resolveEndSessionErrorMessage(
  error: EndSessionWireError,
  t: (key: string) => string,
): string {
  if (error.code === 'session-already-ended') {
    return t('moderator.endSessionConfirm.errors.alreadyEnded');
  }
  return t('moderator.endSessionConfirm.errors.generic');
}

/**
 * Pull `error.code` out of the end endpoint's JSON envelope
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

export interface EndSessionConfirmModalProps {
  /** The session UUID the end `POST` targets. */
  readonly sessionId: string;
  /**
   * Test seam — inject a `fetch` stub. Defaults to the global `fetch`.
   * Mirrors `SnapshotLabelInputModal`'s `hookOverride` so unit tests can
   * stub the network surface without `vi.stubGlobal`.
   */
  readonly fetchImpl?: FetchLike;
}

export function EndSessionConfirmModal(props: EndSessionConfirmModalProps): ReactElement {
  const { sessionId, fetchImpl } = props;
  const { t } = useTranslation();

  const doFetch: FetchLike = fetchImpl ?? ((input, init) => fetch(input, init));

  const inFlight = useEndSessionFlowStore((s) => s.inFlight);
  const error = useEndSessionFlowStore((s) => s.lastError);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // One-shot mount focus on the non-destructive Cancel button — the
  // safe default for a destructive confirm, and it keeps focus inside
  // the dialog (mirrors the snapshot modal's mount-focus, minus
  // `autoFocus` so Playwright's keyboard assertions stay deterministic).
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // Window-level Escape listener. Reads the LIVE in-flight flag so the
  // closure can't capture a stale value; gated on `!inFlight` so the
  // operator can't abandon an outstanding request (Constraint #5).
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      if (useEndSessionFlowStore.getState().inFlight) return;
      useEndSessionFlowStore.getState().close();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const hasError = error !== undefined;

  const handleCancel = (): void => {
    if (useEndSessionFlowStore.getState().inFlight) return;
    useEndSessionFlowStore.getState().close();
  };

  const handleBackdropMouseDown = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (useEndSessionFlowStore.getState().inFlight) return;
    if (event.target !== backdropRef.current) return;
    useEndSessionFlowStore.getState().close();
  };

  const handleConfirm = (): void => {
    const store = useEndSessionFlowStore.getState();
    if (store.inFlight) return;
    store.setInFlight(true);
    store.setError(undefined);
    void (async () => {
      try {
        const response = await doFetch(`/api/sessions/${sessionId}/end`, {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (response.ok) {
          // 200 — the session is ended. Close the dialog; how operate
          // reflects the now-ended session is existing projection /
          // event-stream behavior, not this task's concern (Decision §D5).
          useEndSessionFlowStore.getState().close();
          return;
        }
        const code = await readErrorCode(response);
        useEndSessionFlowStore.getState().setInFlight(false);
        useEndSessionFlowStore.getState().setError({ code });
      } catch {
        useEndSessionFlowStore.getState().setInFlight(false);
        useEndSessionFlowStore.getState().setError({ code: 'network' });
      }
    })();
  };

  return (
    <div
      ref={backdropRef}
      data-testid="end-session-confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-session-confirm-title"
      aria-describedby="end-session-confirm-body"
      onMouseDown={handleBackdropMouseDown}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40"
    >
      <div className="w-[28rem] max-w-[90vw] rounded-md border border-slate-200 bg-white p-4 shadow-md">
        <h2 id="end-session-confirm-title" className="mb-2 text-sm font-semibold text-slate-900">
          {t('moderator.endSessionConfirm.title')}
        </h2>
        <p id="end-session-confirm-body" className="text-sm text-slate-700">
          {t('moderator.endSessionConfirm.body')}
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="end-session-confirm-cancel"
            disabled={inFlight}
            onClick={handleCancel}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('moderator.endSessionConfirm.cancelLabel')}
          </button>
          <button
            type="button"
            data-testid="end-session-confirm-submit"
            data-end-session-state={inFlight ? 'in-flight' : 'idle'}
            disabled={inFlight}
            onClick={handleConfirm}
            className="rounded bg-rose-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {inFlight
              ? t('moderator.endSessionConfirm.inFlightLabel')
              : t('moderator.endSessionConfirm.confirmLabel')}
          </button>
        </div>
        {hasError ? (
          <div
            id="end-session-confirm-error"
            data-testid="end-session-confirm-error"
            data-error-code={error.code}
            role="alert"
            className="mt-3 rounded bg-rose-50 px-2 py-1 text-xs text-rose-700"
          >
            {resolveEndSessionErrorMessage(error, t)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
