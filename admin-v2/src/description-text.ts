import type { JSONContent } from '@tiptap/core';
export const DESCRIPTION_LIMIT = 20000;
// Legacy descriptions are text, not HTML. Preserve every literal tag and blank line.
export function textDocument(text: string): JSONContent {
  return { type: 'doc', content: text.split('\n').map(line => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) };
}
export function documentText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const parts = node.content ?? [];
  if (node.type === 'bulletList' || node.type === 'orderedList') return parts.map((child, index) =>
    `${node.type === 'bulletList' ? '•' : `${Number(node.attrs?.start ?? 1) + index}.`} ${documentText(child)}`).join('\n');
  return parts.map(documentText).join(['doc', 'listItem'].includes(node.type ?? '') ? '\n' : '');
}
