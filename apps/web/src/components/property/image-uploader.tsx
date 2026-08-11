'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, cn } from '@/components/ui';
import { api } from '@/lib/api-client';
import { toUserMessage } from '@/lib/api-error';
import type { PropertyImage } from '@/lib/types';

const MAX_FILE_SIZE_MB = 8;
const MAX_IMAGES = 15;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Photo picker with drag-and-drop and local previews.
 *
 * Two modes, because a listing that does not exist yet has no id to upload
 * against:
 *   - create: files are held locally and uploaded by the parent form after the
 *     listing is saved,
 *   - edit: uploads and deletes go straight through, since the id is known.
 *
 * Client-side size and type checks are a courtesy — they save a user a slow
 * failed upload — but the server re-validates and, more importantly, re-encodes
 * every file, so nothing here is a trust boundary.
 */
export function ImageUploader({
  propertyId,
  existingImages,
  onPendingFilesChange,
}: {
  propertyId?: string | undefined;
  existingImages: PropertyImage[];
  onPendingFilesChange: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState(existingImages);
  const [pending, setPending] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Object URLs are a memory leak if they are never revoked.
  useEffect(() => {
    return () => {
      for (const item of pending) URL.revokeObjectURL(item.previewUrl);
    };
  }, [pending]);

  function addFiles(fileList: FileList | null): void {
    if (!fileList) return;
    setError(null);

    const accepted: Array<{ file: File; previewUrl: string }> = [];
    const rejected: string[] = [];

    for (const file of Array.from(fileList)) {
      if (!ACCEPTED.includes(file.type)) {
        rejected.push(`${file.name} is not a JPEG, PNG or WebP image`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
        rejected.push(`${file.name} is larger than ${MAX_FILE_SIZE_MB} MB`);
        continue;
      }
      accepted.push({ file, previewUrl: URL.createObjectURL(file) });
    }

    const room = MAX_IMAGES - images.length - pending.length;
    if (accepted.length > room) {
      rejected.push(`Only ${MAX_IMAGES} photos are allowed per listing`);
      accepted.splice(room);
    }

    if (rejected.length > 0) setError(rejected.join('. '));

    const next = [...pending, ...accepted];
    setPending(next);
    onPendingFilesChange(next.map((item) => item.file));
  }

  async function uploadNow(): Promise<void> {
    if (!propertyId || pending.length === 0) return;

    setUploading(true);
    setError(null);
    try {
      const uploaded = await api.uploadImages(
        propertyId,
        pending.map((item) => item.file),
      );
      setImages((current) => [...current, ...uploaded]);
      for (const item of pending) URL.revokeObjectURL(item.previewUrl);
      setPending([]);
      onPendingFilesChange([]);
    } catch (uploadError) {
      setError(toUserMessage(uploadError));
    } finally {
      setUploading(false);
    }
  }

  async function removeExisting(imageId: string): Promise<void> {
    if (!propertyId) return;
    // Optimistic: the grid updates immediately and rolls back if the call fails.
    const snapshot = images;
    setImages((current) => current.filter((image) => image.id !== imageId));
    try {
      await api.deleteImage(propertyId, imageId);
    } catch (deleteError) {
      setImages(snapshot);
      setError(toUserMessage(deleteError));
    }
  }

  function removePending(index: number): void {
    const item = pending[index];
    if (item) URL.revokeObjectURL(item.previewUrl);
    const next = pending.filter((_, position) => position !== index);
    setPending(next);
    onPendingFilesChange(next.map((entry) => entry.file));
  }

  const total = images.length + pending.length;

  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
        className={cn(
          'rounded-card border-2 border-dashed p-8 text-center transition-colors',
          dragging ? 'border-brand-500 bg-brand-50' : 'border-ink-200 bg-ink-50',
        )}
      >
        <p className="text-sm font-medium text-ink-700">Drag photos here, or</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => inputRef.current?.click()}
          disabled={total >= MAX_IMAGES}
        >
          Choose files
        </Button>
        <p className="mt-3 text-xs text-ink-400">
          JPEG, PNG or WebP · up to {MAX_FILE_SIZE_MB} MB each · {total}/{MAX_IMAGES} used
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(',')}
          multiple
          className="hidden"
          onChange={(event) => {
            addFiles(event.target.files);
            // Reset so re-selecting the same file fires `change` again.
            event.target.value = '';
          }}
        />
      </div>

      {total > 0 && (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5">
          {images.map((image, index) => (
            <li key={image.id} className="group relative aspect-square overflow-hidden rounded-lg">
              <Image
                src={image.thumbnailUrl}
                alt={image.altText ?? `Listing photo ${index + 1}`}
                fill
                sizes="150px"
                className="object-cover"
              />
              {index === 0 && (
                <span className="absolute left-1 top-1 rounded bg-ink-900/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  Cover
                </span>
              )}
              <button
                type="button"
                onClick={() => void removeExisting(image.id)}
                aria-label={`Remove photo ${index + 1}`}
                className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-ink-900/70 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
              >
                ✕
              </button>
            </li>
          ))}

          {pending.map((item, index) => (
            <li
              key={`${item.file.name}-${index}`}
              className="group relative aspect-square overflow-hidden rounded-lg ring-2 ring-brand-300"
            >
              {/* A blob: URL cannot go through next/image's optimiser. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.previewUrl} alt="" className="size-full object-cover" />
              <span className="absolute bottom-1 left-1 rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                Pending
              </span>
              <button
                type="button"
                onClick={() => removePending(index)}
                aria-label={`Remove pending photo ${index + 1}`}
                className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-ink-900/70 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      {propertyId && pending.length > 0 && (
        <Button
          type="button"
          variant="secondary"
          loading={uploading}
          onClick={() => void uploadNow()}
        >
          Upload {pending.length} photo{pending.length > 1 ? 's' : ''} now
        </Button>
      )}

      {!propertyId && pending.length > 0 && (
        <p className="text-xs text-ink-500">
          These photos will be uploaded once the listing is saved.
        </p>
      )}
    </div>
  );
}
