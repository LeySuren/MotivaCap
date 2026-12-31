import React from 'react';
import { X } from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';

export const ImageLightbox: React.FC = () => {
  const lightboxUrl = useRollStore((s) => s.lightboxUrl);
  const closeLightbox = useRollStore((s) => s.closeLightbox);

  if (!lightboxUrl) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4 sm:backdrop-blur-md"
      onClick={closeLightbox}
    >
      <button
        type="button"
        onClick={closeLightbox}
        className="fixed top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition hover:bg-white/20"
        aria-label="关闭大图预览"
      >
        <X className="h-5 w-5" />
      </button>
      <img
        src={lightboxUrl}
        alt="大图预览"
        onClick={(e) => e.stopPropagation()}
        className="mc-zoom-in max-h-[90vh] max-w-[94vw] rounded-2xl border border-white/10 object-contain shadow-2xl"
      />
    </div>
  );
};
