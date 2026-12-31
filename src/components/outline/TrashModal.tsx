import React, { useMemo } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';
import { getDeletedCards } from '@/core/treeRules';

export const TrashModal: React.FC = () => {
  const trashOpen = useRollStore((s) => s.trashOpen);
  const setTrashOpen = useRollStore((s) => s.setTrashOpen);
  const cards = useRollStore((s) => s.cards);
  const restoreCard = useRollStore((s) => s.restoreCard);
  const permanentlyDeleteCard = useRollStore((s) => s.permanentlyDeleteCard);

  const deletedCards = useMemo(() => getDeletedCards(cards), [cards]);

  if (!trashOpen) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-40 flex items-center justify-center p-4 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={() => setTrashOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[80dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl"
      >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Trash2 className="h-4 w-4" style={{ color: 'var(--danger-text)' }} />
                回收站（{deletedCards.length}）
              </div>
              <button
                type="button"
                onClick={() => setTrashOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="roll-scroll min-h-0 flex-1 overflow-y-auto p-4">
              {deletedCards.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">回收站空空如也</div>
              ) : (
                <div className="space-y-2">
                  {deletedCards.map((card) => (
                    <div
                      key={card.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {card.title}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void restoreCard(card.id)}
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition"
                          style={{
                            borderColor: 'var(--success-border)',
                            backgroundColor: 'var(--success-soft)',
                            color: 'var(--success-text)',
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          恢复
                        </button>
                        <button
                          type="button"
                          onClick={() => void permanentlyDeleteCard(card.id)}
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition"
                          style={{
                            borderColor: 'var(--danger-border)',
                            backgroundColor: 'var(--danger-soft)',
                            color: 'var(--danger-text)',
                          }}
                        >
                          彻底删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
      </div>
    </div>
  );
};
