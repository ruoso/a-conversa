// Tests for `<EndSessionConfirmModal>` — the confirm-before-end overlay.
//
// Refinement: tasks/refinements/session_lifecycle/sl_mod_end_action.md
//
// Per ADR 0022 these are committed Vitest cases. They lock in:
//
//   (a) Renders with `data-testid="end-session-confirm-modal"` /
//       `role="dialog"` / `aria-modal="true"` / labelled title.
//   (b) Cancel button is focused on mount (safe default for a
//       destructive confirm).
//   (c) Escape calls `close()` when not in-flight; no-op when in-flight.
//   (d) Backdrop click calls `close()`; no-op inside the card; no-op
//       when in-flight.
//   (e) Cancel button calls `close()`; neither Escape, Cancel nor
//       backdrop issue any request.
//   (f) Confirm issues `POST /api/sessions/:id/end` with
//       `credentials: 'include'` and NO body; on a 200 the dialog closes.
//   (g) On a 409 `session-already-ended` the dialog stays open and shows
//       the localized already-ended message in a `role="alert"` carrying
//       `data-error-code="session-already-ended"`.
//   (h) On a 403 / 404 / network failure it shows the generic fallback.
//   (i) The in-flight state disables Confirm + Cancel and blocks Escape.
//   (j) Per-locale parity (en-US / pt-BR / es-419) resolves the modal keys.

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import i18next from 'i18next';

import { createI18nInstance } from '@a-conversa/shell';

import {
  EndSessionConfirmModal,
  resolveEndSessionErrorMessage,
  type FetchLike,
} from './EndSessionConfirmModal';
import { resetEndSessionFlowStore, useEndSessionFlowStore } from './useEndSessionFlowStore';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';

interface FetchCall {
  readonly input: string;
  readonly init: RequestInit | undefined;
}

interface StubResult {
  readonly fetchImpl: FetchLike;
  readonly calls: FetchCall[];
}

function makeFetch(resolver: () => Promise<Pick<Response, 'ok' | 'status' | 'json'>>): StubResult {
  const calls: FetchCall[] = [];
  const fetchImpl: FetchLike = (input, init) => {
    calls.push({ input, init });
    return resolver();
  };
  return { fetchImpl, calls };
}

function jsonResponse(
  ok: boolean,
  status: number,
  body: unknown,
): Pick<Response, 'ok' | 'status' | 'json'> {
  return { ok, status, json: () => Promise.resolve(body) };
}

async function renderModal(stub: StubResult): Promise<void> {
  await act(() => {
    render(<EndSessionConfirmModal sessionId={SESSION_ID} fetchImpl={stub.fetchImpl} />);
    return Promise.resolve();
  });
}

beforeAll(async () => {
  await createI18nInstance('en-US');
});

beforeEach(async () => {
  resetEndSessionFlowStore();
  // The Mount only renders the modal when the flow is open; mirror that
  // here so `close()` (which only resets when open) actually fires.
  useEndSessionFlowStore.getState().open();
  await i18next.changeLanguage('en-US');
});

afterEach(() => {
  cleanup();
  resetEndSessionFlowStore();
});

describe('EndSessionConfirmModal — accessible shell', () => {
  it('renders as a labelled modal dialog', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, {})));
    await renderModal(stub);
    const dialog = screen.getByTestId('end-session-confirm-modal');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('end-session-confirm-title');
    expect(screen.getByText('End this session?')).toBeTruthy();
  });

  it('focuses the Cancel button on mount', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, {})));
    await renderModal(stub);
    expect(document.activeElement).toBe(screen.getByTestId('end-session-confirm-cancel'));
  });
});

describe('EndSessionConfirmModal — close paths issue no request', () => {
  it('Cancel closes the dialog without fetching', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, {})));
    await renderModal(stub);
    act(() => {
      fireEvent.click(screen.getByTestId('end-session-confirm-cancel'));
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(false);
    expect(stub.calls).toHaveLength(0);
  });

  it('Escape closes the dialog without fetching', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, {})));
    await renderModal(stub);
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(false);
    expect(stub.calls).toHaveLength(0);
  });

  it('backdrop click closes; a click inside the card does not', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, {})));
    await renderModal(stub);
    // Click inside the card (the title) — no close.
    act(() => {
      fireEvent.mouseDown(screen.getByTestId('end-session-confirm-cancel'));
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
    // Click the backdrop root itself — closes.
    const backdrop = screen.getByTestId('end-session-confirm-modal');
    act(() => {
      fireEvent.mouseDown(backdrop);
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(false);
    expect(stub.calls).toHaveLength(0);
  });
});

describe('EndSessionConfirmModal — confirm issues the end POST', () => {
  it('confirming POSTs to /api/sessions/:id/end with credentials and no body, then closes on 200', async () => {
    const stub = makeFetch(() => Promise.resolve(jsonResponse(true, 200, { endedAt: 'now' })));
    await renderModal(stub);
    await act(async () => {
      fireEvent.click(screen.getByTestId('end-session-confirm-submit'));
      await Promise.resolve();
    });
    expect(stub.calls).toHaveLength(1);
    const call = stub.calls[0]!;
    expect(call.input).toBe(`/api/sessions/${SESSION_ID}/end`);
    expect(call.init?.method).toBe('POST');
    expect(call.init?.credentials).toBe('include');
    expect(call.init?.body).toBeUndefined();
    await waitFor(() => {
      expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(false);
    });
  });

  it('on 409 session-already-ended the dialog stays open with a localized alert', async () => {
    const stub = makeFetch(() =>
      Promise.resolve(jsonResponse(false, 409, { error: { code: 'session-already-ended' } })),
    );
    await renderModal(stub);
    await act(async () => {
      fireEvent.click(screen.getByTestId('end-session-confirm-submit'));
      await Promise.resolve();
    });
    const alert = await screen.findByTestId('end-session-confirm-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.getAttribute('data-error-code')).toBe('session-already-ended');
    expect(alert.textContent).toBe('This session has already ended.');
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
  });

  it('on a 403 the dialog shows the generic fallback message', async () => {
    const stub = makeFetch(() =>
      Promise.resolve(jsonResponse(false, 403, { error: { code: 'not-a-moderator' } })),
    );
    await renderModal(stub);
    await act(async () => {
      fireEvent.click(screen.getByTestId('end-session-confirm-submit'));
      await Promise.resolve();
    });
    const alert = await screen.findByTestId('end-session-confirm-error');
    expect(alert.getAttribute('data-error-code')).toBe('not-a-moderator');
    expect(alert.textContent).toBe('Could not end the session — please try again.');
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
  });

  it('on a network failure the dialog shows the generic fallback message', async () => {
    const stub = makeFetch(() => Promise.reject(new Error('offline')));
    await renderModal(stub);
    await act(async () => {
      fireEvent.click(screen.getByTestId('end-session-confirm-submit'));
      await Promise.resolve();
    });
    const alert = await screen.findByTestId('end-session-confirm-error');
    expect(alert.getAttribute('data-error-code')).toBe('network');
    expect(alert.textContent).toBe('Could not end the session — please try again.');
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
  });
});

describe('EndSessionConfirmModal — in-flight guard', () => {
  it('blocks dismissal and disables the buttons while the request is outstanding', async () => {
    // A fetch that never settles — the modal stays in-flight.
    const stub = makeFetch(() => new Promise(() => undefined));
    await renderModal(stub);
    await act(async () => {
      fireEvent.click(screen.getByTestId('end-session-confirm-submit'));
      await Promise.resolve();
    });

    const submit = screen.getByTestId<HTMLButtonElement>('end-session-confirm-submit');
    const cancel = screen.getByTestId<HTMLButtonElement>('end-session-confirm-cancel');
    expect(submit.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    expect(submit.getAttribute('data-end-session-state')).toBe('in-flight');
    expect(submit.textContent).toBe('Ending…');

    // Escape is a no-op while in-flight.
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(useEndSessionFlowStore.getState().isConfirmOpen).toBe(true);
    // A second confirm click does not issue a second request.
    act(() => {
      fireEvent.click(submit);
    });
    expect(stub.calls).toHaveLength(1);
  });
});

describe('EndSessionConfirmModal — error resolver', () => {
  it('maps session-already-ended to the already-ended key, everything else to generic', async () => {
    await i18next.changeLanguage('en-US');
    const t = (key: string): string => i18next.t(key);
    expect(resolveEndSessionErrorMessage({ code: 'session-already-ended' }, t)).toBe(
      'This session has already ended.',
    );
    expect(resolveEndSessionErrorMessage({ code: 'not-a-moderator' }, t)).toBe(
      'Could not end the session — please try again.',
    );
    expect(resolveEndSessionErrorMessage({ code: 'network' }, t)).toBe(
      'Could not end the session — please try again.',
    );
  });
});

describe('EndSessionConfirmModal — i18n catalog parity', () => {
  const KEYS = [
    'moderator.endSessionConfirm.title',
    'moderator.endSessionConfirm.body',
    'moderator.endSessionConfirm.confirmLabel',
    'moderator.endSessionConfirm.inFlightLabel',
    'moderator.endSessionConfirm.cancelLabel',
    'moderator.endSessionConfirm.errors.alreadyEnded',
    'moderator.endSessionConfirm.errors.generic',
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
});
