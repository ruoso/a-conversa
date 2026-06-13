// `<EndSessionConfirmMount>` — bridge that subscribes to
// `useEndSessionFlowStore` and conditionally renders the
// confirm-before-end dialog.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Mirrors `<SnapshotLabelInputMount>`: mounted as a sibling of
// `<OperateLayout>` inside `OperateRoute` so the fixed-position overlay
// covers the layout from `z-50+` without participating in its CSS Grid.
// The session id the end `POST` targets is threaded from the route's
// `sessionId` (the same value the right-sidebar panes already consume).

import type { ReactElement } from 'react';

import { EndSessionConfirmModal } from './EndSessionConfirmModal';
import { useEndSessionFlowStore } from './useEndSessionFlowStore';

export interface EndSessionConfirmMountProps {
  readonly sessionId: string;
}

export function EndSessionConfirmMount(props: EndSessionConfirmMountProps): ReactElement | null {
  const open = useEndSessionFlowStore((s) => s.isConfirmOpen);
  return open ? <EndSessionConfirmModal sessionId={props.sessionId} /> : null;
}
