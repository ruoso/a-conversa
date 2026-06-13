// `<EndSessionActionButton>` — sidebar button that opens the
// confirm-before-end dialog for the session-end lifecycle action.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Modeled on `<SnapshotActionButton>` (same right-sidebar slot, same
// localized label + aria-label shape, same single-click-opens-a-flow
// pattern), but the action it ultimately fires is a REST
// `POST /api/sessions/:id/end`, not a WS send (Decision §D1). The button
// itself is transport-agnostic: it just flips
// `useEndSessionFlowStore.isConfirmOpen` to true; the modal that
// observes that flag owns the `POST`.
//
// Always live on the operate route (Decision §D3) — no derived-status
// gate. The endpoint's `409 session-already-ended` is the authoritative
// signal if the session was ended elsewhere first, surfaced inline by
// the modal.
//
// Tailwind palette matches `<SnapshotActionButton>` and the right-
// sidebar pane headers (`bg-slate-100` + `hover:bg-slate-200`).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useEndSessionFlowStore } from './useEndSessionFlowStore';

const BUTTON_CLASSES =
  'flex w-full items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-2 text-left text-sm font-medium text-slate-900 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export function EndSessionActionButton(): ReactElement {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid="end-session-action-button"
      aria-label={t('moderator.endSessionAction.ariaLabel')}
      onClick={() => {
        useEndSessionFlowStore.getState().open();
      }}
      className={BUTTON_CLASSES}
    >
      <span>{t('moderator.endSessionAction.label')}</span>
    </button>
  );
}
