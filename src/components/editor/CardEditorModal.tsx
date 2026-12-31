import React, { useMemo, useRef, useState } from 'react';
import {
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
import type { LoadMarkdownBatchResult } from '@/core/markdownImport';
import { TipTapEditor, type TipTapEditorHandle } from './TipTapEditor';

interface CardEditorFormProps {
  mode: 'create' | 'edit';
  editingCard: Card | null;
  initialLinkCardId: string | null;
  initialCanvasPos: { x: number; y: number } | null;
}

const CardEditorForm: React.FC<CardEditorFormProps> = ({
  mode,
  editingCard,
  initialLinkCardId,
  initialCanvasPos,
}) => {
  const cards = useRollStore((s) => s.cards);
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
  const closeEditor = useRollStore((s) => s.closeEditor);
  const saveCard = useRollStore((s) => s.saveCard);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);
  const uploadImage = useRollStore((s) => s.uploadImage);
  const openMarkdownImportModal = useRollStore((s) => s.openMarkdownImportModal);
  const notify = useRollStore((s) => s.notify);

  const [title, setTitle] = useState(() => (editingCard ? editingCard.title : ''));
  const [contentMd, setContentMd] = useState(() => (editingCard ? editingCard.contentMd : ''));
  const [joinActiveGroup, setJoinActiveGroup] = useState(true);
  const [tags, setTags] = useState<string[]>(() => (editingCard ? [...editingCard.tags] : []));
  const [tagInput, setTagInput] = useState('');
  const [rawMode, setRawMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importingMd, setImportingMd] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);

  const rawFileInputRef = useRef<HTMLInputElement | null>(null);
  const mdFileInputRef = useRef<HTMLInputElement | null>(null);
  const tipTapHandleRef = useRef<TipTapEditorHandle | null>(null);

  const existingTags = useMemo(() => getAllTags(cards).map((t) => t.name), [cards]);
  const suggestedTags = useMemo(() => {
    if (existingTags.length === 0) return [];
    const selected = new Set(tags);
    return existingTags.filter((t) => !selected.has(t)).slice(0, 8);
  }, [existingTags, tags]);

  const initialLinkCard = useMemo(
    () => (initialLinkCardId ? (getCardIndex(cards).activeById.get(initialLinkCardId) ?? null) : null),
    [cards, initialLinkCardId]
  );

  const handleDeleteCard = async () => {
    if (!editingCard || saving) return;
    setSaving(true);
    try {
      await softDeleteCard(editingCard.id);
      closeEditor();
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

  const handleSave = async () => {
    const latestContentMd =
      !rawMode && tipTapHandleRef.current ? tipTapHandleRef.current.flushMarkdown() : contentMd;
    if (!title.trim() && !latestContentMd.trim()) {
      notify('请先填写标题或正文内容', 'error');
      return;
    }
    try {
      setSaving(true);
      await saveCard({
        id: editingCard?.id,
        parentId: null,
        title:
          title.trim() ||
          latestContentMd.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 32) ||
          '未命名灵感',
        contentMd: latestContentMd,
        tags,
        joinRollGroupId:
          mode === 'create' && joinActiveGroup && activeGroupId ? activeGroupId : null,
        linkToCardIds:
          mode === 'create' && initialLinkCardId ? [initialLinkCardId] : undefined,
        initialCanvasPos: mode === 'create' ? initialCanvasPos : undefined,
      });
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

    // Multiple files: hand off to batch confirmation modal
    if (res.drafts.length > 1) {
      openMarkdownImportModal(res.drafts);
      return;
    }

    // Single file inside Create Editor: populate directly for immediate review/editing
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

  return (
    <div
      className="mc-fade-in fixed inset-0 z-40 flex items-end justify-center p-0 sm:items-center sm:p-5 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={closeEditor}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'Enter')) {
          e.preventDefault();
          void handleSave();
        }
      }}
      data-testid="card-editor-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
        {/* Modal Header (strict single row on both mobile & desktop) */}
        <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <span className="hidden whitespace-nowrap text-sm font-semibold text-[var(--text-primary)] sm:inline">
              {mode === 'edit' ? '编辑卡片' : '记录新灵感'}
            </span>
            <button
              type="button"
              title={rawMode ? '切回所见即所得' : '切换 Markdown 源码'}
              aria-label={rawMode ? '切回所见即所得' : '切换 Markdown 源码'}
              onClick={() => {
                if (!rawMode && tipTapHandleRef.current) {
                  tipTapHandleRef.current.flushMarkdown();
                }
                setRawMode((v) => !v);
              }}
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border text-[11px] font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent-soft-text)] sm:h-auto sm:w-auto sm:px-2.5 sm:py-1 ${
                rawMode
                  ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/75 text-[var(--accent-soft-text)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)]'
              }`}
              data-testid="toggle-markdown-source-btn"
            >
              {rawMode ? (
                <>
                  <Eye className="h-3.5 w-3.5 text-[var(--accent)] sm:h-3 sm:w-3" />
                  <span className="hidden sm:inline">切回所见即所得</span>
                </>
              ) : (
                <>
                  <Code2 className="h-3.5 w-3.5 text-[var(--accent)] sm:h-3 sm:w-3" />
                  <span className="hidden sm:inline">Markdown 源码</span>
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
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent-soft-text)] disabled:opacity-50 sm:h-auto sm:w-auto sm:px-2.5 sm:py-1"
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
            {/* Compact Join Active Focus Group Toggle (sits right beside Save without taking body height) */}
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
                className={`inline-flex h-8 max-w-[126px] min-w-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors sm:max-w-[150px] ${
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
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-50 sm:px-4"
              data-testid="save-card-btn"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={closeEditor}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="关闭编辑器"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Editor Body */}
        <div className="roll-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {mode === 'create' && initialLinkCard && (
            <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/70 px-3 py-1 text-[11px] font-medium text-[var(--accent-soft-text)]">
              <Link2 className="h-3 w-3 shrink-0" />
              <span className="truncate">保存后自动建立双链：{initialLinkCard.title}</span>
            </div>
          )}

          {/* Card Title */}
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={initialLinkCard ? '输入关联卡片主题…' : '输入灵感或项目主题…'}
            autoFocus
            className="w-full border-b border-[var(--border-subtle)] bg-transparent pb-2.5 text-xl font-bold text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
            data-testid="editor-title-input"
          />

          {/* WYSIWYG or Raw Markdown Editor */}
          {rawMode ? (
            <div className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
                <span className="text-[11px] text-[var(--text-muted)]">
                  纯 Markdown 源码模式（支持 GFM、==高亮==、[[双链]]）
                </span>
                <button
                  type="button"
                  onClick={() => rawFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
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
              <textarea
                value={contentMd}
                onChange={(e) => setContentMd(e.target.value)}
                placeholder="# 写下你的 Markdown 灵感…"
                rows={11}
                className="roll-scroll w-full resize-none bg-transparent p-4 font-mono text-sm leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
                data-testid="editor-raw-textarea"
              />
            </div>
          ) : (
            <TipTapEditor
              key={`${editingCard?.id ?? 'new'}-${rawMode ? 'raw' : 'wysiwyg'}-${editorRevision}`}
              markdown={contentMd}
              onChangeMarkdown={setContentMd}
              editorHandleRef={tipTapHandleRef}
            />
          )}

          {/* Tags Input */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <TagIcon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs text-[var(--accent-soft-text)]"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTag(tagInput);
                    }
                  }}
                  placeholder="添加标签，回车确认"
                  className="w-36 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                />
                {tagInput.trim() && (
                  <button
                    type="button"
                    onClick={() => addTag(tagInput)}
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {suggestedTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                <span className="text-[var(--text-muted)]">常用：</span>
                {suggestedTags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => addTag(t)}
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    +{t}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Edit-Mode Footer: Soft Delete Action */}
        {mode === 'edit' && editingCard && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-5 py-3">
            <span className="text-[11px] text-[var(--text-muted)]">
              删除后可在侧边栏回收站中随时恢复（双链与画布位置一并保留）
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDeleteCard()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--danger-border)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)] disabled:opacity-50"
              data-testid="editor-delete-card-btn"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除卡片
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const CardEditorModal: React.FC = () => {
  const editorState = useRollStore((s) => s.editor);
  const cards = useRollStore((s) => s.cards);

  const editingCard = useMemo(
    () =>
      editorState.mode === 'edit' && editorState.editingCardId
        ? (getCardIndex(cards).activeById.get(editorState.editingCardId) ?? null)
        : null,
    [cards, editorState.mode, editorState.editingCardId]
  );

  if (!editorState.open) return null;

  return (
    <CardEditorForm
      key={editorState.sessionId}
      mode={editorState.mode}
      editingCard={editingCard}
      initialLinkCardId={editorState.initialLinkCardId}
      initialCanvasPos={editorState.initialCanvasPos}
    />
  );
};
