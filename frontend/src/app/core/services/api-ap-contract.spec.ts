import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiService } from './api.service';
import {
  Ap,
  AccessConfig,
  ApRoleAssignment,
  AssignableApUser,
  CreateApRequest,
  UpdateApRequest,
  AssignApRoleRequest,
  UpdateAccessConfigRequest,
  CredentialUploadMode,
  CredentialUploadResponse,
} from '../models/api.models';

describe('AP API client contracts', () => {
  let api: ApiService;
  let http: HttpTestingController;
  const ap: Ap = {
    id: 'ap-id',
    packageId: 'package',
    name: 'Package',
    description: null,
    apIndex: {},
    settings: {},
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  const config: AccessConfig = {
    id: 'access-id',
    apId: ap.id,
    accessModel: 'PRIVATE',
    allowRegistered: false,
    featureConfig: {},
    validFrom: null,
    validUntil: null,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = new ApiService(TestBed.inject(HttpClient));
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    try {
      http?.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it.each<CreateApRequest>([
    { packageId: 'package', name: 'Package' },
    { packageId: 'package', name: 'Package', description: 'Optional summary' },
  ])('creates an AP with %o', async (create) => {
    const created = firstValueFrom(api.createAp({ ...create }));
    const post = http.expectOne({ method: 'POST', url: '/api/ap' });
    expect(post.request.body).toStrictEqual(create);
    const response = { ...ap, description: create.description ?? null };
    post.flush(structuredClone(response));
    expect(await created).toEqual(response);
  });

  it('sends only the changed fields when renaming an AP', async () => {
    const update: UpdateApRequest = { name: 'Renamed' };
    const updated = firstValueFrom(api.updateAp(ap.id, update));
    const patch = http.expectOne(`/api/ap/${ap.id}`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ name: 'Renamed' });
    patch.flush({ ...ap, name: 'Renamed' });
    expect((await updated).name).toBe('Renamed');
  });

  it('distinguishes user summaries, listed assignments and assignment write responses', async () => {
    const user: AssignableApUser = { id: 'user-id', username: 'reader', displayName: null };
    const assignment: ApRoleAssignment = {
      id: 'role-id',
      apId: ap.id,
      userId: user.id,
      role: 'READ_ONLY',
      capabilities: ['review:participate'],
    };
    const users = firstValueFrom(api.getAssignableUsers(ap.id));
    http.expectOne(`/api/ap/${ap.id}/assignable-users`).flush([user]);
    expect(await users).toEqual([user]);

    const roles = firstValueFrom(api.getApRoles(ap.id));
    const listed = [{ ...assignment, user }];
    http.expectOne({ method: 'GET', url: `/api/ap/${ap.id}/roles` }).flush(listed);
    expect(await roles).toEqual(listed);

    const body: AssignApRoleRequest = {
      userId: user.id,
      role: 'READ_ONLY',
      capabilities: ['review:participate'],
    };
    const saved = firstValueFrom(api.assignApRole(ap.id, body));
    const post = http.expectOne(`/api/ap/${ap.id}/roles`);
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(body);
    post.flush(assignment);
    expect(await saved).toEqual(assignment);
  });

  it('omits capabilities when assigning an AP manager without explicit grants', async () => {
    const body: AssignApRoleRequest = { userId: 'manager-id', role: 'AP_MANAGER' };
    const saved = firstValueFrom(api.assignApRole(ap.id, body));
    const post = http.expectOne({ method: 'POST', url: `/api/ap/${ap.id}/roles` });
    expect(post.request.body).toStrictEqual({ userId: 'manager-id', role: 'AP_MANAGER' });
    const response: ApRoleAssignment = { ...body, apId: ap.id, id: 'manager-role' };
    post.flush(response);
    expect(await saved).toEqual(response);
  });

  it('preserves an explicit empty capability list when removing grants', async () => {
    const saved = firstValueFrom(api.updateRoleCapabilities(ap.id, 'user-id', []));
    const patch = http.expectOne(`/api/ap/${ap.id}/roles/user-id/capabilities`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ capabilities: [] });
    const response: ApRoleAssignment = {
      id: 'role-id',
      apId: ap.id,
      userId: 'user-id',
      role: 'READ_ONLY',
      capabilities: [],
    };
    patch.flush(response);
    expect(await saved).toEqual(response);
  });

  it('removes only the specified user role from the AP', async () => {
    const removed = firstValueFrom(api.removeApRole(ap.id, 'user-id'));
    http.expectOne({ method: 'DELETE', url: `/api/ap/${ap.id}/roles/user-id` }).flush(null);
    await removed;
  });

  it('loads the access configuration for the specified AP', async () => {
    const result = firstValueFrom(api.getAccessConfig(ap.id));
    http.expectOne({ method: 'GET', url: `/api/ap/${ap.id}/access` }).flush(config);
    expect(await result).toEqual(config);
  });

  it('sends visible columns and returns the saved metadata layout', async () => {
    const visible = ['col1', 'col2'];
    const saved = firstValueFrom(
      api.updateMetadataColumns(ap.id, { visibleColumns: [...visible] }),
    );
    const put = http.expectOne({ method: 'PUT', url: `/api/ap/${ap.id}/metadata-columns` });
    expect(put.request.body).toStrictEqual({ visibleColumns: visible });
    const response: AccessConfig = {
      ...config,
      featureConfig: { metadataColumns: { visible, order: visible, configured: true } },
    };
    put.flush(structuredClone(response));
    expect(await saved).toEqual(response);
  });

  it('preserves false, nullable dates and extension fields in access updates', async () => {
    const body: UpdateAccessConfigRequest = {
      accessModel: 'PRIVATE',
      allowRegistered: false,
      validFrom: null,
      validUntil: null,
      featureConfig: {
        enableItemList: true,
        commentVisibilityMode: 'GROUP',
        extension: { version: 1 },
      },
    };
    const saved = firstValueFrom(api.updateAccessConfig(ap.id, body));
    const put = http.expectOne(`/api/ap/${ap.id}/access`);
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(body);
    put.flush({ ...config, ...body });
    expect(await saved).toEqual({ ...config, ...body });
  });

  it.each<CredentialUploadMode | undefined>([undefined, 'replace', 'append', 'upsert'])(
    'sends credential upload mode %s and returns counters',
    async (mode) => {
      const credentials = [{ username: 'reader', password: 'StrongPassword1!' }];
      const result: CredentialUploadResponse = {
        message: 'Processed',
        added: 1,
        updated: 0,
        skipped: 0,
        duplicates: [],
      };
      const upload = firstValueFrom(
        mode === undefined
          ? api.uploadCredentials(ap.id, credentials)
          : api.uploadCredentials(ap.id, credentials, mode),
      );
      const post = http.expectOne(`/api/ap/${ap.id}/access/credentials?mode=${mode ?? 'replace'}`);
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ credentials });
      post.flush(result);
      expect(await upload).toEqual(result);
    },
  );

  it('returns the actual credential deletion response', async () => {
    const deleted = firstValueFrom(api.deleteCredential(ap.id, 'credential-id'));
    const req = http.expectOne(`/api/ap/${ap.id}/access/credentials/credential-id`);
    expect(req.request.method).toBe('DELETE');
    req.flush({ message: 'Credential deleted successfully' });
    expect(await deleted).toEqual({ message: 'Credential deleted successfully' });
  });

  it.each([400, 403])('propagates HTTP %s without converting it to a success', async (status) => {
    const result = firstValueFrom(api.updateAccessConfig(ap.id, { accessModel: 'PUBLIC' }));
    const rejected = expect(result).rejects.toMatchObject({
      status,
      error: { message: 'Rejected' },
    });
    const put = http.expectOne({ method: 'PUT', url: `/api/ap/${ap.id}/access` });
    expect(put.request.body).toStrictEqual({ accessModel: 'PUBLIC' });
    put.flush({ message: 'Rejected' }, { status, statusText: 'Rejected' });
    await rejected;
  });
});
