import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

/**
 * ── Image handling approach ─────────────────────────────────────────────────
 *
 * Uploads go through a narrow `StorageProvider` port, and the local-disk
 * adapter below is the only implementation the assignment needs to run.
 * Everything above this file (controller, service, database) refers to a
 * `storageKey` and a public URL — never to a filesystem path — so moving to S3
 * or Cloudflare R2 is one new adapter and a factory line, with no schema change
 * and no call-site edits.
 *
 * Production posture, encoded here rather than described in a README:
 *   - files are re-encoded, never passed through (see image-processor.ts)
 *   - keys are server-generated; a client-supplied filename never reaches the
 *     filesystem, which is what makes path traversal structurally impossible
 *   - the resolved path is asserted to stay inside the storage root
 */
export interface StoredObject {
  storageKey: string;
  url: string;
}

export interface StorageProvider {
  save(key: string, body: Buffer, contentType: string): Promise<StoredObject>;
  delete(key: string): Promise<void>;
  publicUrl(key: string): string;
}

export class LocalStorageProvider implements StorageProvider {
  private readonly root: string;

  constructor(
    rootDir: string = env.STORAGE_LOCAL_DIR,
    private readonly baseUrl: string = env.STORAGE_PUBLIC_URL,
  ) {
    this.root = resolve(process.cwd(), rootDir);
  }

  get rootDir(): string {
    return this.root;
  }

  async save(key: string, body: Buffer, _contentType: string): Promise<StoredObject> {
    const target = this.resolveKey(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
    return { storageKey: key, url: this.publicUrl(key) };
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolveKey(key));
    } catch (error) {
      // Deleting an object that is already gone is the desired end state.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn({ err: error, key }, 'Failed to delete stored object');
      }
    }
  }

  publicUrl(key: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}/${key}`;
  }

  /** Defence in depth: keys are generated, but never trust that alone. */
  private resolveKey(key: string): string {
    const target = resolve(join(this.root, key));
    if (target !== this.root && !target.startsWith(this.root + '/')) {
      throw new Error(`Refusing to access a path outside the storage root: ${key}`);
    }
    return target;
  }
}

export const storage: StorageProvider = new LocalStorageProvider();
