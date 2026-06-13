// Tests for `<ReplayLinkAction>` — the replay affordance in the operate
// right sidebar.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_link_moderator.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in:
//   - the stable `data-testid="replay-link-action"`,
//   - the localized label + aria-label,
//   - keyboard-focusability (it is a real `<a href>`, role `link`),
//   - the exact `href` (`/a/replay/${sessionId}`, locale-unprefixed),
//   - the new-tab contract: `target="_blank"` + `rel` containing
//     `noopener` (does-not-replace-operate, Decision §D1),
//   - per-locale label round-trip + i18n key parity (en-US / pt-BR / es-419).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render as rtlRender, screen, type RenderResult } from '@testing-library/react';
import { act, type ReactElement } from 'react';
import i18next from 'i18next';

import { createI18nInstance } from '@a-conversa/shell';

import { ReplayLinkAction } from './ReplayLinkAction';

const SESSION_ID = '11111111-2222-4333-8444-555555555555';

async function render(ui: ReactElement): Promise<RenderResult> {
  let result!: RenderResult;
  await act(() => {
    result = rtlRender(ui);
    return Promise.resolve();
  });
  return result;
}

beforeEach(async () => {
  await createI18nInstance('en-US');
  await i18next.changeLanguage('en-US');
});

afterEach(() => {
  cleanup();
});

describe('ReplayLinkAction — render', () => {
  it('renders with the stable data-testid', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    expect(screen.getByTestId('replay-link-action')).toBeTruthy();
  });

  it('is exposed as a link with its localized accessible name', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByRole('link', { name: "Open this session's replay in a new tab" });
    expect(link).toBeTruthy();
  });

  it('renders the localized label text', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByTestId('replay-link-action');
    expect(link.textContent ?? '').toContain('Replay');
  });

  it('carries the localized aria-label', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByTestId('replay-link-action');
    expect(link.getAttribute('aria-label')).toBe("Open this session's replay in a new tab");
  });

  it('is keyboard-focusable', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByTestId('replay-link-action');
    link.focus();
    expect(document.activeElement).toBe(link);
  });
});

describe('ReplayLinkAction — destination + new-tab contract', () => {
  it('href is exactly /a/replay/${sessionId} (locale-unprefixed)', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByTestId('replay-link-action');
    expect(link.getAttribute('href')).toBe(`/a/replay/${SESSION_ID}`);
  });

  it('opens in a new tab without replacing operate (target=_blank, rel noopener)', async () => {
    await render(<ReplayLinkAction sessionId={SESSION_ID} />);
    const link = screen.getByTestId('replay-link-action');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel') ?? '').toContain('noopener');
  });
});

describe('ReplayLinkAction — i18n catalog parity', () => {
  const KEYS = [
    'moderator.replayLinkAction.label',
    'moderator.replayLinkAction.ariaLabel',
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
      await render(<ReplayLinkAction sessionId={SESSION_ID} />);
      labels[locale] = screen.getByTestId('replay-link-action').textContent ?? '';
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
