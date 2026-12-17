import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { Placeholder } from '@tiptap/extensions';
import { TableKit } from '@tiptap/extension-table';
import { CodeBlockWithCopy, SearchHighlight, searchHighlightKey } from './editorExtensions';
import { compressImageFile } from '../utils/imageCompress';
import { contentToHtml, isContentEmpty } from '../utils/richContent';
import { EditorToolbar } from './EditorToolbar';

export interface RichContentEditorHandle {
  insertTimestamp: () => void;
  insertImageFiles: (files: File[]) => Promise<void>;
  insertLink: (url: string, label: string) => void;
}

interface RichContentEditorProps {
  /** Stored content when the case was opened (HTML or legacy plain text). */
  initialContent: string;
  editable: boolean;
  placeholder?: string;
  /** Show the formatting toolbar while editable. */
  toolbar?: boolean;
  /** Search text to highlight in the content (the first match is scrolled into view). */
  highlightQuery?: string;
  onChange: (html: string) => void;
  onBlur: () => void;
  onImageBusy: (busy: boolean) => void;
  onImageNotice: (message: string | null) => void;
}

function imageFilesOf(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
}

function normalizeUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return '';
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
}

function serialize(editor: Editor): string {
  const html = editor.getHTML();
  return isContentEmpty(html) ? '' : html;
}

export const RichContentEditor = forwardRef<RichContentEditorHandle, RichContentEditorProps>(
  function RichContentEditor(
    { initialContent, editable, placeholder, toolbar, highlightQuery = '', onChange, onBlur, onImageBusy, onImageNotice },
    ref
  ) {
    const callbacks = useRef({ onChange, onBlur, onImageBusy, onImageNotice });
    callbacks.current = { onChange, onBlur, onImageBusy, onImageNotice };
    const editorRef = useRef<Editor | null>(null);

    /** Compresses the images and inserts them at `pos` (or at the cursor). */
    const insertImages = async (files: File[], pos?: number) => {
      const editor = editorRef.current;
      if (!editor || files.length === 0) return;
      callbacks.current.onImageBusy(true);
      callbacks.current.onImageNotice(null);
      try {
        const nodes = [];
        for (const file of files) {
          const src = await compressImageFile(file);
          nodes.push({ type: 'image', attrs: { src, alt: '' } });
        }
        if (editor.isDestroyed) return;
        const chain = editor.chain().focus();
        if (pos !== undefined) chain.insertContentAt(pos, nodes);
        else chain.insertContent(nodes);
        chain.run();
      } catch (err) {
        callbacks.current.onImageNotice(err instanceof Error ? err.message : '圖片處理失敗');
      } finally {
        callbacks.current.onImageBusy(false);
      }
    };

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] },
          codeBlock: false, // replaced by CodeBlockWithCopy below
          link: {
            openOnClick: true,
            autolink: true,
            linkOnPaste: true,
            defaultProtocol: 'https',
            HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
          },
        }),
        // Tab / Shift+Tab indent inside code blocks; pasted VS Code code becomes a code block.
        CodeBlockWithCopy.configure({ enableTabIndentation: true, tabSize: 4 }),
        TableKit.configure({ table: { resizable: true, cellMinWidth: 60 } }),
        SearchHighlight,
        Image.configure({ allowBase64: true, inline: false }),
        Placeholder.configure({ placeholder: placeholder ?? '' }),
      ],
      content: contentToHtml(initialContent),
      editable,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: {
          class: 'cn-rich-content cn-editor-prose cn-text focus:outline-none',
        },
        handlePaste: (view, event) => {
          if (!view.editable) return false;
          const files = imageFilesOf(event.clipboardData?.files);
          if (files.length === 0) return false;
          // Text copied from Word/Excel also carries a picture of itself: paste
          // the text then. Only a pure image (screenshot, "copy image") is an image.
          const html = event.clipboardData?.getData('text/html') ?? '';
          const text = event.clipboardData?.getData('text/plain') ?? '';
          const htmlHasText =
            html && new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim();
          if (htmlHasText || (!html && text.trim())) return false;
          event.preventDefault();
          void insertImages(files);
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved || !view.editable) return false;
          const files = imageFilesOf(event.dataTransfer?.files);
          if (files.length === 0) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          void insertImages(files, at?.pos);
          return true;
        },
      },
      onUpdate: ({ editor: ed }) => callbacks.current.onChange(serialize(ed)),
      onBlur: () => callbacks.current.onBlur(),
    });
    editorRef.current = editor;

    useEffect(() => {
      if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
    }, [editor, editable]);

    // Highlight the search text; when it changes, bring the first match into view.
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const q = highlightQuery.trim();
      if ((searchHighlightKey.getState(editor.state)?.query ?? '') === q) return;
      editor.view.dispatch(editor.state.tr.setMeta(searchHighlightKey, q));
      if (!q) return;
      const first = editor.view.dom.querySelector('.cn-search-hit');
      first?.scrollIntoView({ block: 'center' });
    }, [editor, highlightQuery]);

    useImperativeHandle(ref, () => ({
      insertTimestamp: () => {
        if (!editor || !editor.isEditable) return;
        const now = new Date();
        const p = (n: number) => String(n).padStart(2, '0');
        const stamp = `[${now.getFullYear()}/${p(now.getMonth() + 1)}/${p(now.getDate())} ${p(
          now.getHours()
        )}:${p(now.getMinutes())}] `;
        // Each timestamp gets its own line: on an empty line it goes right there,
        // otherwise on a new line after the current one (never splitting text).
        const { selection } = editor.state;
        const { $from } = selection;
        if (selection.empty && $from.parent.isTextblock && $from.parent.content.size === 0) {
          editor.chain().focus().unsetAllMarks().insertContent(stamp).run();
          return;
        }
        const { $to } = selection;
        const pos = $to.parent.isTextblock && $to.depth > 0 ? $to.after() : selection.to;
        editor
          .chain()
          .focus()
          .insertContentAt(pos, { type: 'paragraph', content: [{ type: 'text', text: stamp }] })
          .setTextSelection(pos + 1 + stamp.length)
          .run();
      },
      insertImageFiles: (files) => insertImages(files),
      insertLink: (rawUrl, label) => {
        if (!editor || !editor.isEditable) return;
        const href = normalizeUrl(rawUrl);
        if (!href) return;
        const { empty } = editor.state.selection;
        if (!empty && !label.trim()) {
          // Turn the selected text into a link.
          editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
          return;
        }
        editor
          .chain()
          .focus()
          .insertContent([
            { type: 'text', text: label.trim() || href, marks: [{ type: 'link', attrs: { href } }] },
            { type: 'text', text: ' ' },
          ])
          .run();
      },
    }));

    return (
      <>
        {toolbar && editable && editor && (
          <EditorToolbar editor={editor} onNotice={(m) => callbacks.current.onImageNotice(m)} />
        )}
        <EditorContent editor={editor} />
      </>
    );
  }
);
