import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EICAR, fakeClamd } from '../../../test/fakes.js';
import { ScannerUnavailableError, clamdScan } from './virus-scanner.js';

let clamd: Awaited<ReturnType<typeof fakeClamd>>;
beforeAll(async () => {
  clamd = await fakeClamd();
});
afterAll(() => new Promise<void>((r) => clamd.server.close(() => r())));

describe('ClamAV INSTREAM client', () => {
  it('sends the whole file in chunks and reads a clean answer', async () => {
    const big = Buffer.alloc(200_000, 7);
    expect(await clamdScan('127.0.0.1', clamd.port, big, 5000)).toEqual({ clean: true });
    expect(clamd.received.at(-1)!.equals(big)).toBe(true);
  });

  it('reports the virus name', async () => {
    expect(await clamdScan('127.0.0.1', clamd.port, Buffer.from(EICAR), 5000)).toEqual({ clean: false, signature: 'Eicar-Test-Signature' });
  });

  it('fails closed when the scanner errors, hangs or is unreachable', async () => {
    await expect(clamdScan('127.0.0.1', clamd.port, Buffer.from('BIG'), 5000)).rejects.toThrow(/size limit exceeded/);
    await expect(clamdScan('127.0.0.1', clamd.port, Buffer.from('HANG'), 300)).rejects.toBeInstanceOf(ScannerUnavailableError);
    await expect(clamdScan('127.0.0.1', 1, Buffer.from('x'), 2000)).rejects.toBeInstanceOf(ScannerUnavailableError);
  });
});
