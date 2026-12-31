import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Tag as TagIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';
import { getAllTags } from '@/core/treeRules';
import {
  loadMarkdownDraftsFromBrowserFiles,
  pickDesktopMarkdownFiles,
  type ParsedMarkdownDraft,
} from '@/core/markdownImport';

function summarizeBody(contentMd: string): string {
  const plain = contentMd
    .replace(/```[\s\S]*?```/g, ' [代码块] ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) => (alt ? ` [图片:${alt}] ` : ' [图片] '))
    .replace(/!\[\[[^\]]+\]\]/g, ' [图片] ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*`~=_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain || '（无正文内容）';
}

export const MarkdownImportModal: React.FC = () => {
  const markdownImport = useRollStore((s) => s.markdownImport);
  const closeMarkdownImportModal = useRollStore((s) => s.closeMarkdownImportModal);
  const commitMarkdownImports = useRollStore((s) => s.commitMarkdownImports);
  const cards = useRollStore((s) => s.cards);
  const notify = useRollStore((s) => s.notify);

  const [items, setItems] = useState<ParsedMarkdownDraft[]>([]);
  const [extraTags, setExtraTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [importing, setImporting] = useState(false);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (markdownImport.open) {
      setItems(markdownImport.drafts.map((d) => ({ ...d, tags: [...d.tags] })));
      setExtraTags([]);
      setTagInput('');
      setImporting(false);
    }
  }, [markdownImport.open, markdownImport.drafts]);

  const existingTags = useMemo(() => getAllTags(cards).map((t) => t.name), [cards]);

  const totalCandidateImages = useMemo(
    () => items.reduce((sum, item) => sum + item.imageCandidateCount, 0),
    [items]
  );

  const addExtraTag = (raw: string) => {
    const cleaned = raw.trim().replace(/^#+/, '');
    if (!cleaned) return;
    if (!extraTags.includes(cleaned)) {
      setExtraTags((prev) => [...prev, cleaned]);
    }
    setTagInput('');
  };

  const appendBatchResult = (res: {
    drafts: ParsedMarkdownDraft[];
    skipped: string[];
    errors: string[];
  }) => {
    if (res.drafts.length > 0) {
      setItems((prev) => [...prev, ...res.drafts]);
    }
    if (res.errors.length > 0) {
      notify(res.errors[0], 'error');
    } else if (res.skipped.length > 0 && res.drafts.length === 0) {
      notify('请选择 .md / .markdown / .txt 格式文件', 'error');
    }
  };

  const handleAddMoreClick = async () => {
    const desktopRes = await pickDesktopMarkdownFiles();
    if (desktopRes !== null) {
      appendBatchResult(desktopRes);
      return;
    }
    addMoreInputRef.current?.click();
  };

  const handleAddMoreBrowserFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const res = await loadMarkdownDraftsFromBrowserFiles(files);
      appendBatchResult(res);
    }
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (items.length === 0 || importing) return;
    try {
      setImporting(true);
      await commitMarkdownImports(
        items.map((item) => ({
          title: item.title,
          contentMd: item.contentMd,
          tags: item.tags,
          sourcePath: item.sourcePath,
        })),
        extraTags
      );
    } catch (err) {
      notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  if (!markdownImport.open) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-5 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={() => {
        if (!importing) closeMarkdownImportModal();
      }}
      data-testid="markdown-import-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[var(--accent)]" />
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  导入本地 Markdown
                </span>
                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-soft-text)]">
                  {items.length} 个文件
                </span>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={closeMarkdownImportModal}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition hover:text-[var(--text-primary)] disabled:opacity-40"
                aria-label="关闭导入弹窗"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="roll-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Optional Unified Extra Tags */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <TagIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                  统一附加标签（可选）
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {extraTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-soft-text)]"
                    >
                      #{tag}
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => setExtraTags((prev) => prev.filter((t) => t !== tag))}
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
                      disabled={importing}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          addExtraTag(tagInput);
                        }
                      }}
                      placeholder="输入标签后回车…"
                      className="w-32 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                    />
                    {tagInput.trim() && (
                      <button
                        type="button"
                        onClick={() => addExtraTag(tagInput)}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)]"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {existingTags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {existingTags
                      .filter((t) => !extraTags.includes(t))
                      .slice(0, 6)
                      .map((t) => (
                        <button
                          key={t}
                          type="button"
                          disabled={importing}
                          onClick={() => addExtraTag(t)}
                          className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                        >
                          +{t}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* Parsed File List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    待导入卡片预览（可点击修改标题）
                  </span>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleAddMoreClick()}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent-soft-text)] disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    继续添加
                  </button>
                  <input
                    ref={addMoreInputRef}
                    type="file"
                    multiple
                    accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain,*/*"
                    onChange={(e) => void handleAddMoreBrowserFiles(e)}
                    className="hidden"
                  />
                </div>

                {items.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-strong)] px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                    列表已清空，可点击右上角「继续添加」选择新的 Markdown 文件。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {items.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3"
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <input
                              type="text"
                              value={item.title}
                              disabled={importing}
                              onChange={(e) => {
                                const val = e.target.value;
                                setItems((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, title: val } : it))
                                );
                              }}
                              placeholder="卡片标题…"
                              className="w-full rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-semibold text-[var(--text-primary)] outline-none transition hover:border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-card)]"
                            />
                            <p className="line-clamp-2 px-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                              {summarizeBody(item.contentMd)}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 px-1.5 pt-0.5">
                              <span className="rounded-md bg-[var(--secondary-soft)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                {item.fileName}
                              </span>
                              {item.imageCandidateCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-soft-text)]">
                                  <ImageIcon className="h-2.5 w-2.5" />
                                  将收编 {item.imageCandidateCount} 张图片
                                </span>
                              )}
                              {item.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={importing}
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                            title="移出本次导入"
                            aria-label={`移出 ${item.fileName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {totalCandidateImages > 0 && (
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  提示：检测到的本地图片或 Base64 内嵌图将自动压缩转为 MotivaCap 本地资产，并在开启 WebDAV 后自动多端同步。
                </p>
              )}
            </div>

            {/* Footer */}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
              <button
                type="button"
                disabled={importing}
                onClick={closeMarkdownImportModal}
                className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={importing || items.length === 0}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-50"
                data-testid="confirm-md-import-btn"
              >
                <Upload className="h-3.5 w-3.5" />
                {importing ? '正在导入…' : `导入 ${items.length} 张卡片`}
              </button>
            </div>
      </div>
    </div>
  );
};
