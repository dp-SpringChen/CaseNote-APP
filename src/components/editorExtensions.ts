import { Extension } from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

// ---------------------------------------------------------------------------
// Search highlight: marks every match of the search text in the content.
// ---------------------------------------------------------------------------

interface HighlightState {
  query: string;
  decorations: DecorationSet;
}

export const searchHighlightKey = new PluginKey<HighlightState>('cnSearchHighlight');

function buildHighlights(doc: PMNode, query: string): DecorationSet {
  const q = query.trim().toLowerCase();
  if (!q) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // A match may cross bold/link boundaries: search the block's whole text,
    // remembering the document position of every character.
    let text = '';
    const at: number[] = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + offset + i);
        text += child.text;
      } else {
        at.push(pos + 1 + offset);
        text += '￼';
      }
    });
    const lower = text.toLowerCase();
    if (lower.length !== text.length) return false; // rare case-folding change of length
    for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, i + q.length)) {
      decorations.push(Decoration.inline(at[i], at[i + q.length - 1] + 1, { class: 'cn-search-hit' }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const SearchHighlight = Extension.create({
  name: 'cnSearchHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<HighlightState>({
        key: searchHighlightKey,
        state: {
          init: () => ({ query: '', decorations: DecorationSet.empty }),
          apply(tr, value) {
            const query = tr.getMeta(searchHighlightKey) as string | undefined;
            if (query !== undefined) return { query, decorations: buildHighlights(tr.doc, query) };
            if (tr.docChanged && value.query) {
              return { query: value.query, decorations: buildHighlights(tr.doc, value.query) };
            }
            return value;
          },
        },
        props: {
          decorations: (state) => searchHighlightKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// Code block with a "複製" button (works while editing and read-only).
// ---------------------------------------------------------------------------

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

const languageClass = (node: PMNode) => (node.attrs.language ? `language-${node.attrs.language}` : '');

export const CodeBlockWithCopy = CodeBlock.extend({
  addNodeView() {
    return ({ node }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'cn-code-wrap';
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.className = languageClass(node);
      pre.appendChild(code);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cn-code-copy';
      button.contentEditable = 'false';
      button.textContent = '複製';
      button.title = '複製整個程式碼區塊';
      let timer: number | undefined;
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ok = await copyText(current.textContent);
        button.textContent = ok ? '已複製' : '複製失敗';
        window.clearTimeout(timer);
        timer = window.setTimeout(() => (button.textContent = '複製'), 1500);
      });
      dom.append(pre, button);

      return {
        dom,
        contentDOM: code,
        update(next) {
          if (next.type !== current.type) return false;
          current = next;
          code.className = languageClass(next);
          return true;
        },
        stopEvent: (event) => event.target instanceof Node && button.contains(event.target),
        ignoreMutation: (m) => m.type !== 'selection' && button.contains(m.target),
        destroy: () => window.clearTimeout(timer),
      };
    };
  },
});
