import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import {
  Bold,
  CheckSquare,
  Code,
  Heading2,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  Quote,
} from 'lucide-react';
import { resolveAssetUrlSync, useRollStore } from '@/store/useRollStore';
import { extractAssetIdsFromMarkdown, getActiveCards } from '@/core/treeRules';
import { markdownToTipTapHtml, tipTapHtmlToMarkdown } from '@/core/markdownCodec';

const MASK_H2 = 1 << 0;
const MASK_BOLD = 1 << 1;
const MASK_ITALIC = 1 << 2;
const MASK_HIGHLIGHT = 1 << 3;
const MASK_BULLET = 1 << 4;
const MASK_TASK = 1 << 5;
const MASK_QUOTE = 1 << 6;
const MASK_CODE = 1 << 7;

const WikiLinkPicker: React.FC<{
  onSelect: (title: string) => void;
}> = ({ onSelect }) => {
  const cards = useRollStore((s) => s.cards);
  const activeCards = useMemo(() => getActiveCards(cards), [cards]);
  return (
    <div className="roll-scroll absolute top-full right-2 z-30 mt-1 max-h-48 w-64 overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1.5 shadow-2xl">
      <div className="px-2 py-1 text-[10px] font-semibold text-[var(--text-muted)]">
        选择要链接的卡片
      </div>
      {activeCards.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onSelect(c.title)}
          className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]"
        >
          <span className="truncate">{c.title}</span>
        </button>
      ))}
    </div>
  );
};

interface TipTapToolbarProps {
  editor: Editor;
  uploading: boolean;
  onSelectImages: (files: FileList) => void;
}

const TipTapToolbar: React.FC<TipTapToolbarProps> = memo(
  ({ editor, uploading, onSelectImages }) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [wikiPickerOpen, setWikiPickerOpen] = useState(false);

    // Subscribe ONLY to 8 format booleans packed into an integer bitmask:
    // normal typing, Chinese IME composition, and cursor movement trigger ZERO React re-renders.
    const activeMask = useEditorState({
      editor,
      selector: ({ editor: ed }) =>
        (ed.isActive('heading', { level: 2 }) ? MASK_H2 : 0) |
        (ed.isActive('bold') ? MASK_BOLD : 0) |
        (ed.isActive('italic') ? MASK_ITALIC : 0) |
        (ed.isActive('highlight') ? MASK_HIGHLIGHT : 0) |
        (ed.isActive('bulletList') ? MASK_BULLET : 0) |
        (ed.isActive('taskList') ? MASK_TASK : 0) |
        (ed.isActive('blockquote') ? MASK_QUOTE : 0) |
        (ed.isActive('codeBlock') ? MASK_CODE : 0),
      equalityFn: Object.is,
    });

    const toolBtnClass = (active: boolean) =>
      `flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs transition ${
        active
          ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
          : 'text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]'
      }`;

    return (
      <div className="relative shrink-0 border-b border-[var(--border-subtle)]/75 bg-[var(--bg-card)]">
        <div className="flex items-center gap-0.5 overflow-x-auto px-4 py-1.5 sm:px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          title="二级标题 (##)"
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          className={toolBtnClass(Boolean(activeMask & MASK_H2))}
        >
          <Heading2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="加粗 (**)"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_BOLD))}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="斜体 (*)"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_ITALIC))}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="高亮 (==)"
          onClick={() => editor.chain().focus().toggleHighlight().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_HIGHLIGHT))}
        >
          <Highlighter className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        <button
          type="button"
          title="无序列表 (- )"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_BULLET))}
        >
          <List className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="待办清单 (- [ ])"
          onClick={() => editor.chain().focus().toggleTaskList().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_TASK))}
        >
          <CheckSquare className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="引用 (>)"
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_QUOTE))}
        >
          <Quote className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="代码块 (```)"
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={toolBtnClass(Boolean(activeMask & MASK_CODE))}
        >
          <Code className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        <button
          type="button"
          title="插入图片（也可直接粘贴截图或拖入）"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          data-testid="editor-insert-image-btn"
        >
          <ImagePlus className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>{uploading ? '处理中…' : '图片'}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            if (e.target.files) onSelectImages(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />

        <button
          type="button"
          title="插入内部卡片双链 [[...]]"
          onClick={() => setWikiPickerOpen((v) => !v)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
        >
          <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>双链</span>
        </button>
        </div>

        {wikiPickerOpen && (
          <WikiLinkPicker
            onSelect={(title) => {
              editor.chain().focus().insertContent(`[[${title}]] `).run();
              setWikiPickerOpen(false);
            }}
          />
        )}
      </div>
    );
  }
);

const RollImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      'data-asset-src': {
        default: null,
        parseHTML: (element) => element.getAttribute('data-asset-src'),
        renderHTML: (attributes) => {
          if (!attributes['data-asset-src']) return {};
          return { 'data-asset-src': attributes['data-asset-src'] as string };
        },
      },
    };
  },
});

export interface TipTapEditorHandle {
  flushMarkdown: () => string;
  focusStart: () => void;
  focusEnd: () => void;
}

interface TipTapEditorProps {
  markdown: string;
  onChangeMarkdown: (nextMd: string) => void;
  /** Lightweight notification on document mutation (zero HTML->MD serialization during typing) */
  onDirty?: () => void;
  /** Frameless Obsidian document header rendered inside the same full-page scroll surface */
  documentHeader?: React.ReactNode;
  editorHandleRef?: React.MutableRefObject<TipTapEditorHandle | null>;
}

const EMPTY_ASSET_URLS: Record<string, string> = {};

const TipTapEditorInner: React.FC<TipTapEditorProps> = ({
  markdown,
  onChangeMarkdown,
  onDirty,
  documentHeader,
  editorHandleRef,
}) => {
  const initialAssetIds = useMemo(
    () => extractAssetIdsFromMarkdown(markdown),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const hasInitialAssets = initialAssetIds.length > 0;

  // Cards without initial images (100% of new cards) skip global assetUrls subscriptions
  const assetUrls = useRollStore((s) => (hasInitialAssets ? s.assetUrls : EMPTY_ASSET_URLS));
  const ensureAssetUrl = useRollStore((s) => s.ensureAssetUrl);
  const uploadImage = useRollStore((s) => s.uploadImage);
  const notify = useRollStore((s) => s.notify);

  const [uploading, setUploading] = useState(false);
  const onChangeRef = useRef(onChangeMarkdown);
  onChangeRef.current = onChangeMarkdown;
  const onDirtyRef = useRef(onDirty);
  onDirtyRef.current = onDirty;

  // Track newly uploaded/pasted image URLs and merge lazily with store cache on flush
  const uploadedUrlToAssetIdRef = useRef<Map<string, string>>(new Map());
  const buildUrlToAssetIdMap = useCallback((): Map<string, string> => {
    const map = new Map<string, string>(uploadedUrlToAssetIdRef.current);
    const storeUrls = useRollStore.getState().assetUrls;
    for (const [assetId, url] of Object.entries(storeUrls)) {
      map.set(url, assetId);
    }
    for (const assetId of initialAssetIds) {
      const syncUrl = resolveAssetUrlSync(assetId);
      if (syncUrl) map.set(syncUrl, assetId);
    }
    return map;
  }, [initialAssetIds]);

  useEffect(() => {
    for (const id of initialAssetIds) {
      if (!assetUrls[id] && !resolveAssetUrlSync(id)) {
        void ensureAssetUrl(id);
      }
    }
  }, [initialAssetIds, assetUrls, ensureAssetUrl]);

  const initialHtml = useMemo(
    () => markdownToTipTapHtml(markdown, (id) => assetUrls[id] ?? resolveAssetUrlSync(id)),
    // Only compute initial HTML on mount; parent remounts when switching raw <-> wysiwyg
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editorRef = useRef<Editor | null>(null);

  const insertImageFiles = useCallback(
    async (files: FileList | File[]) => {
      const currentEditor = editorRef.current;
      if (!currentEditor) return;
      const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;

      try {
        setUploading(true);
        for (const file of imageFiles) {
          const { asset, url } = await uploadImage(file);
          uploadedUrlToAssetIdRef.current.set(url, asset.id);
          currentEditor
            .chain()
            .focus()
            .insertContent({
              type: 'image',
              attrs: {
                src: url,
                alt: file.name.replace(/\.[^.]+$/, '') || '图片',
                'data-asset-src': `rollidea://asset/${asset.id}`,
              },
            })
            .run();
        }
      } catch (err) {
        notify(`图片插入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        setUploading(false);
      }
    },
    [uploadImage, notify]
  );

  const editor = useEditor({
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      RollImage.configure({
        inline: false,
        allowBase64: true,
      }),
      TaskList,
      TaskItem.configure({ nested: false }),
      Link.configure({ openOnClick: false }),
      Highlight,
      Placeholder.configure({
        placeholder: '输入灵感正文… 支持 # 标题、- [ ] 清单、> 引用、粘贴或拖拽图片、[[双链]]',
      }),
    ],
    content: initialHtml,
    onUpdate: () => {
      onDirtyRef.current?.();
    },
    editorProps: {
      attributes: {
        class: 'roll-prose min-h-[260px] focus:outline-none',
      },
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.files;
        if (items && items.length > 0) {
          const images = Array.from(items).filter((f) => f.type.startsWith('image/'));
          if (images.length > 0) {
            event.preventDefault();
            void insertImageFiles(images);
            return true;
          }
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = event.dataTransfer?.files;
        if (files && files.length > 0) {
          const images = Array.from(files).filter((f) => f.type.startsWith('image/'));
          if (images.length > 0) {
            event.preventDefault();
            void insertImageFiles(images);
            return true;
          }
        }
        return false;
      },
    },
  });

  // Expose synchronous on-demand flush: Save & Raw-mode switch serialize HTML -> Markdown ONCE
  // instead of running Remark/Rehype AST round-trips and full modal re-renders during typing.
  useEffect(() => {
    if (!editorHandleRef) return;
    if (!editor) {
      editorHandleRef.current = null;
      return;
    }
    editorHandleRef.current = {
      flushMarkdown: () => {
        const latestMd = tipTapHtmlToMarkdown(editor.getHTML(), buildUrlToAssetIdMap());
        onChangeRef.current(latestMd);
        return latestMd;
      },
      focusStart: () => {
        editor.commands.focus('start');
      },
      focusEnd: () => {
        editor.commands.focus('end');
      },
    };
    return () => {
      if (editorHandleRef.current) {
        editorHandleRef.current = null;
      }
    };
  }, [editor, editorHandleRef, buildUrlToAssetIdMap]);

  // Hydrate lazily-loaded rollidea://asset/<id> image nodes in-place without touching undo history
  useEffect(() => {
    if (!editor || initialAssetIds.length === 0) return;
    const { state, view } = editor;
    let tr = state.tr;
    let changed = false;
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'image') return;
      const assetUri = node.attrs['data-asset-src'] as string | null | undefined;
      if (!assetUri) return;
      const match = assetUri.match(/^rollidea:\/\/asset\/([A-Za-z0-9_-]+)$/);
      if (!match) return;
      const resolvedUrl = assetUrls[match[1]] ?? resolveAssetUrlSync(match[1]);
      if (resolvedUrl && node.attrs.src !== resolvedUrl) {
        tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: resolvedUrl });
        changed = true;
      }
    });
    if (changed) {
      tr.setMeta('addToHistory', false);
      view.dispatch(tr);
    }
  }, [editor, initialAssetIds, assetUrls]);

  editorRef.current = editor;

  const handleSelectToolbarImages = useCallback(
    (files: FileList) => {
      void insertImageFiles(files);
    },
    [insertImageFiles]
  );

  if (!editor) return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-card)]">
      {/* Slim Obsidian Formatting Ribbon pinned cleanly below the pane header */}
      <TipTapToolbar
        editor={editor}
        uploading={uploading}
        onSelectImages={handleSelectToolbarImages}
      />

      {/* Full-Page Frameless Obsidian Paper Surface (clicking blank space focuses editor at end) */}
      <div
        className="roll-scroll flex min-h-0 flex-1 cursor-text flex-col overflow-y-auto px-6 pt-6 pb-20 sm:px-8 sm:pt-7"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            editor.commands.focus('end');
          }
        }}
      >
        {documentHeader && (
          <div className="cursor-default" onClick={(e) => e.stopPropagation()}>
            {documentHeader}
          </div>
        )}
        <div className="mt-4 flex-1">
          <EditorContent editor={editor} />
        </div>
        {/* Generous Obsidian-style click-to-write lower cushion */}
        <div
          aria-hidden="true"
          className="min-h-[160px] flex-1 cursor-text"
          onClick={() => editor.commands.focus('end')}
        />
      </div>
    </div>
  );
};

export const TipTapEditor = memo(TipTapEditorInner);
