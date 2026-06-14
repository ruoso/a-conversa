// Unit coverage for the solo badge (sp_discovery_badge acceptance criterion):
// the localized rendered label, the accessible label the badge exposes, the
// `data-*` hooks, and the `not-solo ⟶ null` paths (`false` and `undefined`).
//
// Refinement: tasks/refinements/solo_prep/sp_discovery_badge.md

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';

import { SoloSessionBadge } from './SoloSessionBadge';
import { getTestI18n, renderWithProviders } from '../testing/renderWithProviders';

beforeAll(async () => {
  await getTestI18n();
});

afterEach(async () => {
  cleanup();
  const i18n = await getTestI18n();
  await i18n.changeLanguage('en-US');
});

describe('SoloSessionBadge', () => {
  it('renders the localized solo label with an accessible label and data hooks', () => {
    renderWithProviders(<SoloSessionBadge solo={true} />);

    const badge = screen.getByTestId('solo-session-badge');
    expect(badge.textContent).toBe('Solo prep');
    expect(badge.getAttribute('data-solo')).toBe('true');
    const ariaLabel = badge.getAttribute('aria-label');
    expect(ariaLabel).toBeTruthy();
    expect(ariaLabel).toContain('solo prep');
    // A missing key would surface the dotted path instead of resolved text.
    expect(badge.textContent).not.toContain('discovery.');
  });

  it('renders nothing when the row is not solo', () => {
    renderWithProviders(<SoloSessionBadge solo={false} />);
    expect(screen.queryByTestId('solo-session-badge')).toBeNull();
  });

  it('renders nothing when the solo flag is undefined (unresolved correlation)', () => {
    renderWithProviders(<SoloSessionBadge solo={undefined} />);
    expect(screen.queryByTestId('solo-session-badge')).toBeNull();
  });
});
