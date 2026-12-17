import type { ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Quote,
  Redo2,
  RemoveFormatting,
  SquareCode,
  Table,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';

const lineText = (node: PMNode) =>
  node.textBetween(0, node.content.size, '\n', (leaf) => (leaf.type.name === 'hardBreak' ? '\n' : ''));

/**
 * Turns the selected lines into ONE code block (the built-in command would make
 * a separate block per line), or a code block back into one paragraph per line.
 * Returns an error message when the selection cannot be converted.
 */
export function toggleCodeBlock(editor: Editor): string | null {
  const { state } = editor;
  const { $from, $to } = state.selection;
  const { schema } = state;

  if (editor.isActive('codeBlock')) {
    const depth = $from.depth;
    const node = $from.node(depth);
    const start = $from.before(depth);
    const paragraphs = node.textContent
      .split('\n')
      .map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.replaceWith(start, start + node.nodeSize, paragraphs);
        return true;
      })
      .run();
    return null;
  }

  // Whole top-level blocks touched by the selection.
  const from = $from.depth > 0 ? $from.before(1) : $from.pos;
  const to = $to.depth > 0 ? $to.after(1) : $to.pos;
  const lines: string[] = [];
  let hasImage = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.type.name === 'image') hasImage = true;
    if (node.isTextblock) {
      lines.push(lineText(node));
      return false;
    }
    return true;
  });
  if (hasImage) return '選取範圍含有圖片，請只選取文字再轉為程式碼區塊';
  if (lines.length <= 1) {
    editor.chain().focus().setCodeBlock().run();
    return null;
  }
  const text = lines.join('\n');
  const block = schema.nodes.codeBlock.create(null, text ? schema.text(text) : null);
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.replaceWith(from, to, block);
      return true;
    })
    .setTextSelection(from + 1 + text.length)
    .run();
  return null;
}

function ToolButton({
  title,
  active,
  disabled,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      // Keep the text selection: don't let the button take focus.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`p-1.5 rounded cursor-pointer disabled:opacity-35 disabled:cursor-default ${
        active ? 'cn-accent-soft cn-accent-text' : 'cn-text-secondary hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
      }`}
    >
      {children}
    </button>
  );
}

function TextButton({
  title,
  danger,
  onClick,
  children,
}: {
  title: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`px-1.5 py-1 rounded text-xs font-medium cursor-pointer hover:bg-slate-200/60 dark:hover:bg-slate-700/60 ${
        danger ? 'text-red-600 dark:text-red-400' : 'cn-text-secondary'
      }`}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="w-px h-4 bg-slate-300 dark:bg-slate-600 mx-0.5" aria-hidden="true" />;

export function EditorToolbar({ editor, onNotice }: { editor: Editor; onNotice: (msg: string | null) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      table: e.isActive('table'),
      canMerge: e.can().mergeCells(),
      canSplit: e.can().splitCell(),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
  const inCode = s.codeBlock;
  const icon = 'w-4 h-4';

  return (
    <div
      role="toolbar"
      aria-label="格式工具列"
      className="sticky -top-6 z-10 flex flex-wrap items-center gap-0.5 px-1 py-1 mb-2 rounded-md border cn-border cn-surface shadow-xs"
    >
      <ToolButton title="復原 (Ctrl+Z)" disabled={!s.canUndo} onClick={() => run().undo().run()}>
        <Undo2 className={icon} />
      </ToolButton>
      <ToolButton title="取消復原 (Ctrl+Y)" disabled={!s.canRedo} onClick={() => run().redo().run()}>
        <Redo2 className={icon} />
      </ToolButton>
      <Sep />
      <ToolButton title="粗體 (Ctrl+B)" active={s.bold} disabled={inCode} onClick={() => run().toggleBold().run()}>
        <Bold className={icon} />
      </ToolButton>
      <ToolButton title="斜體 (Ctrl+I)" active={s.italic} disabled={inCode} onClick={() => run().toggleItalic().run()}>
        <Italic className={icon} />
      </ToolButton>
      <ToolButton
        title="底線 (Ctrl+U)"
        active={s.underline}
        disabled={inCode}
        onClick={() => run().toggleUnderline().run()}
      >
        <Underline className={icon} />
      </ToolButton>
      <ToolButton title="刪除線" active={s.strike} disabled={inCode} onClick={() => run().toggleStrike().run()}>
        <Strikethrough className={icon} />
      </ToolButton>
      <Sep />
      <ToolButton title="大標題" active={s.h2} onClick={() => run().toggleHeading({ level: 2 }).run()}>
        <Heading2 className={icon} />
      </ToolButton>
      <ToolButton title="小標題" active={s.h3} onClick={() => run().toggleHeading({ level: 3 }).run()}>
        <Heading3 className={icon} />
      </ToolButton>
      <ToolButton title="項目清單" active={s.bullet} onClick={() => run().toggleBulletList().run()}>
        <List className={icon} />
      </ToolButton>
      <ToolButton title="編號清單" active={s.ordered} onClick={() => run().toggleOrderedList().run()}>
        <ListOrdered className={icon} />
      </ToolButton>
      <ToolButton title="引用" active={s.quote} onClick={() => run().toggleBlockquote().run()}>
        <Quote className={icon} />
      </ToolButton>
      <Sep />
      <ToolButton
        title="行內程式碼：把選取的字改成等寬字 (Ctrl+E)"
        active={s.code}
        disabled={inCode}
        onClick={() => run().toggleCode().run()}
      >
        <Code className={icon} />
      </ToolButton>
      <ToolButton
        title={
          inCode
            ? '取消程式碼區塊（改回一般文字）'
            : '程式碼區塊：選取的多行轉成一個保留縮排與換行的等寬區塊，也可先按此再貼上程式碼'
        }
        active={inCode}
        onClick={() => onNotice(toggleCodeBlock(editor))}
      >
        <SquareCode className={icon} />
      </ToolButton>
      <Sep />
      <ToolButton
        title="插入表格（3×3，第一列為標題）"
        disabled={inCode || s.table}
        onClick={() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      >
        <Table className={icon} />
      </ToolButton>
      {s.table && (
        <span className="inline-flex items-center gap-0.5 ml-0.5 pl-1 border-l cn-border" aria-label="表格工具">
          <TextButton title="在下方新增一列" onClick={() => run().addRowAfter().run()}>+列</TextButton>
          <TextButton title="在右方新增一欄" onClick={() => run().addColumnAfter().run()}>+欄</TextButton>
          <TextButton title="刪除游標所在的列" onClick={() => run().deleteRow().run()}>−列</TextButton>
          <TextButton title="刪除游標所在的欄" onClick={() => run().deleteColumn().run()}>−欄</TextButton>
          {s.canMerge && (
            <TextButton title="合併選取的儲存格" onClick={() => run().mergeCells().run()}>合併</TextButton>
          )}
          {s.canSplit && (
            <TextButton title="分割儲存格" onClick={() => run().splitCell().run()}>分割</TextButton>
          )}
          <TextButton title="第一列設為／取消標題列" onClick={() => run().toggleHeaderRow().run()}>標題列</TextButton>
          <TextButton title="刪除整個表格" danger onClick={() => run().deleteTable().run()}>刪除表格</TextButton>
        </span>
      )}
      <Sep />
      <ToolButton
        title="清除格式"
        onClick={() => {
          if (inCode) toggleCodeBlock(editor); // one paragraph per code line
          run().unsetAllMarks().clearNodes().run();
        }}
      >
        <RemoveFormatting className={icon} />
      </ToolButton>
    </div>
  );
}
