import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_TYPES, documentExtension, type DocumentExtension } from '@school/shared';
import { ENV, type Env } from '../../config/env.js';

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

/** Keeps files in a private folder (`DOCUMENTS_DIR`), outside anything the web server serves. */
@Injectable()
export class DocumentStorage {
  private readonly root: string;
  constructor(@Inject(ENV) env: Env) {
    this.root = resolve(env.DOCUMENTS_DIR);
  }

  /** Writes under a random name, so nothing from the user reaches the file system. */
  async save(organizationId: string, data: Buffer): Promise<string> {
    const key = `${organizationId}/${randomUUID()}`;
    const path = join(this.root, key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(`${path}.part`, data, { mode: 0o600 });
    await rename(`${path}.part`, path);
    return key;
  }

  /** The file, or null when it is missing or no longer matches its checksum. */
  async read(key: string, checksum: string): Promise<Buffer | null> {
    const data = await readFile(join(this.root, key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    return data && sha256(data) === checksum ? data : null;
  }

  async remove(key: string): Promise<void> {
    await rm(join(this.root, key), { force: true });
  }
}
