import { it, expect } from 'vitest';
import { documentText, textDocument } from './description-text';
for (const value of ['', 'متن قبلی', 'الف\n\nب\n', '<script>alert(1)</script>', '• یک\n• دو', '  space  ', 'a'.repeat(20001)]) {
  it(`description preserves literal text (${value.length} characters)`, () => {
    const document = textDocument(value); expect(documentText(document)).toBe(value);
    expect(document.content?.every(node => node.type === 'paragraph')).toBe(true);
  });
}
it('serializes list formatting to safe plain text without an HTML contract', () => {
  expect(documentText({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '<img onerror=bad>' }] }] }] }] })).toBe('• <img onerror=bad>');
});
