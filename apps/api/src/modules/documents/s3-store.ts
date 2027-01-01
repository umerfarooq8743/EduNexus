import { sha256Hex, signRequest, uriEncode } from './sigv4.js';

/** Where a document's bytes live. */
export interface BlobStore {
  put(key: string, data: Buffer): Promise<void>;
  /** The bytes, or null when the object does not exist. */
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

/** Storage could not be reached or refused the request. The message never contains credentials. */
export class StorageUnavailableError extends Error {}

export interface S3Config {
  /** e.g. http://localhost:9000; default https://s3.<region>.amazonaws.com */
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  timeoutMs?: number;
}

/**
 * Private objects in an S3-compatible bucket (AWS S3, MinIO, Cloudflare R2), signed with SigV4. No ACL header is sent,
 * so objects stay private (the bucket must not be public); files are only ever served through the API.
 */
export class S3BlobStore implements BlobStore {
  constructor(
    private readonly cfg: S3Config,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  objectUrl(key: string): { url: string; host: string; path: string } {
    const base = new URL(this.cfg.endpoint ?? `https://s3.${this.cfg.region}.amazonaws.com`);
    const prefix = base.pathname.replace(/\/+$/, '');
    const host = this.cfg.forcePathStyle ? base.host : `${this.cfg.bucket}.${base.host}`;
    const path = this.cfg.forcePathStyle ? `${prefix}/${uriEncode(this.cfg.bucket)}/${uriEncode(key, true)}` : `${prefix}/${uriEncode(key, true)}`;
    return { url: `${base.protocol}//${host}${path}`, host, path };
  }

  private async send(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Buffer): Promise<Response> {
    const { url, host, path } = this.objectUrl(key);
    const payloadHash = sha256Hex(body ?? '');
    const headers: Record<string, string> = { host, 'x-amz-content-sha256': payloadHash, ...(body ? { 'content-type': 'application/octet-stream' } : {}) };
    const signed = signRequest({ method, path, headers, payloadHash }, { region: this.cfg.region, service: 's3', date: this.now() }, this.cfg);
    const { host: _host, ...sent } = signed.headers; // fetch sets Host from the URL (same value)
    try {
      return await this.fetchFn(url, { method, headers: sent, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000) });
    } catch (e) {
      throw new StorageUnavailableError(`Cloud storage could not be reached (${e instanceof Error ? e.name : 'error'}).`);
    }
  }

  private async fail(res: Response, what: string): Promise<never> {
    const text = (await res.text().catch(() => '')).slice(0, 2000);
    const code = /<Code>([^<]{1,60})<\/Code>/.exec(text)?.[1];
    throw new StorageUnavailableError(`Cloud storage refused to ${what} (HTTP ${res.status}${code ? ` ${code}` : ''}).`);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const res = await this.send('PUT', key, data);
    if (!res.ok) await this.fail(res, 'store the file');
    await res.arrayBuffer().catch(() => undefined);
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await this.send('GET', key);
    if (res.status === 404) {
      await res.arrayBuffer().catch(() => undefined);
      return null;
    }
    if (!res.ok) return this.fail(res, 'read the file');
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const res = await this.send('DELETE', key);
    if (!res.ok && res.status !== 404) await this.fail(res, 'delete the file');
    await res.arrayBuffer().catch(() => undefined);
  }
}
