// `<ReplayLinkAction>` — sidebar affordance that opens the session's
// replay surface (`/a/replay/:sessionId`) in a separate tab.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_moderator.md
//
// Unlike its sidebar siblings (`<EndSessionActionButton>` /
// `<RestartSessionActionButton>`), replay is read-only navigation to an
// already-shipped surface — nothing changes state, so there is no confirm
// modal and no store. It is therefore an `<a>`, not a `<button>`
// (Decision §D1): a cross-bundle jump to the audience surface (a sibling
// leaf bundle under `/a/*`, ADR 0026), which a React-Router `<Link>`
// cannot reach and which a same-tab navigation would tear down (it would
// unmount operate and drop its live WS connection). So it opens in a new
// tab — `target="_blank"` + `rel="noopener"` — leaving the running
// operate view untouched (the `.tji` note, Decision §D1).
//
// The href is built inline as `/a/replay/${sessionId}` (locale-
// unprefixed; the audience surface negotiates its own locale). The
// discovery `seeReplayHref` helper is deliberately NOT reused: it lives in
// `apps/root`, is coupled to the discovery-row shape, and returns `null`
// for non-ended rows — wrong here, where the link must work while live
// (Decision §D2).
//
// Always present on operate (Decision §D3): no live/ended gate. The
// moderator hosts the session, so `canSeeSession` always passes, and
// replay visibility is re-enforced at the destination's server data load
// (ADR 0045) — the UI never decides visibility.
//
// Tailwind palette matches `<EndSessionActionButton>` / the right-sidebar
// pane headers (`bg-slate-100` + `hover:bg-slate-200`).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const LINK_CLASSES =
  'flex w-full items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-2 text-left text-sm font-medium text-slate-900 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export interface ReplayLinkActionProps {
  /** The session whose replay surface this link opens. */
  readonly sessionId: string;
}

export function ReplayLinkAction(props: ReplayLinkActionProps): ReactElement {
  const { t } = useTranslation();
  return (
    <a
      data-testid="replay-link-action"
      href={`/a/replay/${props.sessionId}`}
      target="_blank"
      rel="noopener"
      aria-label={t('moderator.replayLinkAction.ariaLabel')}
      className={LINK_CLASSES}
    >
      <span>{t('moderator.replayLinkAction.label')}</span>
    </a>
  );
}
