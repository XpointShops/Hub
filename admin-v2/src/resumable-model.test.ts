import { it, expect } from 'vitest';
import { resumableEnabled, videoManagementOnHold, uploadEndpoint, ownedUploadPath, VIDEO_MAX_SIZE, VIDEO_CHUNK_SIZE } from './resumable-model';
it('resumable uploads are opt-in with exact bounded protocol configuration', () => {
  expect(resumableEnabled({ enabled: false, max_size: VIDEO_MAX_SIZE, chunk_size: VIDEO_CHUNK_SIZE })).toBe(false);
  expect(resumableEnabled({ enabled: true, max_size: VIDEO_MAX_SIZE, chunk_size: VIDEO_CHUNK_SIZE })).toBe(true);
  for (const value of [null, { enabled: true }, { enabled: 'true', max_size: VIDEO_MAX_SIZE, chunk_size: VIDEO_CHUNK_SIZE }]) expect(() => resumableEnabled(value)).toThrow();
});
it('rejects foreign origins and attacker-controlled upload URLs before attaching credentials', () => {
  const origin = 'https://catalog.apps.xpoint.ir', endpoint = uploadEndpoint('/api/v1', origin);
  expect(endpoint).toBe(origin + '/api/v1/admin/video-uploads');
  expect(ownedUploadPath(endpoint + '/' + 'a'.repeat(32), endpoint)).toBe('/admin/video-uploads/' + 'a'.repeat(32));
  for (const url of ['https://evil.invalid/files/a', endpoint + '/../videos', endpoint + '/../../x', endpoint + '/' + 'a'.repeat(32) + '?x=1', endpoint + '/' + 'A'.repeat(32)]) expect(() => ownedUploadPath(url, endpoint)).toThrow();
  expect(() => uploadEndpoint('https://evil.invalid/api/v1', origin)).toThrow();
});
it('video hold is explicit, backwards compatible and never inferred from ordinary disabled Tus', () => {
  const base = { enabled: false, max_size: VIDEO_MAX_SIZE, chunk_size: VIDEO_CHUNK_SIZE };
  expect(videoManagementOnHold(base)).toBe(false);
  expect(videoManagementOnHold({ ...base, on_hold: true })).toBe(true);
  expect(videoManagementOnHold({ ...base, on_hold: false })).toBe(false);
  expect(() => videoManagementOnHold({ ...base, on_hold: 'true' })).toThrow();
  expect(() => videoManagementOnHold({ ...base, enabled: true, on_hold: true })).toThrow();
});
