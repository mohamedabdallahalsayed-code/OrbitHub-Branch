// Local API server for trying the handlers by hand: npm run api
// It listens on 127.0.0.1 only. The handlers have no authentication, so it must never be exposed further.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import execute from '../api/branch/execute.js';
import logs from '../api/branch/logs.js';
import preview from '../api/branch/preview.js';
import rollback from '../api/branch/rollback.js';
import type { Handler, HttpResponse } from './modules/branch/http.js';

const ROUTES: Record<string, Handler> = {
  '/api/branch/preview': preview,
  '/api/branch/execute': execute,
  '/api/branch/rollback': rollback,
  '/api/branch/logs': logs,
};
const MAX_BODY_BYTES = 64 * 1024;

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? undefined : Buffer.concat(chunks).toString('utf8');
}

export function createLocalServer(routes: Record<string, Handler> = ROUTES): Server {
  return createServer((req, res) => {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const refuse = (status: number, code: string, message: string): void => send(status, { error: { code, message } });

    void (async () => {
      // A web page open in the browser can also reach 127.0.0.1. The Host check stops DNS rebinding, and requiring
      // JSON forces a CORS preflight that is never granted.
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (host !== '127.0.0.1' && host !== 'localhost') return refuse(403, 'FORBIDDEN_HOST', 'Use 127.0.0.1 or localhost');

      const url = new URL(req.url ?? '/', 'http://localhost');
      const handler = routes[url.pathname];
      if (!handler) return refuse(404, 'NOT_FOUND', 'Unknown route');
      if (req.method === 'POST' && !(req.headers['content-type'] ?? '').startsWith('application/json')) {
        return refuse(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send Content-Type: application/json');
      }
      const body = await readBody(req);
      if (body === undefined) return refuse(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');

      let status = 200;
      const response: HttpResponse = {
        status(code) {
          status = code;
          return response;
        },
        json: (value) => send(status, value),
        setHeader: (name, value) => void res.setHeader(name, value),
      };
      await handler({ method: req.method ?? 'GET', body: body || undefined, query: Object.fromEntries(url.searchParams) }, response);
    })().catch(() => refuse(500, 'INTERNAL_ERROR', 'Unexpected server error'));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  createLocalServer().listen(port, '127.0.0.1', () => console.log(`OrbitHub Branch API on http://127.0.0.1:${port} (local use only)`));
}
