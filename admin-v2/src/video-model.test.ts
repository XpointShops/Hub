import { describe, expect, it } from 'vitest';
import { productVideo, validateVideoFile, videoAsset, videoPage } from './video-model';
const id = '00000000-0000-0000-0000-000000000042';
const asset = { id, kind: 'video', content_type: 'video/mp4', original_name: 'clip.mp4', size_bytes: 1000, width: 1280, height: 720, duration_ms: 230700, has_audio: true, archived: false, revision: 'a'.repeat(64), created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-03T00:00:00Z' };
describe('strict private video contracts', () => {
  it('accepts processed videos and rejects broken or unprocessed responses', () => {
    expect(videoAsset(asset).duration_ms).toBe(230700);
    for (const changed of [{ kind: 'image' }, { duration_ms: 300001 }, { width: 1281 }, { has_audio: 'true' }, { size_bytes: 0 }, { revision: 'old' }]) expect(() => videoAsset({ ...asset, ...changed })).toThrow();
    expect(() => videoPage({ items: [asset, asset], total: 2, limit: 12, offset: 0 })).toThrow();
  });
  it('preserves missing and unmanaged videos without treating them as an empty valid upload', () => {
    expect(productVideo({ product_id: id, revision: 'b'.repeat(64), item: null, alt_text: null, unmanaged_video_count: 1 }).unmanaged_video_count).toBe(1);
    expect(() => productVideo({ product_id: id, revision: 'b'.repeat(64), item: asset, alt_text: null })).toThrow();
  });
  it('validates upload boundaries locally, leaving codec validation to the server', () => {
    expect(() => validateVideoFile({ name: 'clip.webm', size: 100, type: 'video/webm' })).not.toThrow();
    for (const file of [null, { name: 'a', size: 1, type: 'text/html' }, { name: 'a.mp4', size: 65 * 1024 * 1024, type: 'video/mp4' }]) expect(() => validateVideoFile(file)).toThrow();
  });
});
