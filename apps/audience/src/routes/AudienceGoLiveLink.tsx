// `<AudienceGoLiveLink>` — top-left corner-overlay affordance on the
// audience *replay* surface (`/a/replay/:sessionId`) that returns the viewer
// to the live audience panel (`/a/sessions/:sessionId`).
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_go_live.md
//
// The literal inverse of `<AudienceReplayLink>`: where that link sits on the
// live broadcast surface and opens the replay, this link sits on the replay
// surface and returns to the live feed — closing the live↔replay round trip.
// It is rendered only when the underlying session is still live (the route
// derives that from the loaded log via `isSessionLive`, Decision §D2/§D3);
// once the session has ended there is no live feed to return to, so the link
// is absent (not disabled).
//
// Unlike the inverse link it opens in the SAME tab — a plain `<a href>` with
// NO `target="_blank"`/`rel` (Decision §D1). The inverse link needs a new tab
// to keep the live route's WS subscription alive behind the replay; the
// replay surface holds no live subscription (it is fed from a static saved
// log via `useSessionEventLog`), so "return to the audience panel" is most
// faithfully a same-tab navigation that replaces the replay view.
//
// Read-only navigation to an already-shipped surface — nothing changes
// state, so there is no confirm modal and no store; it is an `<a>`, not a
// `<button>` (Constraint §3).
//
// The href is built inline as `/a/sessions/${sessionId}` (locale-unprefixed;
// the live route negotiates its own locale). The discovery `joinLiveHref`
// helper is deliberately NOT reused: it lives in `apps/root`, is coupled to
// the discovery-row shape, and takes a `role` to choose among surfaces —
// wrong for a fixed-destination audience link in the audience bundle
// (Decision §D5).
//
// No client-side visibility gate beyond the liveness check: the destination
// live route re-enforces visibility at its own WS/data load (ADR 0045/0029).
// A viewer who can see this replay AND for whom the session is live can see
// the live feed; if not, the live route shows `<PrivateSessionCta>` /
// `not-found` — never a leak (Decision §D4).
//
// Mounts as a new sibling corner overlay in the top-left of
// `ReplayPlaybackContainer`'s return block — clear of the top-right chapter
// index and the bottom controls bar — reusing the inverse link's compact
// affordance palette plus `absolute top-6 left-6 pointer-events-auto`. A
// solid light chip with dark text and a visible focus ring (ADR 0040).

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const LINK_CLASSES =
  'absolute top-6 left-6 pointer-events-auto flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

export interface AudienceGoLiveLinkProps {
  /** The session whose live audience panel this link returns to. */
  readonly sessionId: string;
}

export function AudienceGoLiveLink(props: AudienceGoLiveLinkProps): ReactElement {
  const { t } = useTranslation();
  return (
    <a
      data-testid="audience-go-live-link"
      href={`/a/sessions/${props.sessionId}`}
      aria-label={t('audience.goLiveLink.ariaLabel')}
      className={LINK_CLASSES}
    >
      <span>{t('audience.goLiveLink.label')}</span>
    </a>
  );
}
