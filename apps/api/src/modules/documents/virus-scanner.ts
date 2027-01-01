import { connect } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';

export type ScanResult = { clean: true } | { clean: false; signature: string };

/** The scanner could not give an answer (unreachable, timed out or reported an error). Uploads are refused then. */
export class ScannerUnavailableError extends Error {}

const CHUNK = 64 * 1024;

/**
 * Scans bytes with clamd's INSTREAM command over TCP: `zINSTREAM\0`, then chunks each prefixed with their length
 * (4 bytes, big-endian), then a zero length. clamd answers `stream: OK`, `stream: <name> FOUND` or `... ERROR`.
 */
export function clamdScan(host: string, port: number, data: Buffer, timeoutMs: number): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let settled = false;
    let failure: Error | undefined;
    const socket = connect({ host, port });
    const finish = () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      const reply = Buffer.concat(parts).toString('utf8').replace(/\0/g, '').trim();
      if (!reply) return reject(new ScannerUnavailableError(`The virus scanner did not answer${failure ? ` (${(failure as NodeJS.ErrnoException).code ?? failure.message})` : ''}.`));
      const found = /^stream: (.+) FOUND$/.exec(reply);
      if (found) return resolve({ clean: false, signature: found[1]!.slice(0, 120) });
      if (/^stream: OK$/.test(reply)) return resolve({ clean: true });
      reject(new ScannerUnavailableError(`The virus scanner reported an error: ${reply.slice(0, 120)}`));
    };
    socket.setTimeout(timeoutMs, () => {
      failure = new Error('timed out');
      parts.length = 0;
      finish();
    });
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += CHUNK) {
        const chunk = data.subarray(i, i + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (d: Buffer) => {
      parts.push(d);
      if (d.includes(0)) finish();
    });
    socket.on('error', (e) => {
      failure = e;
    });
    socket.on('close', finish);
  });
}

/** Optional ClamAV scanning of uploads (CLAMAV_HOST). Off when no host is set. */
@Injectable()
export class VirusScanner {
  readonly enabled: boolean;
  constructor(@Inject(ENV) private readonly env: Env) {
    this.enabled = Boolean(env.CLAMAV_HOST);
  }

  /** null when scanning is off. Throws ScannerUnavailableError when it is on but gives no answer. */
  scan(data: Buffer): Promise<ScanResult | null> {
    if (!this.env.CLAMAV_HOST) return Promise.resolve(null);
    return clamdScan(this.env.CLAMAV_HOST, this.env.CLAMAV_PORT, data, this.env.CLAMAV_TIMEOUT_MS);
  }
}
