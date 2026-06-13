// `<RestartSessionActionButton>` — sidebar button that opens the
// confirm-before-restart dialog for the session-restart lifecycle action.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// A near-clone of `<EndSessionActionButton>` (same right-sidebar slot,
// same localized label + aria-label shape, same single-click-opens-a-flow
// pattern; the action it ultimately fires is a REST
// `POST /api/sessions/:id/restart`, not a WS send — Decision §D1). The
// button itself is transport-agnostic: it just flips
// `useRestartSessionFlowStore.isConfirmOpen` to true; the modal that
// observes that flag owns the `POST`.
//
// The ONE structural departure from the End button: this button is
// **visibility-gated** (Decision §D3). It renders `null` unless the
// session is currently ended, derived from the live WS event log via the
// local `isSessionEnded(events)` helper (Decision §D4). Offering "restart"
// on a clearly-live session is a nonsensical affordance. The gate is
// best-effort for the common case; the endpoint's `409 session-not-ended`
// (surfaced by the modal) is the authoritative race fallback when the
// local log lags a restart that already happened elsewhere.
//
// Tailwind palette matches `<EndSessionActionButton>` / the right-sidebar
// pane headers (`bg-slate-100` + `hover:bg-slate-200`).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useWsStore } from '../ws/wsStore';
import { isSessionEnded } from './isSessionEnded';
import { useRestartSessionFlowStore } from './useRestartSessionFlowStore';

const BUTTON_CLASSES =
  'flex w-full items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-2 text-left text-sm font-medium text-slate-900 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export interface RestartSessionActionButtonProps {
  /** The session whose live WS event log gates this button's visibility. */
  readonly sessionId: string;
}

export function RestartSessionActionButton(
  props: RestartSessionActionButtonProps,
): ReactElement | null {
  const { t } = useTranslation();
  const events = useWsStore((s) => s.sessionState[props.sessionId]?.events);

  // Visibility gate (Decision §D3 / §D4): only an ended session can be
  // restarted, so while the session is live or in lobby this affordance
  // does not render.
  if (!isSessionEnded(events)) {
    return null;
  }

  return (
    <button
      type="button"
      data-testid="restart-session-action-button"
      aria-label={t('moderator.restartSessionAction.ariaLabel')}
      onClick={() => {
        useRestartSessionFlowStore.getState().open();
      }}
      className={BUTTON_CLASSES}
    >
      <span>{t('moderator.restartSessionAction.label')}</span>
    </button>
  );
}
