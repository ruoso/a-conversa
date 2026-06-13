// `<RestartSessionConfirmMount>` — bridge that subscribes to
// `useRestartSessionFlowStore` and conditionally renders the
// confirm-before-restart dialog.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// Mirrors `<EndSessionConfirmMount>`: mounted as a sibling of
// `<OperateLayout>` inside `OperateRoute` so the fixed-position overlay
// covers the layout from `z-50+` without participating in its CSS Grid.
// The session id the restart `POST` targets is threaded from the route's
// `sessionId` (the same value the right-sidebar panes already consume).

import type { ReactElement } from 'react';

import { RestartSessionConfirmModal } from './RestartSessionConfirmModal';
import { useRestartSessionFlowStore } from './useRestartSessionFlowStore';

export interface RestartSessionConfirmMountProps {
  readonly sessionId: string;
}

export function RestartSessionConfirmMount(
  props: RestartSessionConfirmMountProps,
): ReactElement | null {
  const open = useRestartSessionFlowStore((s) => s.isConfirmOpen);
  return open ? <RestartSessionConfirmModal sessionId={props.sessionId} /> : null;
}
