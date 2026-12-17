import { describe, expect, it } from 'vitest';
import { PackageSwitchError } from '../core/services/package-switch-lock';
import { credentialLoginError, focusPasswordAfterLoginError } from './credential-login-error';

describe('credentialLoginError', () => {
  it('keeps actionable package switch messages', () => {
    const message = 'In einem anderen Tab sind noch Kommentare offen.';
    expect(credentialLoginError(new PackageSwitchError(message))).toBe(message);
  });

  it.each([
    ['Invalid credentials', 'Benutzername oder Kennwort ist falsch.'],
    [
      'No credential-based access configured for this AP',
      'Für dieses Paket ist keine Anmeldung mit Zugangsdaten eingerichtet.',
    ],
    [
      'Access period has not started yet',
      'Der Zugangszeitraum für dieses Paket hat noch nicht begonnen.',
    ],
    ['Access period has expired', 'Der Zugangszeitraum für dieses Paket ist abgelaufen.'],
    [
      'Unauthorized',
      'Anmeldung fehlgeschlagen. Bitte prüfen Sie die Zugangsdaten für dieses Paket.',
    ],
  ])('translates %s', (message, expected) => {
    expect(credentialLoginError({ status: 401, error: { message } })).toBe(expected);
  });

  it('distinguishes rate limits from other errors without displaying raw server messages', () => {
    expect(credentialLoginError({ status: 429 })).toContain('Zu viele Anmeldeversuche');
    expect(credentialLoginError({ status: 500, error: { message: 'Internal error' } })).toBe(
      'Anmeldung fehlgeschlagen. Bitte versuchen Sie es erneut.',
    );
  });
});

describe('focusPasswordAfterLoginError', () => {
  it('returns focus from the submit button but respects a move to the username field', () => {
    const form = document.createElement('form');
    const username = document.createElement('input');
    const password = document.createElement('input');
    password.type = 'password';
    const submit = document.createElement('button');
    submit.type = 'submit';
    form.append(username, password, submit);
    document.body.append(form);
    try {
      submit.focus();
      focusPasswordAfterLoginError(password);
      expect(document.activeElement).toBe(password);

      username.focus();
      focusPasswordAfterLoginError(password);
      expect(document.activeElement).toBe(username);
    } finally {
      form.remove();
    }
  });
});
