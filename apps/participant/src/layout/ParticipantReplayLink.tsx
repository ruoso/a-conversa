// `<ParticipantReplayLink>` — operate-footer affordance that opens the
// session's replay surface (`/a/replay/:sessionId`) in a separate tab.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_participant.md
//
// The debater analogue of the moderator's `<ReplayLinkAction>`: the same
// anchor semantics — a cross-bundle jump to the audience replay surface (a
// sibling leaf bundle under `/a/*`, ADR 0026), which a React-Router
// `<Link>` cannot reach and which a same-tab navigation would tear down
// (it would unmount operate and drop the live WS subscription). So it
// opens in a new tab — `target="_blank"` + `rel="noopener"` — leaving the
// running operate view untouched (the `.tji` note, Decision §D1).
//
// Replay is read-only navigation to an already-shipped surface — nothing
// changes state, so there is no confirm modal and no store; it is an `<a>`,
// not a `<button>` (Decision §D1).
//
// The href is built inline as `/a/replay/${sessionId}` (locale-
// unprefixed; the audience surface negotiates its own locale). The
// discovery `seeReplayHref` helper is deliberately NOT reused: it lives in
// `apps/root`, is coupled to the discovery-row shape, and gates on row
// status — wrong here, where the link must work while live (Decision §D2).
//
// Always present on the operate footer (Decision §D3): no client-side
// visibility gate. A claimed debater always passes the participant arm of
// `canSeeSession` for their own session, and replay visibility is
// re-enforced at the destination's server data load (ADR 0045) — the UI
// never decides visibility.
//
// Unlike the moderator twin's full-width sidebar palette, this matches the
// compact footer affordance look of `<ParticipantDiagnosticsList>`'s
// toggle so the footer reads as one consistent affordance row (Decision
// §D5).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const LINK_CLASSES =
  'flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export interface ParticipantReplayLinkProps {
  /** The session whose replay surface this link opens. */
  readonly sessionId: string;
}

export function ParticipantReplayLink(props: ParticipantReplayLinkProps): ReactElement {
  const { t } = useTranslation();
  return (
    <a
      data-testid="participant-replay-link"
      href={`/a/replay/${props.sessionId}`}
      target="_blank"
      rel="noopener"
      aria-label={t('participant.replayLink.ariaLabel')}
      className={LINK_CLASSES}
    >
      <span>{t('participant.replayLink.label')}</span>
    </a>
  );
}
