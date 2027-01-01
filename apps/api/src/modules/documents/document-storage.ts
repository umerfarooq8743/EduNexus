import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_TYPES, documentExtension, type DocumentExtension } from '@school/shared';
import { ENV, type Env } from '../../config/env.js';
import { S3BlobStore, StorageUnavailableError, type BlobStore } from './s3-store.js';

export const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

const startsWith = (data: Buffer, bytes: readonly number[]) => bytes.every((b, i) => data[i] === b);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const LOOKS_LIKE: Record<DocumentExtension, (d: Buffer) => boolean> = {
  pdf: (d) => d.subarray(0, 1024).includes('%PDF-'),
  jpg: (d) => startsWith(d, [0xff, 0xd8, 0xff]),
  jpeg: (d) => startsWith(d, [0xff, 0xd8, 0xff]),
  png: (d) => startsWith(d, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  webp: (d) => d.subarray(0, 4).toString('latin1') === 'RIFF' && d.subarray(8, 12).toString('latin1') === 'WEBP',
  docx: (d) => startsWith(d, ZIP) && d.includes('word/document.xml'),
  xlsx: (d) => startsWith(d, ZIP) && d.includes('xl/workbook.xml'),
};

/** The stored type of a file, or null when its extension isn't allowed or its content doesn't match it. */
export function detectType(fileName: string, data: Buffer): string | null {
  const ext = documentExtension(fileName);
  return ext && LOOKS_LIKE[ext](data) ? DOCUMENT_TYPES[ext] : null;
}

/** Files in a private folder (`DOCUMENTS_DIR`), outside anything the web server serves. */
export class LocalBlobStore implements BlobStore {
  private readonly root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  async put(key: string, data: Buffer): Promise<void> {
    const path = join(this.root, key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(`${path}.part`, data, { mode: 0o600 });
    await rename(`${path}.part`, path);
  }
  get(key: string): Promise<Buffer | null> {
    return readFile(join(this.root, key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
  }
  async delete(key: string): Promise<void> {
    await rm(join(this.root, key), { force: true });
  }
}

export type StorageBackend = 'LOCAL' | 'S3';

/**
 * Document bytes, in the local private folder or an S3-compatible bucket (`DOCUMENTS_STORAGE`). Each document records
 * its backend, so switching keeps older files readable as long as both are configured. Reads are checked against the
 * stored SHA-256.
 */
@Injectable()
export class DocumentStorage {
  readonly backend: StorageBackend;
  private readonly local: LocalBlobStore;
  private readonly s3: S3BlobStore | null;

  constructor(@Inject(ENV) env: Env) {
    this.local = new LocalBlobStore(env.DOCUMENTS_DIR);
    this.s3 =
      env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? new S3BlobStore({ endpoint: env.S3_ENDPOINT, region: env.S3_REGION, bucket: env.S3_BUCKET, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY, forcePathStyle: env.S3_FORCE_PATH_STYLE })
        : null;
    this.backend = env.DOCUMENTS_STORAGE === 's3' ? 'S3' : 'LOCAL';
  }

  private store(backend: StorageBackend): BlobStore {
    if (backend === 'LOCAL') return this.local;
    if (!this.s3) throw new StorageUnavailableError('This file is kept in cloud storage, which is not set up on this server.');
    return this.s3;
  }

  /** Writes under a random name, so nothing from the user reaches the storage key. */
  async save(organizationId: string, data: Buffer): Promise<{ key: string; backend: StorageBackend }> {
    const key = `${organizationId}/${randomUUID()}`;
    await this.store(this.backend).put(key, data);
    return { key, backend: this.backend };
  }

  /** The file, or null when it is missing or no longer matches its checksum. */
  async read(backend: StorageBackend, key: string, checksum: string): Promise<Buffer | null> {
    const data = await this.store(backend).get(key);
    return data && sha256(data) === checksum ? data : null;
  }

  async remove(backend: StorageBackend, key: string): Promise<void> {
    await this.store(backend).delete(key);
  }
}
