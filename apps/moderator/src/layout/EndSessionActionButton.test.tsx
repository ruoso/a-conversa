// Tests for `<EndSessionActionButton>` — the session-end trigger
// affordance in the operate right sidebar.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in:
//   - the stable `data-testid="end-session-action-button"`,
//   - the localized label + aria-label,
//   - keyboard-focusability,
//   - clicking dispatches `useEndSessionFlowStore.open()` (idempotent),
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

import { EndSessionActionButton } from './EndSessionActionButton';
import { resetEndSessionFlowStore, useEndSessionFlowStore } from './useEndSessionFlowStore';

async function render(ui: ReactElement): Promise<RenderResult> {
  let result!: RenderResult;
  await act(() => {
    result = rtlRender(ui);
    return Promise.resolve();
  });
  return result;
}

beforeEach(async () => {
  resetEndSessionFlowStore();
  await createI18nInstance('en-US');
  await i18next.changeLanguage('en-US');
});

afterEach(() => {
  cleanup();
  resetEndSessionFlowStore();
});

describe('EndSessionActionButton — render', () => {
  it('renders with the stable data-testid', async () => {
    await render(<EndSessionActionButton />);
    expect(screen.getByTestId('end-session-action-button')).toBeTruthy();
  });

  it('renders the localized label text', async () => {
    await render(<EndSessionActionButton />);
    const button = screen.getByTestId('end-session-action-button');
    expect(button.textContent ?? '').toContain('End session');
  });

  it('carries the localized aria-label', async () => {
    await render(<EndSessionActionButton />);
    const button = screen.getByTestId('end-session-action-button');
    expect(button.getAttribute('aria-label')).toBe('End this session');
  });

  it('is keyboard-focusable', async () => {
    await render(<EndSessionActionButton />);
    const button = screen.getByTestId('end-session-action-button');
    button.focus();
    expect(document.activeElement).toBe(button);
  });
});

describe('EndSessionActionButton — click dispatches open()', () => {
  it('clicking the button flips isConfirmOpen to true', async () => {
    await render(<EndSessionActionButton />);
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(false);
    act(() => {
      fireEvent.click(screen.getByTestId('end-session-action-button'));
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
  });

  it('a second click while already open is a no-op (open is idempotent)', async () => {
    await render(<EndSessionActionButton />);
    act(() => {
      fireEvent.click(screen.getByTestId('end-session-action-button'));
    });
    const after1 = useEndSessionFlowStore.getState();
    act(() => {
      fireEvent.click(screen.getByTestId('end-session-action-button'));
    });
    const after2 = useEndSessionFlowStore.getState();
    expect(after2.isConfirmOpen).toBe(true);
    expect(after2).toBe(after1);
  });
});

describe('EndSessionActionButton — i18n catalog parity', () => {
  const KEYS = [
    'moderator.endSessionAction.label',
    'moderator.endSessionAction.ariaLabel',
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
      await render(<EndSessionActionButton />);
      labels[locale] = screen.getByTestId('end-session-action-button').textContent ?? '';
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
