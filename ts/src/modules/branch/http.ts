import { BranchModuleError } from './errors/BranchErrors.js';

/** Minimal Vercel-compatible request/response shapes (no extra dependency). */
export interface HttpRequest {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}
export interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
}

export type Handler = (req: HttpRequest, res: HttpResponse) => Promise<void>;

function createHandler(method: 'GET' | 'POST', pick: (req: HttpRequest) => unknown, fn: (input: unknown) => Promise<unknown>): Handler {
  return async (req, res) => {
    if (req.method !== method) {
      res.setHeader('Allow', method);
      res.status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: `Use ${method}` } });
      return;
    }
    try {
      res.status(200).json(await fn(pick(req)));
    } catch (err) {
      if (err instanceof BranchModuleError) {
        res.status(err.statusCode).json(err.toJSON());
      } else if (err instanceof SyntaxError) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Body is not valid JSON' } });
      } else {
        // Log only the error class: messages may contain paths or secrets.
        console.error('[branch] unexpected error:', err instanceof Error ? err.name : 'unknown');
        res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' } });
      }
    }
  };
}

/** POST-only handler with uniform error mapping. */
export function postHandler(fn: (body: unknown) => Promise<unknown>): Handler {
  return createHandler(
    'POST',
    (req) => (typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {})),
    fn,
  );
}

/** GET-only handler; input is the query object. */
export function getHandler(fn: (query: unknown) => Promise<unknown>): Handler {
  return createHandler('GET', (req) => req.query ?? {}, fn);
}
