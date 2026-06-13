// `<AudienceReplayLink>` — bottom-right corner-overlay affordance on the
// live audience broadcast route that opens the session's replay surface
// (`/a/replay/:sessionId`) in a separate tab.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_audience.md
//
// The audience analogue of the moderator's `<ReplayLinkAction>` and the
// participant's `<ParticipantReplayLink>`: the same anchor semantics — a
// jump to the audience replay surface. The replay route lives in the
// *same* audience bundle (unlike the cross-bundle twins), but an in-app
// navigation would still tear down `<AudienceLiveRoute>` and drop its live
// WS subscription (the `trackSession` effect). So it opens in a new tab —
// `target="_blank"` + `rel="noopener"` — leaving the running broadcast
// view untouched, preserving the live↔replay round trip (Decision §D1).
//
// Replay is read-only navigation to an already-shipped surface — nothing
// changes state, so there is no confirm modal and no store; it is an `<a>`,
// not a `<button>` (Decision §D1).
//
// The href is built inline as `/a/replay/${sessionId}` (locale-
// unprefixed; the audience surface negotiates its own locale). The
// discovery `seeReplayHref` helper is deliberately NOT reused: it lives in
// `apps/root`, is coupled to the discovery-row shape, and gates on row
// status — wrong here (Decision §D2).
//
// Always present on the live view (Decision §D3): no client-side
// visibility gate. The set of viewers who can see the live audience feed
// is a subset of those who can replay it (anonymous viewers only reach the
// live graph for a public session, and `canReplaySessionAnonymously`
// admits any public replay; an authenticated viewer passing `canSeeSession`
// for the live feed passes the same predicate at the replay load). Replay
// visibility is re-enforced at the destination's server data load
// (ADR 0045) — the UI never decides visibility.
//
// Unlike the moderator (right sidebar) and participant (operate footer),
// the audience surface has NO operator-chrome zone — its live route is
// deliberately broadcast-clean. So this mounts as a new sibling corner
// overlay in the bottom-right (opposite the bottom-left `<ChapterMarker>`,
// clear of the top producer-chrome band), reusing the participant's
// compact affordance palette plus `absolute bottom-6 right-6
// pointer-events-auto` (Decision §D5). It is OBS-safe: a static `<a>` is an
// *optional* affordance, not a *required-input* gate, so it passes the OBS
// no-input audit by construction, and uses a solid light chip (`bg-white`,
// matching `<ChapterMarker>`'s solid-chip choice) for legibility on an
// arbitrary producer backdrop (Constraint §6).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const LINK_CLASSES =
  'absolute bottom-6 right-6 pointer-events-auto flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export interface AudienceReplayLinkProps {
  /** The session whose replay surface this link opens. */
  readonly sessionId: string;
}

export function AudienceReplayLink(props: AudienceReplayLinkProps): ReactElement {
  const { t } = useTranslation();
  return (
    <a
      data-testid="audience-replay-link"
      href={`/a/replay/${props.sessionId}`}
      target="_blank"
      rel="noopener"
      aria-label={t('audience.replayLink.ariaLabel')}
      className={LINK_CLASSES}
    >
      <span>{t('audience.replayLink.label')}</span>
    </a>
  );
}
