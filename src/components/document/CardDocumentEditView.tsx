import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Code2,
  Eye,
  FileUp,
  ImagePlus,
  Link2,
  ListFilter,
  Plus,
  Save,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import type { Card } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import { getActiveRollGroup, getAllTags, getCardIndex } from '@/core/treeRules';
import { getCardZoneColorCss } from '@/core/zoneColors';
import type { LoadMarkdownBatchResult } from '@/core/markdownImport';
import { TipTapEditor, type TipTapEditorHandle } from '@/components/editor/TipTapEditor';

const AUTO_SAVE_DEBOUNCE_MS = 600;

export interface CardDocumentEditViewProps {
  mode: 'create' | 'edit';
  editingCard: Card | null;
  initialLinkCardId: string | null;
  initialCanvasPos: { x: number; y: number } | null;
  onClose: () => void;
}

type AutoSaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

function normalizeTagsKey(tags: readonly string[]): string {
  return Array.from(new Set(tags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean))).join(
    '\0'
  );
}

function resolveCardTitle(rawTitle: string, contentMd: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed) return trimmed;
  const firstLine = contentMd
    .trim()
    .split('\n')[0]
    ?.replace(/^#+\s*/, '')
    .slice(0, 32);
  return firstLine || '未命名灵感';
}

export const CardDocumentEditView: React.FC<CardDocumentEditViewProps> = ({
  mode,
  editingCard,
  initialLinkCardId,
  initialCanvasPos,
  onClose,
}) => {
  const cards = useRollStore((s) => s.cards);
  const accentColor = useRollStore((s) =>
    editingCard
      ? (getCardZoneColorCss(s.canvasPositions, s.canvasZones, editingCard.id) ?? 'var(--accent)')
      : 'var(--accent)'
  );
  const activeGroupId = useRollStore((s) =>
    s.scope.type === 'root'
      ? (getActiveRollGroup(s.settings.rollGroups, s.settings.activeRollGroupId)?.id ?? null)
      : s.scope.type === 'canvas' && s.canvasFilter.type === 'group'
        ? (getActiveRollGroup(s.settings.rollGroups, s.canvasFilter.groupId)?.id ?? null)
        : null
  );
  const activeGroupName = useRollStore((s) =>
    s.scope.type === 'root'
      ? (getActiveRollGroup(s.settings.rollGroups, s.settings.activeRollGroupId)?.name ?? null)
      : s.scope.type === 'canvas' && s.canvasFilter.type === 'group'
        ? (getActiveRollGroup(s.settings.rollGroups, s.canvasFilter.groupId)?.name ?? null)
        : null
  );
  const saveCard = useRollStore((s) => s.saveCard);
  const openReader = useRollStore((s) => s.openReader);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);
  const uploadImage = useRollStore((s) => s.uploadImage);
  const pruneOrphanAssets = useRollStore((s) => s.pruneOrphanAssets);
  const openMarkdownImportModal = useRollStore((s) => s.openMarkdownImportModal);
  const notify = useRollStore((s) => s.notify);

  const [title, setTitle] = useState(() => (editingCard ? editingCard.title : ''));
  const [contentMd, setContentMd] = useState(() => (editingCard ? editingCard.contentMd : ''));
  const [joinActiveGroup, setJoinActiveGroup] = useState(true);
  const [tags, setTags] = useState<string[]>(() => (editingCard ? [...editingCard.tags] : []));
  const [tagInput, setTagInput] = useState('');
  const [tagInputFocused, setTagInputFocused] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>('saved');
  const [importingMd, setImportingMd] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);

  const titleTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawFileInputRef = useRef<HTMLInputElement | null>(null);
  const mdFileInputRef = useRef<HTMLInputElement | null>(null);
  const tipTapHandleRef = useRef<TipTapEditorHandle | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deletedRef = useRef(false);
  const tipTapDirtyRef = useRef(false);
  const everAutoSavedRef = useRef(false);
  const autoSaveChainRef = useRef<Promise<void>>(Promise.resolve());

  const savedSnapshotRef = useRef({
    title: editingCard ? editingCard.title : '',
    contentMd: editingCard ? editingCard.contentMd : '',
    tagsKey: editingCard ? normalizeTagsKey(editingCard.tags) : '',
  });

  const latestRef = useRef({
    title,
    contentMd,
    tags,
    rawMode,
  });
  latestRef.current = { title, contentMd, tags, rawMode };

  const existingTags = useMemo(() => getAllTags(cards).map((t) => t.name), [cards]);
  const suggestedTags = useMemo(() => {
    if (existingTags.length === 0) return [];
    const selected = new Set(tags);
    return existingTags.filter((t) => !selected.has(t)).slice(0, 6);
  }, [existingTags, tags]);

  const initialLinkCard = useMemo(
    () =>
      initialLinkCardId
        ? (getCardIndex(cards).activeById.get(initialLinkCardId) ?? null)
        : null,
    [cards, initialLinkCardId]
  );

  // Auto-grow frameless inline title textarea to match Obsidian's seamless H1 feel
  useLayoutEffect(() => {
    const el = titleTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [title]);

  // Auto-grow frameless raw Markdown textarea so the whole page scrolls as one surface
  useLayoutEffect(() => {
    if (!rawMode) return;
    const el = rawTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(320, el.scrollHeight)}px`;
  }, [rawMode, contentMd]);

  const flushAutoSave = useCallback(async () => {
    if (mode !== 'edit' || !editingCard || deletedRef.current) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const run = async () => {
      if (deletedRef.current) return;
      const cur = latestRef.current;
      const latestMd =
        !cur.rawMode && tipTapHandleRef.current
          ? tipTapHandleRef.current.flushMarkdown()
          : cur.contentMd;
      tipTapDirtyRef.current = false;
      const resolvedTitle = resolveCardTitle(cur.title, latestMd);
      const nextTagsKey = normalizeTagsKey(cur.tags);
      const prev = savedSnapshotRef.current;

      if (
        resolvedTitle === prev.title &&
        latestMd === prev.contentMd &&
        nextTagsKey === prev.tagsKey
      ) {
        setAutoSaveStatus('saved');
        return;
      }

      const prevSnapshot = { ...prev };
      savedSnapshotRef.current = {
        title: resolvedTitle,
        contentMd: latestMd,
        tagsKey: nextTagsKey,
      };
      setAutoSaveStatus('saving');

      try {
        await saveCard(
          {
            id: editingCard.id,
            parentId: null,
            title: resolvedTitle,
            contentMd: latestMd,
            tags: cur.tags,
          },
          { silent: true, stayInEditor: true }
        );
        everAutoSavedRef.current = true;
        setAutoSaveStatus('saved');
      } catch {
        savedSnapshotRef.current = prevSnapshot;
        setAutoSaveStatus('error');
      }
    };

    const nextChain = autoSaveChainRef.current.then(run, run);
    autoSaveChainRef.current = nextChain;
    return nextChain;
  }, [mode, editingCard, saveCard]);

  const scheduleDebouncedAutoSave = useCallback(() => {
    if (mode !== 'edit' || !editingCard || deletedRef.current) return;
    setAutoSaveStatus('dirty');
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void flushAutoSave();
    }, AUTO_SAVE_DEBOUNCE_MS);
  }, [mode, editingCard, flushAutoSave]);

  const handleTipTapDirty = useCallback(() => {
    tipTapDirtyRef.current = true;
    scheduleDebouncedAutoSave();
  }, [scheduleDebouncedAutoSave]);

  // Obsidian-style debounced silent auto-save for title, raw Markdown, and tags
  useEffect(() => {
    if (mode !== 'edit' || !editingCard || deletedRef.current) return;
    const resolvedTitle = resolveCardTitle(title, contentMd);
    const nextTagsKey = normalizeTagsKey(tags);
    const prev = savedSnapshotRef.current;
    const isDirty =
      tipTapDirtyRef.current ||
      resolvedTitle !== prev.title ||
      contentMd !== prev.contentMd ||
      nextTagsKey !== prev.tagsKey;

    if (!isDirty) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setAutoSaveStatus((s) => (s === 'saving' ? s : 'saved'));
      return;
    }

    scheduleDebouncedAutoSave();
  }, [mode, editingCard, title, contentMd, tags, scheduleDebouncedAutoSave]);

  // Flush any unsaved edits safely when unmounting (e.g. clicking another card on the left or pressing Esc)
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (mode !== 'edit' || !editingCard || deletedRef.current) return;
      const cur = latestRef.current;
      const latestMd =
        !cur.rawMode && tipTapHandleRef.current
          ? tipTapHandleRef.current.flushMarkdown()
          : cur.contentMd;
      const resolvedTitle = resolveCardTitle(cur.title, latestMd);
      const nextTagsKey = normalizeTagsKey(cur.tags);
      const prev = savedSnapshotRef.current;
      const changed =
        tipTapDirtyRef.current ||
        resolvedTitle !== prev.title ||
        latestMd !== prev.contentMd ||
        nextTagsKey !== prev.tagsKey;

      if (changed) {
        void useRollStore
          .getState()
          .saveCard(
            {
              id: editingCard.id,
              parentId: null,
              title: resolvedTitle,
              contentMd: latestMd,
              tags: cur.tags,
            },
            { silent: true, stayInEditor: true }
          )
          .then(() => useRollStore.getState().pruneOrphanAssets())
          .catch(() => {});
      } else if (everAutoSavedRef.current) {
        void useRollStore.getState().pruneOrphanAssets();
      }
    };
  }, [mode, editingCard]);

  const handleSwitchToRead = useCallback(async () => {
    if (mode !== 'edit' || !editingCard) return;
    await flushAutoSave();
    if (everAutoSavedRef.current) {
      void pruneOrphanAssets();
    }
    openReader(editingCard.id);
  }, [mode, editingCard, flushAutoSave, pruneOrphanAssets, openReader]);

  // Respond to global Cmd/Ctrl+E toggle event from App.tsx
  useEffect(() => {
    if (mode !== 'edit' || !editingCard) return;
    const onToggleMode = () => {
      void handleSwitchToRead();
    };
    window.addEventListener('motivacap:doc-pane-toggle-mode', onToggleMode);
    return () => window.removeEventListener('motivacap:doc-pane-toggle-mode', onToggleMode);
  }, [mode, editingCard, handleSwitchToRead]);

  const handleClosePanel = useCallback(async () => {
    if (mode === 'edit' && editingCard) {
      await flushAutoSave();
    }
    onClose();
  }, [mode, editingCard, flushAutoSave, onClose]);

  const handleDeleteCard = async () => {
    if (!editingCard || saving) return;
    deletedRef.current = true;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSaving(true);
    try {
      await softDeleteCard(editingCard.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const addTag = (raw: string) => {
    const cleaned = raw.trim().replace(/^#/, '');
    if (!cleaned) return;
    if (!tags.includes(cleaned)) {
      setTags((prev) => [...prev, cleaned]);
    }
    setTagInput('');
  };

  const handleCreateSave = async () => {
    const latestContentMd =
      !rawMode && tipTapHandleRef.current ? tipTapHandleRef.current.flushMarkdown() : contentMd;
    if (!title.trim() && !latestContentMd.trim()) {
      notify('请先填写标题或正文内容', 'error');
      return;
    }
    try {
      setSaving(true);
      await saveCard(
        {
          id: editingCard?.id,
          parentId: null,
          title: resolveCardTitle(title, latestContentMd),
          contentMd: latestContentMd,
          tags,
          joinRollGroupId:
            mode === 'create' && joinActiveGroup && activeGroupId ? activeGroupId : null,
          linkToCardIds:
            mode === 'create' && initialLinkCardId ? [initialLinkCardId] : undefined,
          initialCanvasPos: mode === 'create' ? initialCanvasPos : undefined,
        },
        { openReaderAfterCreate: true }
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRawInsertImage = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    for (const file of imageFiles) {
      const { asset } = await uploadImage(file);
      const alt = file.name.replace(/\.[^.]+$/, '') || '图片';
      setContentMd((prev) => `${prev ? `${prev}\n\n` : ''}![${alt}](rollidea://asset/${asset.id})\n`);
    }
  };

  const handleMarkdownBatch = async (res: LoadMarkdownBatchResult) => {
    if (res.drafts.length === 0) {
      if (res.errors.length > 0) {
        notify(res.errors[0], 'error');
      } else if (res.skipped.length > 0) {
        notify('请选择 .md / .markdown / .txt 格式文件', 'error');
      }
      return;
    }

    if (res.drafts.length > 1) {
      openMarkdownImportModal(res.drafts);
      return;
    }

    const draft = res.drafts[0];
    try {
      setImportingMd(true);
      const { rewriteImportedMarkdownImages } = await import('@/core/markdownImport');
      const { contentMd: rewrittenMd, importedImageCount } =
        await rewriteImportedMarkdownImages({
          contentMd: draft.contentMd,
          sourcePath: draft.sourcePath,
          uploadImage,
        });

      setTitle(draft.title);
      setContentMd(rewrittenMd);
      if (draft.tags.length > 0) {
        setTags((prev) => Array.from(new Set([...prev, ...draft.tags])));
      }
      setEditorRevision((v) => v + 1);

      const imgNote = importedImageCount > 0 ? `（已收编 ${importedImageCount} 张图片）` : '';
      notify(`已载入「${draft.title}」${imgNote}`, 'success');
    } catch (err) {
      notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setImportingMd(false);
    }
  };

  const handlePickMarkdown = async () => {
    if (importingMd) return;
    const { pickDesktopMarkdownFiles } = await import('@/core/markdownImport');
    const desktopRes = await pickDesktopMarkdownFiles();
    if (desktopRes !== null) {
      await handleMarkdownBatch(desktopRes);
      return;
    }
    mdFileInputRef.current?.click();
  };

  const handleBrowserMarkdownFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const { loadMarkdownDraftsFromBrowserFiles } = await import('@/core/markdownImport');
      const res = await loadMarkdownDraftsFromBrowserFiles(files);
      await handleMarkdownBatch(res);
    }
    e.target.value = '';
  };

  // Shared Obsidian-style frameless document header (accent bar + seamless inline title + quiet properties tags)
  const obsidianDocumentHeader = (
    <div className="space-y-2.5">
      {mode === 'create' && initialLinkCard && (
        <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/70 px-3 py-1 text-[11px] font-medium text-[var(--accent-soft-text)]">
          <Link2 className="h-3 w-3 shrink-0" />
          <span className="truncate">保存后自动建立双链：{initialLinkCard.title}</span>
        </div>
      )}

      <div
        className="h-[3px] w-8 rounded-full transition-colors duration-200"
        style={{ backgroundColor: accentColor }}
      />

      {/* Frameless Obsidian Inline Title (matches Reading View h1 identically; Enter jumps straight to body) */}
      <textarea
        ref={titleTextareaRef}
        rows={1}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (rawMode) {
              rawTextareaRef.current?.focus();
            } else {
              tipTapHandleRef.current?.focusStart();
            }
          }
        }}
        placeholder={initialLinkCard ? '输入关联卡片主题…' : '无标题灵感'}
        autoFocus={mode === 'create'}
        className="block w-full resize-none overflow-hidden border-none bg-transparent p-0 text-2xl leading-snug font-bold tracking-tight text-[var(--text-primary)] placeholder-[var(--text-muted)]/60 outline-none"
        data-testid="editor-title-input"
      />

      {/* Quiet Obsidian-style Inline Properties / Tags Strip */}
      <div className="space-y-1.5 border-b border-[var(--border-subtle)]/65 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <TagIcon className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-70" />
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)]/75 px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent-soft-text)]"
            >
              #{tag}
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                className="opacity-65 transition hover:opacity-100"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
          <div className="inline-flex items-center gap-1">
            <input
              type="text"
              value={tagInput}
              onFocus={() => setTagInputFocused(true)}
              onBlur={() => setTimeout(() => setTagInputFocused(false), 140)}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addTag(tagInput);
                }
              }}
              placeholder="添加标签…"
              className="w-24 bg-transparent py-0.5 text-[11.5px] text-[var(--text-primary)] placeholder-[var(--text-muted)]/75 outline-none transition-[width] focus:w-32"
            />
            {tagInput.trim() && (
              <button
                type="button"
                onClick={() => addTag(tagInput)}
                className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
              >
                <Plus className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {(tagInputFocused || tagInput.trim().length > 0) && suggestedTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <span className="text-[var(--text-muted)]">常用：</span>
            {suggestedTags.map((t) => (
              <button
                key={t}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addTag(t)}
                className="rounded-md bg-[var(--bg-card-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
              >
                +{t}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-card)]"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 's' || e.key === 'Enter')) {
          e.preventDefault();
          if (mode === 'edit') {
            void flushAutoSave();
          } else {
            void handleCreateSave();
          }
        }
      }}
      data-testid="card-editor-modal"
    >
      {/* Obsidian Minimal Top Pane Header */}
      <header className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => void handleClosePanel()}
            aria-label="返回"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] lg:hidden"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {mode === 'edit' ? (
            <span
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--bg-card-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-muted)]"
              data-testid="editor-autosave-status"
            >
              {autoSaveStatus === 'saving' ? (
                <span>保存中…</span>
              ) : autoSaveStatus === 'dirty' ? (
                <span>编辑中…</span>
              ) : autoSaveStatus === 'error' ? (
                <span style={{ color: 'var(--danger-text)' }}>保存失败</span>
              ) : (
                <>
                  <Check className="h-3 w-3 text-[var(--accent)]" />
                  <span>已保存</span>
                </>
              )}
            </span>
          ) : (
            <span className="hidden whitespace-nowrap text-sm font-semibold text-[var(--text-primary)] sm:inline">
              新建卡片
            </span>
          )}

          <button
            type="button"
            title={rawMode ? '切回实时编辑（所见即所得）' : '切换 Markdown 源码'}
            aria-label={rawMode ? '切回实时编辑（所见即所得）' : '切换 Markdown 源码'}
            onClick={() => {
              if (!rawMode && tipTapHandleRef.current) {
                const flushed = tipTapHandleRef.current.flushMarkdown();
                setContentMd(flushed);
              }
              setRawMode((v) => !v);
            }}
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border text-[11px] font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent-soft-text)] sm:h-7 sm:w-auto sm:px-2.5 ${
              rawMode
                ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/75 text-[var(--accent-soft-text)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)]'
            }`}
            data-testid="toggle-markdown-source-btn"
          >
            {rawMode ? (
              <>
                <Eye className="h-3.5 w-3.5 text-[var(--accent)] sm:h-3 sm:w-3" />
                <span className="hidden sm:inline">实时预览</span>
              </>
            ) : (
              <>
                <Code2 className="h-3.5 w-3.5 text-[var(--accent)] sm:h-3 sm:w-3" />
                <span className="hidden sm:inline">源码</span>
              </>
            )}
          </button>

          {mode === 'create' && (
            <>
              <button
                type="button"
                title="导入 Markdown (.md)"
                aria-label="导入 Markdown (.md)"
                disabled={importingMd || saving}
                onClick={() => void handlePickMarkdown()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent-soft-text)] disabled:opacity-50 sm:h-7 sm:w-auto sm:px-2.5"
                data-testid="editor-import-md-btn"
              >
                <FileUp className="h-3.5 w-3.5 text-[var(--accent)] sm:h-3 sm:w-3" />
                <span className="hidden sm:inline">{importingMd ? '导入中…' : '导入 .md'}</span>
              </button>
              <input
                ref={mdFileInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain,*/*"
                onChange={(e) => void handleBrowserMarkdownFiles(e)}
                className="hidden"
              />
            </>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {mode === 'create' && activeGroupId && activeGroupName && (
            <button
              type="button"
              role="checkbox"
              aria-checked={joinActiveGroup}
              aria-label={`加入当前分组「${activeGroupName}」`}
              title={
                joinActiveGroup
                  ? `保存时将加入分组「${activeGroupName}」`
                  : `点击勾选：保存时加入分组「${activeGroupName}」`
              }
              onClick={() => setJoinActiveGroup((v) => !v)}
              className={`inline-flex h-7 max-w-[116px] min-w-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors sm:max-w-[140px] ${
                joinActiveGroup
                  ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/75 text-[var(--accent-soft-text)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              data-testid="editor-join-group-toggle"
            >
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                  joinActiveGroup
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                }`}
              >
                {joinActiveGroup && <Check className="h-2.5 w-2.5 stroke-[3]" />}
              </span>
              <ListFilter className="h-3 w-3 shrink-0 opacity-80" />
              <span className="truncate">{activeGroupName}</span>
            </button>
          )}

          {mode === 'edit' ? (
            <button
              type="button"
              title="切换到阅读模式 (Cmd/Ctrl+E)"
              onClick={() => void handleSwitchToRead()}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent-soft-text)] transition hover:border-[var(--accent)] active:scale-95"
              data-testid="doc-pane-to-read-btn"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>阅读</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateSave()}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-50"
              data-testid="save-card-btn"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中…' : '保存'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleClosePanel()}
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition hover:text-[var(--text-primary)] lg:flex"
            aria-label="关闭文档面板"
            title="关闭 (Esc)"
            data-testid="doc-pane-close-btn"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Full-Page Frameless Writing Surface (Live Preview or Raw Markdown Source) */}
      {rawMode ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-card)]">
          {/* Slim Source Ribbon matching Live Preview Ribbon */}
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)]/75 bg-[var(--bg-card)] px-5 py-1.5 sm:px-6">
            <span className="text-[11px] text-[var(--text-muted)]">
              Markdown 源码（支持 GFM、==高亮==、[[双链]]）
            </span>
            <button
              type="button"
              onClick={() => rawFileInputRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
            >
              <ImagePlus className="h-3.5 w-3.5 text-[var(--accent)]" />
              插入图片
            </button>
            <input
              ref={rawFileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                void handleRawInsertImage(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>

          <div
            className="roll-scroll flex min-h-0 flex-1 cursor-text flex-col overflow-y-auto px-6 pt-6 pb-20 sm:px-8 sm:pt-7"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                rawTextareaRef.current?.focus();
              }
            }}
          >
            <div className="cursor-default" onClick={(e) => e.stopPropagation()}>
              {obsidianDocumentHeader}
            </div>
            <textarea
              ref={rawTextareaRef}
              value={contentMd}
              onChange={(e) => setContentMd(e.target.value)}
              placeholder="# 开始写作… 支持 Markdown、==高亮==、[[双链]]"
              className="mt-4 w-full flex-1 resize-none overflow-hidden border-none bg-transparent p-0 font-mono text-[13.5px] leading-[1.75] text-[var(--text-primary)] placeholder-[var(--text-muted)]/60 outline-none"
              data-testid="editor-raw-textarea"
            />
          </div>
        </div>
      ) : (
        <TipTapEditor
          key={`${editingCard?.id ?? 'new'}-${rawMode ? 'raw' : 'wysiwyg'}-${editorRevision}`}
          markdown={contentMd}
          onChangeMarkdown={setContentMd}
          onDirty={handleTipTapDirty}
          documentHeader={obsidianDocumentHeader}
          editorHandleRef={tipTapHandleRef}
        />
      )}

      {/* Quiet Obsidian-style Bottom Status Bar (Edit Mode) */}
      {mode === 'edit' && editingCard && (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)]/75 bg-[var(--bg-card)] px-5 py-2 sm:px-6">
          <span className="truncate text-[11px] text-[var(--text-muted)]">
            Cmd/Ctrl+E 切换阅读 · 实时自动保存
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDeleteCard()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)] disabled:opacity-50"
            data-testid="editor-delete-card-btn"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除
          </button>
        </footer>
      )}
    </div>
  );
};
