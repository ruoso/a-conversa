// Tests for `<RestartSessionActionButton>` — the session-restart trigger
// affordance in the operate right sidebar, including its visibility gate.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_restart_action.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in:
//   - the visibility GATE (Decision §D3 / §D4): the button renders ONLY
//     when the WS event log marks the session currently ended — present
//     for a `[…, session-ended]` log, absent for a live/lobby log and for
//     a `[…, session-ended, session-restarted]` log;
//   - the stable `data-testid="restart-session-action-button"`,
//   - the localized label + aria-label (when shown),
//   - keyboard-focusability,
//   - clicking dispatches `useRestartSessionFlowStore.open()` (idempotent),
//   - per-locale label round-trip (en-US / pt-BR / es-419).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  type RenderResult,
} from '@testing-library/react';
import { act, type ReactElement } from 'react';
import i18next from 'i18next';

import { createI18nInstance } from '@a-conversa/shell';
import type { Event } from '@a-conversa/shared-types';

import { RestartSessionActionButton } from './RestartSessionActionButton';
import {
  resetRestartSessionFlowStore,
  useRestartSessionFlowStore,
} from './useRestartSessionFlowStore';
import { useWsStore } from '../ws/wsStore';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';

function endedEvent(seq: number): Event {
  return {
    id: `00000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`,
    sessionId: SESSION_ID,
    sequence: seq,
    kind: 'session-ended',
    actor: ACTOR,
    payload: { ended_at: '2026-06-13T00:00:00.000Z' },
    createdAt: '2026-06-13T00:00:00.000Z',
  };
}

function restartedEvent(seq: number): Event {
  return {
    id: `00000000-0000-4000-8000-${(0x100000 + seq).toString(16).padStart(12, '0')}`,
    sessionId: SESSION_ID,
    sequence: seq,
    kind: 'session-restarted',
    actor: ACTOR,
    payload: {},
    createdAt: '2026-06-13T00:00:00.000Z',
  };
}

/** Seed the WS event log so the session reads as "currently ended". */
function seedEnded(): void {
  useWsStore.getState().applyEvent(endedEvent(1));
}

async function render(ui: ReactElement): Promise<RenderResult> {
  let result!: RenderResult;
  await act(() => {
    result = rtlRender(ui);
    return Promise.resolve();
  });
  return result;
}

beforeEach(async () => {
  resetRestartSessionFlowStore();
  useWsStore.getState().reset();
  await createI18nInstance('en-US');
  await i18next.changeLanguage('en-US');
});

afterEach(() => {
  cleanup();
  resetRestartSessionFlowStore();
  useWsStore.getState().reset();
});

describe('RestartSessionActionButton — visibility gate (Decision §D3 / §D4)', () => {
  it('does not render for a live/lobby log with no lifecycle events', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    expect(screen.queryByTestId('restart-session-action-button')).toBeNull();
  });

  it('renders when the latest lifecycle event is session-ended', async () => {
    seedEnded();
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    expect(screen.getByTestId('restart-session-action-button')).toBeTruthy();
  });

  it('does not render after a session-restarted follows the session-ended', async () => {
    useWsStore.getState().applyEvent(endedEvent(1));
    useWsStore.getState().applyEvent(restartedEvent(2));
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    expect(screen.queryByTestId('restart-session-action-button')).toBeNull();
  });
});

describe('RestartSessionActionButton — render (when shown)', () => {
  beforeEach(() => {
    seedEnded();
  });

  it('renders the localized label text', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    const button = screen.getByTestId('restart-session-action-button');
    expect(button.textContent ?? '').toContain('Restart session');
  });

  it('carries the localized aria-label', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    const button = screen.getByTestId('restart-session-action-button');
    expect(button.getAttribute('aria-label')).toBe('Restart this session');
  });

  it('is keyboard-focusable', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    const button = screen.getByTestId('restart-session-action-button');
    button.focus();
    expect(document.activeElement).toBe(button);
  });
});

describe('RestartSessionActionButton — click dispatches open()', () => {
  beforeEach(() => {
    seedEnded();
  });

  it('clicking the button flips isConfirmOpen to true', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    expect(useRestartSessionFlowStore.getState().isConfirmOpen).toBe(false);
    act(() => {
      fireEvent.click(screen.getByTestId('restart-session-action-button'));
    });
    expect(useRestartSessionFlowStore.getState().isConfirmOpen).toBe(true);
  });

  it('a second click while already open is a no-op (open is idempotent)', async () => {
    await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
    act(() => {
      fireEvent.click(screen.getByTestId('restart-session-action-button'));
    });
    const after1 = useRestartSessionFlowStore.getState();
    act(() => {
      fireEvent.click(screen.getByTestId('restart-session-action-button'));
    });
    const after2 = useRestartSessionFlowStore.getState();
    expect(after2.isConfirmOpen).toBe(true);
    expect(after2).toBe(after1);
  });
});

describe('RestartSessionActionButton — i18n catalog parity', () => {
  const KEYS = [
    'moderator.restartSessionAction.label',
    'moderator.restartSessionAction.ariaLabel',
  ] as const;
  const LOCALES = ['en-US', 'pt-BR', 'es-419'] as const;

  for (const locale of LOCALES) {
    for (const key of KEYS) {
      it(`resolves ${key} to a non-empty string in ${locale}`, async () => {
        await i18next.changeLanguage(locale);
        const value = i18next.t(key);
        expect(value).toBeTruthy();
        expect(value).not.toBe(key);
        expect(value).not.toContain('[t-missing]');
        await i18next.changeLanguage('en-US');
      });
    }
  }

  it('per-locale render: label is distinct between en-US / pt-BR / es-419', async () => {
    const labels: Record<string, string> = {};
    for (const locale of LOCALES) {
      await act(async () => {
        await i18next.changeLanguage(locale);
      });
      cleanup();
      useWsStore.getState().reset();
      seedEnded();
      await render(<RestartSessionActionButton sessionId={SESSION_ID} />);
      labels[locale] = screen.getByTestId('restart-session-action-button').textContent ?? '';
    }
    expect(labels['en-US']).toBeTruthy();
    expect(labels['pt-BR']).toBeTruthy();
    expect(labels['es-419']).toBeTruthy();
    expect(labels['en-US']).not.toBe(labels['pt-BR']);
    expect(labels['en-US']).not.toBe(labels['es-419']);
    await act(async () => {
      await i18next.changeLanguage('en-US');
    });
  });
});
