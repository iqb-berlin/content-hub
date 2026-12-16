import { PackageSwitchError } from '../core/services/package-switch-lock';

type LoginFailure = PackageSwitchError | { status?: number; error?: { message?: unknown } };

export function credentialLoginError(response: LoginFailure | null): string {
  if (response instanceof PackageSwitchError) return response.message;
  if (response?.status === 429)
    return 'Zu viele Anmeldeversuche. Bitte versuchen Sie es später erneut.';

  switch (response?.error?.message) {
    case 'Invalid credentials':
      return 'Benutzername oder Kennwort ist falsch.';
    case 'No credential-based access configured for this AP':
      return 'Für dieses Paket ist keine Anmeldung mit Zugangsdaten eingerichtet.';
    case 'Access period has not started yet':
      return 'Der Zugangszeitraum für dieses Paket hat noch nicht begonnen.';
    case 'Access period has expired':
      return 'Der Zugangszeitraum für dieses Paket ist abgelaufen.';
    default:
      return response?.status === 401
        ? 'Anmeldung fehlgeschlagen. Bitte prüfen Sie die Zugangsdaten für dieses Paket.'
        : 'Anmeldung fehlgeschlagen. Bitte versuchen Sie es erneut.';
  }
}
