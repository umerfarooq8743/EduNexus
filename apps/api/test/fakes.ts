import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

export const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/**
 * A fake clamd speaking INSTREAM: reads the command and length-prefixed chunks, then answers like ClamAV. Content with
 * the EICAR test string is "infected"; "HANG" never gets an answer; "BIG" gets the size-limit error.
 */
export function fakeClamd(): Promise<{ server: Server; port: number; received: Buffer[] }> {
  const received: Buffer[] = [];
  const server = createServer((socket: Socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      if (buf.subarray(0, cmd.length).toString() !== cmd) return void socket.end('UNKNOWN COMMAND\0');
      let off = cmd.length;
      const chunks: Buffer[] = [];
      while (off + 4 <= buf.length) {
        const len = buf.readUInt32BE(off);
        if (len === 0) {
          const data = Buffer.concat(chunks);
          received.push(data);
          const text = data.toString('latin1');
          if (text.includes('HANG')) return;
          if (text.includes('BIG')) return void socket.end('INSTREAM size limit exceeded. ERROR\0');
          return void socket.end(text.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
        }
        if (off + 4 + len > buf.length) return;
        chunks.push(buf.subarray(off + 4, off + 4 + len));
        off += 4 + len;
      }
    });
    socket.on('error', () => undefined);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, received })));
}


/** A minimal in-memory S3 (PUT/GET/DELETE by path) that records each request's headers. */
export async function fakeS3() {
  const { createServer: createHttp } = await import('node:http');
  const objects = new Map<string, Buffer>();
  const requests: { method: string; url: string; headers: Record<string, string | string[] | undefined> }[] = [];
  const server = createHttp((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      requests.push({ method: req.method!, url: req.url!, headers: req.headers });
      if (!String(req.headers['authorization'] ?? '').startsWith('AWS4-HMAC-SHA256 ')) return void res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
      if (req.method === 'PUT') objects.set(req.url!, Buffer.concat(parts));
      if (req.method === 'DELETE') objects.delete(req.url!);
      if (req.method === 'GET') {
        const o = objects.get(req.url!);
        return void (o ? res.writeHead(200).end(o) : res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>'));
      }
      res.writeHead(req.method === 'DELETE' ? 204 : 200).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, objects, requests, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
