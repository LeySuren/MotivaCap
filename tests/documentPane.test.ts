import { describe, expect, it } from 'vitest';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { useRollStore } from '@/store/useRollStore';

describe('unified right CardDocumentPane store workflow', () => {
  it('switches cleanly between read, edit, and create modes with silent auto-save and create-to-read transition', async () => {
    const adapter = new WebStorageAdapter(`rollidea-doc-pane-${Date.now()}`);
    await useRollStore.getState().init(adapter);

    const cards = useRollStore.getState().cards.filter((c) => c.deletedAt === null);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    const first = cards[0];
    const second = cards[1];

    // 1. Open in Reading mode -> switches to Edit mode mutually exclusively
    useRollStore.getState().openReader(first.id);
    expect(useRollStore.getState().readerCardId).toBe(first.id);
    expect(useRollStore.getState().editor.open).toBe(false);

    useRollStore.getState().openEditEditor(first.id);
    expect(useRollStore.getState().readerCardId).toBeNull();
    expect(useRollStore.getState().editor.open).toBe(true);
    expect(useRollStore.getState().editor.mode).toBe('edit');
    expect(useRollStore.getState().editor.editingCardId).toBe(first.id);

    // 2. Silent auto-save keeps editor open without firing toast
    useRollStore.getState().clearToast();
    const updated = await useRollStore.getState().saveCard(
      {
        id: first.id,
        parentId: null,
        title: `${first.title}（已自动保存）`,
        contentMd: '自动保存的新正文',
        tags: ['obsidian'],
      },
      { silent: true, stayInEditor: true }
    );
    expect(updated.title).toBe(`${first.title}（已自动保存）`);
    expect(useRollStore.getState().editor.open).toBe(true);
    expect(useRollStore.getState().editor.editingCardId).toBe(first.id);
    expect(useRollStore.getState().toast).toBeNull();

    // 3. Clicking another card in sidebar while pane is open switches pane in-place to Reading mode
    useRollStore.getState().openCardById(second.id);
    expect(useRollStore.getState().readerCardId).toBe(second.id);
    expect(useRollStore.getState().editor.open).toBe(false);

    // 4. Creating a brand-new card with openReaderAfterCreate transitions in-place to Reading mode
    useRollStore.getState().openCreateEditor();
    expect(useRollStore.getState().readerCardId).toBeNull();
    expect(useRollStore.getState().editor.open).toBe(true);
    expect(useRollStore.getState().editor.mode).toBe('create');

    const created = await useRollStore.getState().saveCard(
      {
        parentId: null,
        title: '右侧面板新建卡片',
        contentMd: '保存后留在右侧阅读模式',
        tags: [],
      },
      { openReaderAfterCreate: true }
    );
    expect(useRollStore.getState().editor.open).toBe(false);
    expect(useRollStore.getState().readerCardId).toBe(created.id);
  });
});
