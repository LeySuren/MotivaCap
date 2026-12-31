import { describe, expect, it, vi } from 'vitest';
import {
  isMarkdownFileName,
  parseMarkdownDocument,
  rewriteImportedMarkdownImages,
} from '@/core/markdownImport';
import type { MediaAsset } from '@/types';

describe('markdownImport', () => {
  it('recognizes supported Markdown extensions case-insensitively', () => {
    expect(isMarkdownFileName('idea.md')).toBe(true);
    expect(isMarkdownFileName('Notes.MARKDOWN')).toBe(true);
    expect(isMarkdownFileName('draft.txt')).toBe(true);
    expect(isMarkdownFileName('photo.png')).toBe(false);
    expect(isMarkdownFileName('archive.zip')).toBe(false);
  });

  it('parses YAML frontmatter title & inline array tags and strips frontmatter from body', () => {
    const raw = [
      '\uFEFF---',
      'id: "old-id-should-be-ignored"',
      'title: "灵感卡片：\\"极简\\"设计"',
      'tags: ["产品", "#设计", "产品"]',
      '---',
      '',
      '正文里包含 #不是标签 的普通文字。',
      '',
      '## 二级标题保留',
    ].join('\r\n');

    const draft = parseMarkdownDocument({ fileName: 'fallback.md', content: raw });
    expect(draft.title).toBe('灵感卡片："极简"设计');
    expect(draft.tags).toEqual(['产品', '设计']);
    expect(draft.contentMd).toBe('正文里包含 #不是标签 的普通文字。\n\n## 二级标题保留');
  });

  it('parses multiline YAML list tags and falls back to leading H1 (removing duplicate H1)', () => {
    const raw = [
      '---',
      'tags:',
      '  - 阅读笔记',
      '  - 认知科学',
      '---',
      '',
      '# 刻意练习的核心原则',
      '',
      '第一段正文内容。',
    ].join('\n');

    const draft = parseMarkdownDocument({ fileName: 'practice.md', content: raw });
    expect(draft.title).toBe('刻意练习的核心原则');
    expect(draft.tags).toEqual(['阅读笔记', '认知科学']);
    expect(draft.contentMd).toBe('第一段正文内容。');
  });

  it('falls back to filename when neither frontmatter title nor leading H1 exists', () => {
    const raw = '## 只是二级标题\n\n一些零散想法 #tag不应该自动提取';
    const draft = parseMarkdownDocument({ fileName: '周末露营清单.md', content: raw });
    expect(draft.title).toBe('周末露营清单');
    expect(draft.tags).toEqual([]);
    expect(draft.contentMd).toBe(raw);
  });

  it('rewrites base64 images & desktop relative/Obsidian/HTML images while skipping code blocks', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

    let seq = 0;
    const uploadImage = vi.fn(async (_blob: Blob) => {
      seq += 1;
      const asset: MediaAsset = {
        id: `asset_${seq}`,
        kind: 'image',
        relPath: `assets/asset_${seq}.png`,
        mimeType: 'image/png',
        sizeBytes: 68,
        createdAt: Date.now(),
      };
      return { asset };
    });

    const loadLocalImage = vi.fn(async (_mdPath: string, relRef: string) => {
      if (relRef === './missing.png') return null;
      return {
        mime: 'image/png',
        base64: tinyPngBase64,
        fileName: 'pic.png',
      };
    });

    const contentMd = [
      '![本地图](./cover.png)',
      '![重复引用](./cover.png)',
      '![缺失图](./missing.png)',
      '![网络图](https://example.com/remote.jpg)',
      `![内嵌图](data:image/png;base64,${tinyPngBase64})`,
      '![[diagram.png|系统架构]]',
      '<img src="assets/photo%201.png" alt="配图" />',
      '',
      '```md',
      '![代码块内不改写](./inside-code.png)',
      '```',
      '',
      '行内代码 `![inline](./inline.png)` 也不改写。',
    ].join('\n');

    const res = await rewriteImportedMarkdownImages({
      contentMd,
      sourcePath: '/Users/demo/notes/test.md',
      uploadImage,
      loadLocalImage,
    });

    // ./cover.png (deduped), base64, diagram.png, assets/photo%201.png => 4 distinct assets
    expect(res.importedImageCount).toBe(4);
    expect(uploadImage).toHaveBeenCalledTimes(4);
    expect(res.contentMd).toContain('![本地图](rollidea://asset/asset_1)');
    expect(res.contentMd).toContain('![重复引用](rollidea://asset/asset_1)');
    expect(res.contentMd).toContain('![缺失图](./missing.png)');
    expect(res.contentMd).toContain('![网络图](https://example.com/remote.jpg)');
    expect(res.contentMd).toContain('![内嵌图](rollidea://asset/asset_2)');
    expect(res.contentMd).toContain('![系统架构](rollidea://asset/asset_3)');
    expect(res.contentMd).toContain('![配图](rollidea://asset/asset_4)');
    expect(res.contentMd).toContain('![代码块内不改写](./inside-code.png)');
    expect(res.contentMd).toContain('`![inline](./inline.png)`');
  });
});
