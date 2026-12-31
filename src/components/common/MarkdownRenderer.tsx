import React, { memo, useEffect, useMemo, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { Link2 } from 'lucide-react';
import { resolveAssetUrlSync, useRollStore } from '@/store/useRollStore';
import { extractAssetIdsFromMarkdown } from '@/core/treeRules';

interface MarkdownRendererProps {
  contentMd: string;
  interactiveTasks?: boolean;
  onToggleTask?: (taskIndex: number) => void;
  onImageClick?: (url: string) => void;
  onImageLoad?: () => void;
  compactImages?: boolean;
  hideImages?: boolean;
  className?: string;
}

const WIKI_PROTOCOL = 'rollidea-wiki://';
const EMPTY_ASSET_URLS: Record<string, string> = {};
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];

function transformMarkdownUrl(url: string): string {
  if (
    url.startsWith('rollidea://') ||
    url.startsWith(WIKI_PROTOCOL) ||
    url.startsWith('rollidea-mark://') ||
    url.startsWith('blob:') ||
    url.startsWith('data:')
  ) {
    return url;
  }
  return url;
}

function preprocessCustomSyntax(md: string): string {
  const parts = md.split(/(```[\s\S]*?```)/g);
  return parts
    .map((segment) => {
      if (segment.startsWith('```')) return segment;
      let out = segment.replace(
        /\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g,
        (_, target: string, alias?: string) => {
          const cleanTarget = target.trim();
          const label = (alias ?? target).trim();
          return `[${label}](${WIKI_PROTOCOL}${encodeURIComponent(cleanTarget)})`;
        }
      );
      out = out.replace(/==([^=\n]+)==/g, (_, text: string) => {
        return `[${text}](rollidea-mark://highlight)`;
      });
      return out;
    })
    .join('');
}

const MarkdownRendererInner: React.FC<MarkdownRendererProps> = ({
  contentMd,
  interactiveTasks = false,
  onToggleTask,
  onImageClick,
  onImageLoad,
  compactImages = false,
  hideImages = false,
  className = '',
}) => {
  const assetUrls = useRollStore((s) => (hideImages ? EMPTY_ASSET_URLS : s.assetUrls));
  const ensureAssetUrl = useRollStore((s) => s.ensureAssetUrl);
  const openWikiLink = useRollStore((s) => s.openWikiLink);

  const assetIds = useMemo(
    () => (hideImages ? [] : extractAssetIdsFromMarkdown(contentMd)),
    [contentMd, hideImages]
  );

  useEffect(() => {
    if (hideImages || assetIds.length === 0) return;
    for (const id of assetIds) {
      if (!assetUrls[id] && !resolveAssetUrlSync(id)) {
        void ensureAssetUrl(id);
      }
    }
  }, [hideImages, assetIds, assetUrls, ensureAssetUrl]);

  const processedMd = useMemo(() => preprocessCustomSyntax(contentMd), [contentMd]);

  const taskCounterRef = useRef(0);
  taskCounterRef.current = 0;

  return (
    <div className={`roll-prose ${className}`}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        urlTransform={transformMarkdownUrl}
        components={{
          img({ src, alt }) {
            if (hideImages) return null;
            let resolvedSrc = src ?? '';
            const assetMatch = resolvedSrc.match(/^rollidea:\/\/asset\/([A-Za-z0-9_-]+)$/);
            if (assetMatch) {
              resolvedSrc = assetUrls[assetMatch[1]] ?? resolveAssetUrlSync(assetMatch[1]) ?? '';
            }
            if (!resolvedSrc) {
              return (
                <div className="my-2 flex h-32 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-xs text-[var(--text-muted)]">
                  正在加载图片…
                </div>
              );
            }
            return (
              <img
                src={resolvedSrc}
                alt={alt ?? ''}
                decoding="async"
                onLoad={onImageLoad}
                onClick={(e) => {
                  if (onImageClick) {
                    e.stopPropagation();
                    onImageClick(resolvedSrc);
                  }
                }}
                className={`${
                  compactImages ? 'max-h-[26dvh] sm:max-h-[32dvh] w-full' : 'max-h-[460px] w-full'
                } ${
                  onImageClick ? 'cursor-zoom-in transition hover:brightness-110' : ''
                }`}
              />
            );
          },
          a({ href, children }) {
            if (href === 'rollidea-mark://highlight') {
              return <mark>{children}</mark>;
            }
            if (href && href.startsWith(WIKI_PROTOCOL)) {
              const target = decodeURIComponent(href.slice(WIKI_PROTOCOL.length));
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openWikiLink(target);
                  }}
                  className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[0.9em] font-medium text-[var(--accent-soft-text)] transition hover:bg-[var(--accent-soft-hover)] active:scale-95"
                >
                  <Link2 className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                  <span>{children}</span>
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                {children}
              </a>
            );
          },
          input({ type, checked }) {
            if (type !== 'checkbox') return null;
            const currentIdx = taskCounterRef.current;
            taskCounterRef.current += 1;
            return (
              <input
                type="checkbox"
                checked={Boolean(checked)}
                readOnly={!interactiveTasks}
                onChange={(e) => {
                  e.stopPropagation();
                  if (interactiveTasks && onToggleTask) {
                    onToggleTask(currentIdx);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-[var(--border-strong)] bg-[var(--bg-card-subtle)] accent-[var(--accent)]"
              />
            );
          },
        }}
      >
        {processedMd}
      </ReactMarkdown>
    </div>
  );
};

export const MarkdownRenderer = memo(MarkdownRendererInner);
