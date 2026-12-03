import { describe, expect, it } from 'vitest';
import { galleryPayload, mediaAsset, moveImage, pageData, productGallery, productTags, tagData, tagSelection, validateImageFile } from './content-model';
import type { ImageChoice } from './content-model';

const id = '00000000-0000-0000-0000-000000000001', second = '00000000-0000-0000-0000-000000000002';
const asset = { id, original_name: 'photo.png', size_bytes: 100, width: 16, height: 8, archived: false, revision: 'a'.repeat(64), created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-03T00:00:00Z' };
const tag = { id, name: 'جدید', revision: 'b'.repeat(64) };

describe('strict media/tag transport models', () => {
  it('accepts typed local media and rejects corrupt revisions and dimensions', () => {
    expect(mediaAsset(asset).id).toBe(id);
    for (const changed of [{ revision: 'unknown' }, { width: 0 }, { size_bytes: 9 * 1024 * 1024 }, { archived: 'false' }]) expect(() => mediaAsset({ ...asset, ...changed })).toThrow();
  });
  it('never renders duplicate or incomplete pages as writable choices', () => {
    expect(pageData({ items: [tag], total: 1, offset: 0, limit: 25 }, tagData).items).toHaveLength(1);
    expect(() => pageData({ items: [tag, tag], total: 2, offset: 0, limit: 25 }, tagData)).toThrow();
    expect(() => pageData({ items: [tag], total: 0, offset: 0, limit: 25 }, tagData)).toThrow();
  });
  it('sorts image choices while preserving alt text and other media count', () => {
    const gallery = productGallery({ product_id: id, revision: 'a'.repeat(64), other_media_count: 1, items: [
      { ...asset, id: second, role: 'gallery', sort_order: 8, alt_text: 'عکس دوم' }, { ...asset, role: 'primary', sort_order: 1, alt_text: null },
    ] });
    expect(gallery.items.map(item => item.id)).toEqual([id, second]);
    expect(gallery.other_media_count).toBe(1);
    expect(() => productGallery({ ...gallery, items: gallery.items.map(item => ({ ...item, role: 'primary' })) })).toThrow();
  });
  it('gallery payload changes only references, roles and alt text', () => {
    const choices: ImageChoice[] = [{ asset: mediaAsset(asset), role: 'primary', alt_text: ' توضیح ' }];
    expect(galleryPayload(choices)).toEqual([{ media_id: id, role: 'primary', alt_text: 'توضیح' }]);
    expect(moveImage(choices, 0, -1)).toBe(choices);
    expect(() => galleryPayload([...choices, ...choices])).toThrow();
    expect(() => galleryPayload([{ ...choices[0], asset: { ...asset, archived: true } }])).toThrow();
  });
  it('accepts only supported bounded image inputs before server verification', () => {
    validateImageFile({ name: 'photo.png', type: 'image/png', size: 100 });
    for (const file of [null, { name: 'large.png', type: 'image/png', size: 11 * 1024 * 1024 }, { name: 'script.svg', type: 'image/svg+xml', size: 10 }]) expect(() => validateImageFile(file)).toThrow();
  });
  it('bulk tags use dedicated product-tag revisions and exact requested order', () => {
    const row = productTags({ product_id: id, revision: 'c'.repeat(64), items: [tag] });
    expect(tagSelection([row], [id])).toEqual([row]);
    expect(() => tagSelection([row], [second])).toThrow();
    expect(() => tagSelection([], [id])).toThrow();
    expect(() => productTags({ ...row, items: [tag, tag] })).toThrow();
  });
});
