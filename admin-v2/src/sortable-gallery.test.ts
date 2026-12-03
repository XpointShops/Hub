import { it, expect } from 'vitest';
import { reorderImages } from './SortableGallery';
import type { ImageChoice } from './content-model';
const items = ['a', 'b', 'c'].map((id, index) => ({ asset: { id }, role: index ? 'gallery' : 'primary', alt_text: id })) as ImageChoice[];
it('reorders immutable image references, preserving primary and captions', () => {
  const next = reorderImages(items, 'a', 'c'); expect(next.map(item => item.asset.id)).toEqual(['b', 'c', 'a']);
  expect(next[2]).toBe(items[0]); expect(next[2].role).toBe('primary'); expect(items[0].asset.id).toBe('a');
});
it('canceled, same or stale drag has no effect', () => {
  expect(reorderImages(items, 'a', null)).toBe(items); expect(reorderImages(items, 'a', 'a')).toBe(items); expect(reorderImages(items, 'missing', 'b')).toBe(items);
});
