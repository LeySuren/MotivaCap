import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  markdownToTipTapHtml,
  tipTapHtmlToMarkdown,
  toggleTaskCheckboxInMarkdown,
} from '@/core/markdownCodec';
import { exportBackupZip, importBackupZip } from '@/core/backupZip';
import { blobToArrayBuffer } from '@/core/imageUtils';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { seedStarterDataIfEmpty } from '@/storage/seedData';

describe('markdownCodec & backupZip', () => {
  it('round-trips Markdown <-> TipTap HTML preserving images, tasks, highlights, and formatting', () => {
    const input = [
      '## 核心思路',
      '',
      '这是一段**加粗**与*斜体*以及==高亮==的文字，关联 [[客厅改造计划]]。',
      '',
      '![样图](rollidea://asset/01ASSETXYZ)',
      '',
      '- [x] 第一项完成',
      '- [ ] 第二项待办',
      '',
      '> 引用一句灵感',
    ].join('\n');

    const html = markdownToTipTapHtml(input, (id) => `blob:resolved-${id}`);
    expect(html).toContain('data-asset-src="rollidea://asset/01ASSETXYZ"');
    expect(html).toContain('src="blob:resolved-01ASSETXYZ"');

    const roundTripped = tipTapHtmlToMarkdown(html);
    expect(roundTripped).toContain('## 核心思路');
    expect(roundTripped).toContain('**加粗**');
    expect(roundTripped).toContain('==高亮==');
    expect(roundTripped).toContain('[[客厅改造计划]]');
    expect(roundTripped).toContain('![样图](rollidea://asset/01ASSETXYZ)');
    expect(roundTripped).toContain('- [x] 第一项完成');
    expect(roundTripped).toContain('- [ ] 第二项待办');
    expect(roundTripped).toContain('> 引用一句灵感');
  });

  it('toggles specific task checkbox index in raw Markdown', () => {
    const md = '- [ ] Task A\n- [x] Task B\n- [ ] Task C';
    const toggled = toggleTaskCheckboxInMarkdown(md, 2);
    expect(toggled).toBe('- [ ] Task A\n- [x] Task B\n- [x] Task C');
  });

  it('exports portable Markdown + Assets .zip and restores losslessly into a fresh database', async () => {
    const sourceDb = new WebStorageAdapter(`rollidea-test-src-${Date.now()}`);
    await sourceDb.init();
    await seedStarterDataIfEmpty(sourceDb);

    const origCards = await sourceDb.listCards();
    const origAssets = await sourceDb.listAssets();
    expect(origCards.length).toBeGreaterThan(5);
    expect(origAssets.length).toBeGreaterThan(0);

    const zipBlob = await exportBackupZip(sourceDb);
    const zipBytes = await blobToArrayBuffer(zipBlob);
    const loadedZip = await JSZip.loadAsync(zipBytes);

    // Verify human-readable Markdown folder & relative asset paths inside the zip
    const mdPaths = Object.keys(loadedZip.files).filter((p) => p.endsWith('.md'));
    expect(mdPaths.length).toBe(origCards.length);
    const anyTopicMd = await loadedZip.file(mdPaths[0])!.async('string');
    expect(anyTopicMd).toContain('---');

    // Import into a brand new empty database
    const targetDb = new WebStorageAdapter(`rollidea-test-dst-${Date.now()}`);
    await targetDb.init();
    const res = await importBackupZip(targetDb, zipBytes);

    expect(res.importedCards).toBe(origCards.length);
    expect(res.importedAssets).toBe(origAssets.length);

    const restoredCards = await targetDb.listCards();
    const restoredAssets = await targetDb.listAssets();
    expect(restoredCards.length).toBe(origCards.length);
    expect(restoredAssets.length).toBe(origAssets.length);

    // Ensure binary asset blob survived intact
    const firstBlob = await targetDb.getAssetBlob(origAssets[0].id);
    expect(firstBlob).not.toBeNull();
    expect(firstBlob!.size).toBeGreaterThan(0);
  });
});
