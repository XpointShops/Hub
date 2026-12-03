import { useEffect, useLayoutEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { documentText, textDocument } from './description-text';
export default function TextEditor({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const callback = useRef(onChange), current = useRef(value); callback.current = onChange;
  const editor = useEditor({ extensions: [StarterKit.configure({ bold: false, italic: false, strike: false, code: false, codeBlock: false,
    heading: false, blockquote: false, horizontalRule: false, link: false, underline: false, trailingNode: false })],
    content: textDocument(value), editable: !disabled, enableInputRules: false, enablePasteRules: false,
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'توضیحات کالا', 'aria-multiline': 'true', dir: 'rtl' },
      handlePaste: (view, event) => {
        if (!view.editable) return true;
        event.preventDefault();
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (text) {
          const document = view.state.schema.nodeFromJSON(textDocument(text)), transaction = view.state.tr;
          // A rapid cursor key + paste can precede ProseMirror's selectionchange observer.
          const selection = view.dom.ownerDocument.getSelection();
          if (selection?.anchorNode && selection.focusNode && view.dom.contains(selection.anchorNode) && view.dom.contains(selection.focusNode)) {
            const anchor = view.posAtDOM(selection.anchorNode, selection.anchorOffset), head = view.posAtDOM(selection.focusNode, selection.focusOffset);
            transaction.setSelection(TextSelection.between(transaction.doc.resolve(anchor), transaction.doc.resolve(head)));
          }
          view.dispatch(transaction.replaceSelection(new Slice(document.content, 1, 1)));
        }
        return true;
      }, handleDrop: (_view, event) => { event.preventDefault(); return true; } },
    onUpdate: ({ editor }) => { const text = documentText(editor.getJSON()); current.current = text; callback.current(text); } });
  useLayoutEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  useEffect(() => { if (editor && current.current !== value) { current.current = value; editor.commands.setContent(textDocument(value), { emitUpdate: false }); } }, [editor, value]);
  return <><div className="actions" role="group" aria-label="ابزار توضیحات">
    <button type="button" className="secondary" disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleBulletList().run()}>فهرست نقطه‌ای</button>
    <button type="button" className="secondary" disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>فهرست شماره‌دار</button>
    <button type="button" className="secondary" disabled={disabled || !editor} onClick={() => editor?.chain().focus().undo().run()}>واگرد متن</button>
    <button type="button" className="secondary" disabled={disabled || !editor} onClick={() => editor?.chain().focus().redo().run()}>بازانجام متن</button>
  </div><EditorContent editor={editor} /></>;
}
