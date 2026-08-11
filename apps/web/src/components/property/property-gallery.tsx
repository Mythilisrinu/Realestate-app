'use client';

import Image from 'next/image';
import { useState } from 'react';
import { cn } from '@/components/ui';
import type { PropertyImage } from '@/lib/types';

/**
 * Detail-page gallery.
 *
 * The hero image carries `priority` because it is the LCP element on the most
 * SEO-critical page in the app; thumbnails load lazily. Arrow-key navigation is
 * wired up so the gallery is usable without a pointer.
 */
export function PropertyGallery({ images, title }: { images: PropertyImage[]; title: string }) {
  const [activeIndex, setActiveIndex] = useState(0);

  if (images.length === 0) {
    return (
      <div className="grid aspect-[16/10] w-full place-items-center rounded-card bg-ink-100 text-sm text-ink-400">
        No photos have been uploaded for this listing
      </div>
    );
  }

  const active = images[activeIndex] ?? images[0]!;
  const step = (delta: number) =>
    setActiveIndex((index) => (index + delta + images.length) % images.length);

  return (
    <div className="space-y-3">
      <div
        className="relative aspect-[16/10] overflow-hidden rounded-card bg-ink-100"
        role="group"
        aria-roledescription="carousel"
        aria-label={`Photos of ${title}`}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') step(1);
          if (event.key === 'ArrowLeft') step(-1);
        }}
      >
        <Image
          src={active.url}
          alt={active.altText ?? `${title} — photo ${activeIndex + 1} of ${images.length}`}
          fill
          sizes="(min-width: 1024px) 60rem, 100vw"
          className="object-cover"
          priority
        />

        {images.length > 1 && (
          <>
            <GalleryButton side="left" onClick={() => step(-1)} />
            <GalleryButton side="right" onClick={() => step(1)} />
            <div className="absolute bottom-3 right-3 rounded-full bg-ink-900/70 px-2.5 py-1 text-xs font-medium text-white">
              {activeIndex + 1} / {images.length}
            </div>
          </>
        )}
      </div>

      {images.length > 1 && (
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {images.map((image, index) => (
            <li key={image.id}>
              <button
                type="button"
                onClick={() => setActiveIndex(index)}
                aria-label={`Show photo ${index + 1}`}
                aria-current={index === activeIndex}
                className={cn(
                  'relative size-20 shrink-0 overflow-hidden rounded-lg border-2 transition-colors',
                  index === activeIndex
                    ? 'border-brand-500'
                    : 'border-transparent hover:border-ink-300',
                )}
              >
                <Image src={image.thumbnailUrl} alt="" fill sizes="80px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GalleryButton({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={side === 'left' ? 'Previous photo' : 'Next photo'}
      className={cn(
        'absolute top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-ink-700 shadow-md transition hover:bg-white',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      {side === 'left' ? '‹' : '›'}
    </button>
  );
}
