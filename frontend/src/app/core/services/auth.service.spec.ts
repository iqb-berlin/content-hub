import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import type { CredentialLoginResponse, UserProfile } from '../models/api.models';
import { PendingPersonalSessionStorageService } from './pending-personal-session-storage.service';

function createJwt(sub: string, type = 'user', apId = '', lifetimeSeconds = 3600): string {
  const payload = btoa(
    JSON.stringify({
      sub,
      type,
      apId,
      exp: Math.floor(Date.now() / 1000) + lifetimeSeconds,
    }),
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `header.${payload}.signature`;
}

describe('AuthService', () => {
  let service: AuthService;
  let httpClientMock: {
    post: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
  };
  let broadcastChannelMock: {
    postMessage: ReturnType<typeof vi.fn>;
    onmessage: ((event: MessageEvent) => void) | null;
  };
  let pendingPersonalSessionStorage: PendingPersonalSessionStorageService;

  const mockUserProfile: UserProfile = {
    id: '1',
    username: 'testuser',
    displayName: 'Test User',
    isAppAdmin: true,
    apRoles: [],
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();

    broadcastChannelMock = {
      postMessage: vi.fn(),
      onmessage: null,
    };

    class BroadcastChannelMock {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage = broadcastChannelMock.postMessage;
      constructor() {
        setTimeout(() => {
          broadcastChannelMock = this as any;
        }, 0);
      }
    }

    vi.stubGlobal('BroadcastChannel', BroadcastChannelMock);

    httpClientMock = {
      post: vi.fn().mockReturnValue(of({})),
      get: vi.fn().mockReturnValue(of(mockUserProfile)),
    };
    pendingPersonalSessionStorage = new PendingPersonalSessionStorageService();
    service = new AuthService(httpClientMock as any, pendingPersonalSessionStorage);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('only invalidates the package view when its package or reviewer changes', () => {
    localStorage.setItem('ch_token', createJwt('reviewer', 'credential', 'ap1'));
    service.trackPackageView('ap1');
    service.expireCredentialSession();
    expect(service.packageViewReplaced).toBe(false);
    localStorage.setItem('ch_token', createJwt('reviewer', 'credential', 'ap1', 7200));
    expect(service.packageViewReplaced).toBe(false);
    localStorage.setItem('ch_token', createJwt('other', 'credential', 'ap1'));
    expect(service.packageViewReplaced).toBe(true);
    localStorage.setItem('ch_token', createJwt('reviewer', 'credential', 'ap2'));
    expect(service.packageViewReplaced).toBe(true);
    service.trackPackageView(null);
    expect(service.packageViewReplaced).toBe(false);
  });

  it('leaves an unrelated public package open when the credential login changes', () => {
    localStorage.setItem('ch_token', createJwt('reviewer', 'credential', 'ap1'));
    service.trackPackageView('public');
    localStorage.setItem('ch_token', createJwt('other', 'credential', 'ap2'));
    expect(service.packageViewReplaced).toBe(false);
  });

  describe('initFromStorage', () => {
    it('should not load profile during construction, even when token exists', () => {
      localStorage.setItem('ch_token', 'persisted-token');
      const localHttpMock = {
        post: vi.fn().mockReturnValue(of({})),
        get: vi.fn().mockReturnValue(of(mockUserProfile)),
      };

      const constructedService = new AuthService(
        localHttpMock as any,
        pendingPersonalSessionStorage,
      );

      expect(localHttpMock.get).not.toHaveBeenCalled();
      expect(constructedService.currentUser).toBeNull();
    });

    it('should load profile when token exists in storage', () => {
      localStorage.setItem('ch_token', 'persisted-token');
      httpClientMock.get.mockReturnValue(of(mockUserProfile));

      service.initFromStorage();

      expect(httpClientMock.get).toHaveBeenCalledWith('/api/auth/profile');
      expect(service.currentUser).toEqual(mockUserProfile);
    });

    it('should restore credential tokens without loading a user profile', () => {
      const credentialToken = createJwt('credential-1', 'credential', 'ap1');
      localStorage.setItem('ch_token', credentialToken);
      localStorage.setItem('ch_auth_type', 'oidc');
      localStorage.setItem('ch_oidc_id_token', 'stale-id-token');
      localStorage.setItem('ch_oidc_access_token', 'stale-access-token');
      localStorage.setItem('ch_oidc_refresh_token', 'stale-refresh-token');

      service.initFromStorage();

      expect(httpClientMock.get).not.toHaveBeenCalled();
      expect(localStorage.getItem('ch_token')).toBe(credentialToken);
      expect(localStorage.getItem('ch_auth_type')).toBe('credential');
      expect(localStorage.getItem('ch_oidc_id_token')).toBeNull();
      expect(localStorage.getItem('ch_oidc_access_token')).toBeNull();
      expect(localStorage.getItem('ch_oidc_refresh_token')).toBeNull();
      expect(service.isLoggedIn).toBe(true);
      expect(service.currentUser).toBeNull();
    });

    it('expires package access without treating pending edits as an explicit logout', () => {
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1', -1));
      localStorage.setItem('ch_auth_type', 'credential');
      service.initFromStorage();

      expect(service.getToken()).toBeNull();
      expect(localStorage.getItem('ch_auth_type')).toBeNull();
      expect(service.isLoggedIn).toBe(false);
      expect(service.packageSessionExpired).toBe(true);
      expect(service.credentialApId).toBeNull();
      expect(httpClientMock.get).not.toHaveBeenCalled();
      expect(broadcastChannelMock.postMessage).not.toHaveBeenCalled();
      service.clearSession();
      expect(service.hasCredentialSession).toBe(false);
      expect(service.packageSessionExpired).toBe(false);
    });

    it('stops showing an active package at expiry without applying the OIDC refresh leeway', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1', 1));
      service.initFromStorage();

      vi.advanceTimersByTime(999);
      expect(service.isLoggedIn).toBe(true);
      expect(service.credentialApId).toBe('ap1');
      vi.advanceTimersByTime(1);
      expect(service.isLoggedIn).toBe(false);
      expect(service.credentialApId).toBeNull();

      localStorage.setItem('ch_token', createJwt('b', 'oidc', '', -1));
      expect(service.isLoggedIn).toBe(true);
      expect(service.credentialSessionRemainingMs).toBeNull();
    });

    it('should skip profile load when no token exists in storage', () => {
      localStorage.removeItem('ch_token');

      service.initFromStorage();

      expect(httpClientMock.get).not.toHaveBeenCalled();
    });

    it('clears legacy local sessions immediately', () => {
      localStorage.setItem('ch_token', 'legacy-token');
      localStorage.setItem('ch_auth_type', 'local');

      service.initFromStorage();

      expect(localStorage.getItem('ch_token')).toBeNull();
      expect(localStorage.getItem('ch_auth_type')).toBeNull();
      expect(httpClientMock.get).not.toHaveBeenCalled();
    });
  });

  describe('getToken', () => {
    it('should return null when no token in localStorage', () => {
      expect(service.getToken()).toBeNull();
    });

    it('should return token from localStorage', () => {
      localStorage.setItem('ch_token', 'test-token');
      expect(service.getToken()).toBe('test-token');
    });
  });

  describe('isLoggedIn', () => {
    it('should return false when no token', () => {
      expect(service.isLoggedIn).toBe(false);
    });

    it('should return true when token exists', () => {
      localStorage.setItem('ch_token', 'test-token');
      expect(service.isLoggedIn).toBe(true);
    });
  });

  describe('isAdmin', () => {
    it('should return false when no user loaded', () => {
      expect(service.isAdmin).toBe(false);
    });
  });

  describe('hasManagedAps', () => {
    it('should return false when no user loaded', () => {
      expect(service.hasManagedAps).toBe(false);
    });

    it('should return true for app admin', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(of({ ...mockUserProfile, isAppAdmin: true, apRoles: [] }));
      service.loadProfile();

      expect(service.hasManagedAps).toBe(true);
    });

    it('should return true when user manages at least one AP', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(
        of({
          ...mockUserProfile,
          isAppAdmin: false,
          apRoles: [{ apId: 'ap1', role: 'AP_MANAGER' as const }],
        }),
      );
      service.loadProfile();

      expect(service.hasManagedAps).toBe(true);
    });

    it('should safely return false when apRoles are missing', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(
        of({
          ...mockUserProfile,
          isAppAdmin: false,
          apRoles: undefined,
        }),
      );
      service.loadProfile();

      expect(service.hasManagedAps).toBe(false);
    });
  });

  describe('currentUser', () => {
    it('should return null when no user loaded', () => {
      expect(service.currentUser).toBeNull();
    });
  });

  describe('credentialLogin', () => {
    it('allows only the same package and reviewer to renew while another tab has drafts', async () => {
      const request = vi.fn(async (_name, _options, commit) => commit(null));
      vi.stubGlobal('navigator', { locks: { request } });
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1', -1));
      service.initFromStorage();
      const login = (reviewer: string, apId: string) => {
        httpClientMock.post.mockReturnValueOnce(
          of({ accessToken: createJwt(reviewer, 'credential', apId) }),
        );
        return firstValueFrom(service.credentialLogin(apId, reviewer, 'correct'));
      };
      await expect(login('b', 'ap1')).rejects.toThrow('anderen Tab');
      await expect(login('a', 'ap2')).rejects.toThrow('anderen Tab');
      expect(service.getToken()).toBeNull();
      await login('a', 'ap1');
      expect(request).toHaveBeenCalledTimes(2);
      expect(service.credentialApId).toBe('ap1');
      expect(service.packageSessionExpired).toBe(false);
      expect(localStorage.getItem('ch_expired_package_owner')).toBeNull();
    });

    it('keeps the active package on failure and changes it only after successful login', () => {
      vi.stubGlobal(
        'confirm',
        vi.fn(() => true),
      );
      const first = createJwt('a', 'credential', 'ap1');
      localStorage.setItem('ch_token', first);
      httpClientMock.post.mockReturnValueOnce(throwError(() => ({ status: 401 })));
      service.credentialLogin('ap2', 'reader', 'incorrect').subscribe({ error: () => undefined });
      expect(service.getToken()).toBe(first);
      expect(service.credentialApId).toBe('ap1');
      httpClientMock.post.mockReturnValueOnce(
        of({ accessToken: createJwt('b', 'credential', 'ap2') }),
      );
      service.credentialLogin('ap2', 'reader', 'correct').subscribe();
      expect(service.credentialApId).toBe('ap2');
    });

    it('never replaces the shared session while another tab holds comment drafts', async () => {
      const request = vi.fn(async (_name, _options, commit) => commit(null));
      vi.stubGlobal('navigator', { locks: { request } });
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1'));
      httpClientMock.post.mockReturnValue(of({ accessToken: createJwt('b', 'credential', 'ap2') }));
      const login = () => firstValueFrom(service.credentialLogin('ap2', 'reader', 'correct'));

      await expect(login()).rejects.toThrow('anderen Tab');
      expect(service.credentialApId).toBe('ap1');
      expect(broadcastChannelMock.postMessage).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledWith(
        expect.any(String),
        { ifAvailable: true },
        expect.any(Function),
      );

      request.mockImplementationOnce(async (_name, _options, commit) => commit({}));
      await login();
      expect(service.credentialApId).toBe('ap2');
    });

    it('asks before switching if the browser cannot check other tabs', async () => {
      vi.stubGlobal('navigator', {});
      vi.stubGlobal(
        'confirm',
        vi.fn(() => false),
      );
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1'));
      httpClientMock.post.mockReturnValue(of({ accessToken: createJwt('b', 'credential', 'ap2') }));
      await expect(
        firstValueFrom(service.credentialLogin('ap2', 'reader', 'correct')),
      ).rejects.toThrow('abgebrochen');
      expect(window.confirm).toHaveBeenCalledOnce();
      expect(service.credentialApId).toBe('ap1');
    });

    it('does not undo a logout in another tab when a late login response arrives', async () => {
      localStorage.setItem('ch_token', createJwt('a', 'credential', 'ap1'));
      const response = new Subject<CredentialLoginResponse>();
      httpClientMock.post.mockReturnValue(response);
      const login = firstValueFrom(service.credentialLogin('ap2', 'reader', 'correct'));
      localStorage.removeItem('ch_token');
      response.next({
        accessToken: createJwt('b', 'credential', 'ap2'),
        apId: 'ap2',
        username: 'reader',
      });
      await expect(login).rejects.toThrow('geändert');
      expect(service.getToken()).toBeNull();
    });

    it('only treats package credentials as a package session', () => {
      localStorage.setItem('ch_token', createJwt('a', 'user', 'ap1'));
      expect(service.credentialApId).toBeNull();
      localStorage.setItem(
        'ch_token',
        'header.' + btoa(JSON.stringify({ type: 'credential', acpId: 'legacy' })) + '.signature',
      );
      expect(service.credentialApId).toBe('legacy');
    });

    it('should store token on successful credential login', () => {
      const response: CredentialLoginResponse = {
        accessToken: 'cred-token',
        apId: 'ap1',
        username: 'user',
      };
      httpClientMock.post.mockReturnValue(of(response));

      service.credentialLogin('ap1', 'user', 'pass').subscribe((res) => {
        expect(res).toEqual(response);
        expect(localStorage.getItem('ch_token')).toBe('cred-token');
        expect(localStorage.getItem('ch_auth_type')).toBe('credential');
      });

      expect(httpClientMock.post).toHaveBeenCalledWith('/api/auth/credential-login', {
        apId: 'ap1',
        username: 'user',
        password: 'pass',
      });
    });

    it('should replace a previous OIDC session on credential login', () => {
      const credentialToken = createJwt('credential-1', 'credential', 'ap1');
      localStorage.setItem('ch_auth_type', 'oidc');
      localStorage.setItem('ch_oidc_id_token', 'id-token');
      localStorage.setItem('ch_oidc_access_token', 'access-token');
      localStorage.setItem('ch_oidc_refresh_token', 'refresh-token');
      httpClientMock.post.mockReturnValue(
        of({
          accessToken: credentialToken,
          apId: 'ap1',
          username: 'reader',
        } satisfies CredentialLoginResponse),
      );

      service.credentialLogin('ap1', 'reader', 'pass').subscribe();

      expect(localStorage.getItem('ch_auth_type')).toBe('credential');
      expect(localStorage.getItem('ch_oidc_id_token')).toBeNull();
      expect(localStorage.getItem('ch_oidc_access_token')).toBeNull();
      expect(localStorage.getItem('ch_oidc_refresh_token')).toBeNull();
    });

    it('discards snapshots owned by another identity without an active explorer', () => {
      const userAToken = createJwt('user-a');
      const credentialBToken = createJwt('credential-b', 'credential', 'ap2');
      const userAIdentity = pendingPersonalSessionStorage.resolveIdentityFromToken(userAToken);
      pendingPersonalSessionStorage.set(
        'ch_item_explorer_pending_personal:ap1',
        JSON.stringify({ identity: userAIdentity, updates: [] }),
      );
      httpClientMock.post.mockReturnValue(
        of({
          accessToken: credentialBToken,
          apId: 'ap2',
          username: 'reader-b',
        } satisfies CredentialLoginResponse),
      );

      service.credentialLogin('ap2', 'reader-b', 'pass').subscribe();

      expect(pendingPersonalSessionStorage.get('ch_item_explorer_pending_personal:ap1')).toBeNull();
    });
  });

  describe('logout', () => {
    it('should remove token and clear user', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.post.mockReturnValue(of({}));

      service.logout();

      expect(localStorage.getItem('ch_token')).toBeNull();
    });

    it('should call backend logout endpoint', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.post.mockReturnValue(of({}));

      service.logout();

      expect(httpClientMock.post).toHaveBeenCalledWith('/api/auth/logout', {});
    });

    it('should clear OIDC redirect URL from sessionStorage', () => {
      localStorage.setItem('ch_token', 'test-token');
      sessionStorage.setItem('oidc_redirect_url', '/some-path');
      httpClientMock.post.mockReturnValue(of({}));

      service.logout();

      expect(sessionStorage.getItem('oidc_redirect_url')).toBeNull();
    });

    it('should broadcast logout to other tabs', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.post.mockReturnValue(of({}));

      service.logout();

      expect(broadcastChannelMock.postMessage).toHaveBeenCalledWith({ type: 'logout' });
    });
  });

  describe('loadProfile', () => {
    it('should load and set user profile', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(of(mockUserProfile));

      service.loadProfile();

      expect(httpClientMock.get).toHaveBeenCalledWith('/api/auth/profile');
      expect(service.currentUser).toEqual(mockUserProfile);
      expect(service.isAdmin).toBe(true);
    });

    it('should logout on profile load error', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(throwError(() => new Error('Network error')));

      service.loadProfile();

      expect(httpClientMock.get).toHaveBeenCalledWith('/api/auth/profile');
      expect(localStorage.getItem('ch_token')).toBeNull();
    });
  });

  describe('hasApRole', () => {
    it('should return false when not logged in', () => {
      expect(service.hasApRole('ap1', 'admin')).toBe(false);
    });

    it('should return true for app admin', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(of({ ...mockUserProfile, isAppAdmin: true, apRoles: [] }));
      service.loadProfile();

      expect(service.hasApRole('ap1', 'any-role')).toBe(true);
    });

    it('should check specific AP role', () => {
      localStorage.setItem('ch_token', 'test-token');
      httpClientMock.get.mockReturnValue(
        of({
          ...mockUserProfile,
          isAppAdmin: false,
          apRoles: [{ apId: 'ap1', role: 'AP_MANAGER' as const }],
        }),
      );
      service.loadProfile();

      expect(service.hasApRole('ap1', 'AP_MANAGER')).toBe(true);
      expect(service.hasApRole('ap1', 'READ_ONLY')).toBe(false);
      expect(service.hasApRole('ap2', 'AP_MANAGER')).toBe(false);
    });
  });
});
