// Vitest cases for `<AudienceReplayRoute>` — the replay-mode variant of
// the audience surface.
//
// Refinement: tasks/refinements/replay_test/replay_mode_audience_surface.md
//   (Acceptance criterion 2 — the load-state matrix below pins the route's
//   component-tier contract: `ready` mounts the package `GraphView` at the
//   log head, `loading` shows the loading affordance, `not-found` +
//   unauthenticated shows `PrivateSessionCta`, `error` + authenticated
//   shows the unavailable message + a working `retry`.)
// ADRs:        0022 (no throwaway verifications), 0045 (auth posture).
//
// The shell's `useSessionEventLog` is mocked so each case drives a single
// load-machine phase deterministically (no real REST paging). The package
// `@a-conversa/graph-view` `GraphView` is mocked to a prop-capturing
// sentinel: it lets the `ready` case assert the *full* log is passed (the
// head-render contract) without standing up Cytoscape, and renders the
// real `audience-graph-root` testid so the mount assertion stays honest.

import { type ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import {
  AuthValueProvider,
  I18nProvider,
  createI18nInstance,
  type AuthContextValue,
  type I18nInstance,
  type SessionEventLog,
} from '@a-conversa/shell';
import type { Event } from '@a-conversa/shared-types';

// ── Mock the replay data source. `importActual` keeps every other shell
// export (AuthValueProvider, I18nProvider, LoginButton, useAuth, …) real,
// so `<PrivateSessionCta>` and the test harness wire normally; only the
// log loader is swapped for a per-case fake.
let mockLog: SessionEventLog;
vi.mock('@a-conversa/shell', async (importActual) => {
  const actual = await importActual<typeof import('@a-conversa/shell')>();
  return {
    ...actual,
    useSessionEventLog: (): SessionEventLog => mockLog,
  };
});

// ── Mock the package renderer to a prop-capturing sentinel.
let capturedGraphProps: { events: readonly Event[]; instanceKey: string } | null = null;
vi.mock('@a-conversa/graph-view', () => ({
  GraphView: (props: { events: readonly Event[]; instanceKey: string }): ReactElement => {
    capturedGraphProps = { events: props.events, instanceKey: props.instanceKey };
    return (
      <div data-testid="audience-graph-root" data-event-count={props.events.length}>
        {`replay graph (${String(props.events.length)} events)`}
      </div>
    );
  },
}));

// Imported AFTER the mocks so the route resolves the mocked modules.
const { AudienceReplayRoute } = await import('./AudienceReplayRoute');

const SESSION_ID = '00000000-0000-4000-8000-0000000000aa';
const CALLER_USER_ID = '00000000-0000-4000-8000-000000000003';

const authenticatedAuth: AuthContextValue = {
  status: 'authenticated',
  user: { userId: CALLER_USER_ID, screenName: 'maria' },
  refresh: () => undefined,
  logout: () => undefined,
};

const anonymousAuth: AuthContextValue = {
  status: 'unauthenticated',
  user: undefined,
  refresh: () => undefined,
  logout: () => undefined,
};

/** A minimal well-formed head log — three ascending events. The content
 * is irrelevant here (the renderer is mocked); only the array identity /
 * length matters for the head-render assertion. */
function makeLog(): readonly Event[] {
  return [1, 2, 3].map(
    (sequence): Event =>
      ({
        id: `00000000-0000-4000-8000-00000000000${sequence}`,
        sequence,
        kind: 'node-created',
        actor: CALLER_USER_ID,
        createdAt: '2026-06-05T00:00:00.000Z',
        payload: {},
      }) as unknown as Event,
  );
}

let i18nInstance: I18nInstance;

beforeAll(async () => {
  i18nInstance = await createI18nInstance('en-US');
});

afterEach(() => {
  cleanup();
  capturedGraphProps = null;
});

function renderRoute(
  auth: AuthContextValue = authenticatedAuth,
  entry = `/replay/${SESSION_ID}`,
): void {
  render(
    <I18nProvider i18n={i18nInstance}>
      <AuthValueProvider value={auth}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/replay/:sessionId" element={<AudienceReplayRoute />} />
          </Routes>
        </MemoryRouter>
      </AuthValueProvider>
    </I18nProvider>,
  );
}

describe('AudienceReplayRoute', () => {
  it('(a) ready: mounts the playback container — graph at head + the play/step controls', async () => {
    const log = makeLog();
    mockLog = { status: 'ready', events: log, retry: vi.fn() };
    renderRoute();

    await waitFor(() => {
      expect(screen.getByTestId('audience-graph-root')).toBeTruthy();
    });
    // Head-landing default (Constraint §3 / ADR 0045): the cursor seeds at
    // the head, so the renderer is fed the whole-log prefix (every event has
    // `sequence <= head`). The container filters, so the array is a new
    // identity — assert by length, not reference.
    expect(capturedGraphProps).not.toBeNull();
    expect(capturedGraphProps?.events).toHaveLength(log.length);
    expect(capturedGraphProps?.instanceKey).toBe(SESSION_ID);

    // The playback controls render only in the `ready` branch: play/pause +
    // step-back + step-forward + the position readout (head-seeded).
    expect(screen.getByTestId('audience-replay-play')).toBeTruthy();
    expect(screen.getByTestId('audience-replay-step-back')).toBeTruthy();
    expect(screen.getByTestId('audience-replay-step-forward')).toBeTruthy();
    const status = screen.getByTestId('audience-replay-position');
    expect(status.getAttribute('data-position')).toBe(String(log.length));
    expect(status.getAttribute('data-head')).toBe(String(log.length));
  });

  it('(b) loading: renders the loading affordance', () => {
    mockLog = { status: 'loading', events: [], retry: vi.fn() };
    renderRoute();
    expect(screen.getByTestId('audience-replay-loading')).toBeTruthy();
    expect(screen.queryByTestId('audience-graph-root')).toBeNull();
  });

  it('(c) not-found + unauthenticated: renders the PrivateSessionCta sign-in wall', async () => {
    mockLog = { status: 'not-found', events: [], retry: vi.fn() };
    renderRoute(anonymousAuth);
    const cta = await screen.findByTestId('audience-private-session-cta');
    expect(cta).toBeTruthy();
    const loginLink = cta.querySelector('a');
    expect(loginLink?.getAttribute('href')).toBe('/api/auth/login');
    // No graph for a viewer who cannot load the log.
    expect(screen.queryByTestId('audience-graph-root')).toBeNull();
  });

  it('(d) error + authenticated: renders the unavailable message + a working retry (no CTA)', async () => {
    const retry = vi.fn();
    mockLog = { status: 'error', events: [], retry };
    renderRoute(authenticatedAuth);

    expect(screen.getByTestId('audience-replay-unavailable')).toBeTruthy();
    // The CTA renders null for an authenticated viewer (Decision §5).
    expect(screen.queryByTestId('audience-private-session-cta')).toBeNull();

    const retryButton = screen.getByTestId('audience-replay-retry');
    retryButton.click();
    await waitFor(() => {
      expect(retry).toHaveBeenCalledTimes(1);
    });
  });

  it('(e) error + unauthenticated: still surfaces the sign-in wall (not-visible viewer)', async () => {
    mockLog = { status: 'error', events: [], retry: vi.fn() };
    renderRoute(anonymousAuth);
    // The 401 for an anonymous request maps to `error`; the existence-non-
    // leak posture funnels that viewer to the sign-in CTA, same as the
    // live route.
    expect(await screen.findByTestId('audience-private-session-cta')).toBeTruthy();
  });

  // replay_url_position_loading (Acceptance §2): the end-to-end unit pin that
  // `useAudienceLogPosition()` is read at the route and threaded through to
  // the container's seed. The real hook reads React Router's search params, so
  // the `?position=` carried by `MemoryRouter`'s initial entry exercises the
  // hook → prop → `useState` seeder chain (no extra mock).
  it('(f) ?position=<mid>: seeds the container readout at the URL-supplied position', async () => {
    const log = makeLog(); // sequences 1..3, head = 3
    mockLog = { status: 'ready', events: log, retry: vi.fn() };
    renderRoute(authenticatedAuth, `/replay/${SESSION_ID}?position=2`);

    const status = await screen.findByTestId('audience-replay-position');
    expect(status.getAttribute('data-position')).toBe('2');
    expect(status.getAttribute('data-head')).toBe(String(log.length));
    // The graph opens at the prefix `<= 2`, not the head.
    expect(capturedGraphProps?.events).toHaveLength(2);
  });

  it('(g) no ?position: seeds at the head (the head-landing default is preserved)', async () => {
    const log = makeLog();
    mockLog = { status: 'ready', events: log, retry: vi.fn() };
    renderRoute(authenticatedAuth); // default entry has no `?position`

    const status = await screen.findByTestId('audience-replay-position');
    expect(status.getAttribute('data-position')).toBe(String(log.length));
    expect(capturedGraphProps?.events).toHaveLength(log.length);
  });

  it('(h) out-of-range ?position: clamps to the head', async () => {
    const log = makeLog();
    mockLog = { status: 'ready', events: log, retry: vi.fn() };
    renderRoute(authenticatedAuth, `/replay/${SESSION_ID}?position=999999`);

    const status = await screen.findByTestId('audience-replay-position');
    expect(status.getAttribute('data-position')).toBe(String(log.length));
    expect(capturedGraphProps?.events).toHaveLength(log.length);
  });

  // sl_replay_go_live (Acceptance §3): the "go live" overlay seam pinned at
  // the integration boundary — the route derives `isLive` from the loaded log
  // (Decision §D2/§D3) and the container renders the link only when the
  // session is still live. Drives the real `events → isSessionLive → isLive
  // prop → AudienceGoLiveLink` chain (the helper itself is unit-pinned in
  // `replay/sessionLiveness.test.ts`).
  it('(i) live log: the go-live return link renders, pointing at the live audience panel', async () => {
    const log = makeLog(); // no `session-ended` → live
    mockLog = { status: 'ready', events: log, retry: vi.fn() };
    renderRoute(authenticatedAuth);

    const link = await screen.findByTestId('audience-go-live-link');
    expect(link.getAttribute('href')).toBe(`/a/sessions/${SESSION_ID}`);
  });

  it('(j) ended log: the go-live link is absent — there is no live feed to return to', async () => {
    // The same head log with a trailing `session-ended` flips liveness off.
    const endedLog: readonly Event[] = [
      ...makeLog(),
      {
        id: '00000000-0000-4000-8000-0000000000ee',
        sequence: 4,
        kind: 'session-ended',
        actor: CALLER_USER_ID,
        createdAt: '2026-06-05T00:01:00.000Z',
        payload: { ended_at: '2026-06-05T00:01:00.000Z' },
      } as unknown as Event,
    ];
    mockLog = { status: 'ready', events: endedLog, retry: vi.fn() };
    renderRoute(authenticatedAuth);

    // The playback surface still mounts (ended sessions are replayable); only
    // the go-live overlay is gone.
    await screen.findByTestId('audience-replay-position');
    expect(screen.queryByTestId('audience-go-live-link')).toBeNull();
  });
});
