// Tests for `<AudienceGoLiveLink>` — the "go live" affordance mounted as a
// top-left corner overlay on the audience replay surface, returning the
// viewer to the live audience panel.
//
// Refinement: tasks/refinements/session_lifecycle/sl_replay_go_live.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in:
//   - the stable `data-testid="audience-go-live-link"`,
//   - the localized label + aria-label,
//   - keyboard-focusability (it is a real `<a href>`, role `link`),
//   - the exact `href` (`/a/sessions/${sessionId}`, locale-unprefixed),
//   - the same-tab return contract: NO `target="_blank"` (Decision §D1),
//   - per-locale label round-trip + i18n key parity (en-US / pt-BR / es-419).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render as rtlRender, screen, type RenderResult } from '@testing-library/react';
import { act, type ReactElement } from 'react';
import i18next from 'i18next';

import { createI18nInstance } from '@a-conversa/shell';

import { AudienceGoLiveLink } from './AudienceGoLiveLink';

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

describe('AudienceGoLiveLink — render', () => {
  it('renders with the stable data-testid', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    expect(screen.getByTestId('audience-go-live-link')).toBeTruthy();
  });

  it('is exposed as a link with its localized accessible name', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByRole('link', { name: 'Return to the live session' });
    expect(link).toBeTruthy();
  });

  it('renders the localized label text', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByTestId('audience-go-live-link');
    expect(link.textContent ?? '').toContain('Go live');
  });

  it('carries the localized aria-label', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByTestId('audience-go-live-link');
    expect(link.getAttribute('aria-label')).toBe('Return to the live session');
  });

  it('is keyboard-focusable', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByTestId('audience-go-live-link');
    link.focus();
    expect(document.activeElement).toBe(link);
  });
});

describe('AudienceGoLiveLink — destination + same-tab contract', () => {
  it('href is exactly /a/sessions/${sessionId} (locale-unprefixed)', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByTestId('audience-go-live-link');
    expect(link.getAttribute('href')).toBe(`/a/sessions/${SESSION_ID}`);
  });

  it('returns in the same tab — no target="_blank" (Decision §D1)', async () => {
    await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
    const link = screen.getByTestId('audience-go-live-link');
    expect(link.getAttribute('target')).toBeNull();
  });
});

describe('AudienceGoLiveLink — i18n catalog parity', () => {
  const KEYS = ['audience.goLiveLink.label', 'audience.goLiveLink.ariaLabel'] as const;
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
      await render(<AudienceGoLiveLink sessionId={SESSION_ID} />);
      labels[locale] = screen.getByTestId('audience-go-live-link').textContent ?? '';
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
