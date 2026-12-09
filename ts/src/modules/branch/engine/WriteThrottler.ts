export interface WriteThrottlerOptions {
  /** Minimum pause between two GitHub write calls (GitHub asks for >= 1 s between content-creating requests). */
  minIntervalMs?: number;
  /** Retries after a rate-limit response (403/429 with Retry-After or "rate limit"). */
  maxRetries?: number;
  /** Upper bound for a single Retry-After wait. */
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Serializes write calls, spaces them out, and honors Retry-After so a big cleanup does not trip
 * GitHub's primary / secondary rate limits. Used for every write in GitDataBranchService.
 */
export class WriteThrottler {
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly maxWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private lastCallAt = Number.NEGATIVE_INFINITY;

  constructor(options: WriteThrottlerOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 250;
    this.maxRetries = options.maxRetries ?? 3;
    this.maxWaitMs = options.maxWaitMs ?? 60_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  public async run<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const wait = this.lastCallAt + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastCallAt = this.now();
      try {
        return await fn();
      } catch (err) {
        const delay = this.rateLimitDelay(err);
        if (delay === null || attempt >= this.maxRetries) throw err;
        await this.sleep(Math.min(delay, this.maxWaitMs));
      }
    }
  }

  /** Milliseconds to wait if `err` is a rate-limit response, otherwise null. */
  private rateLimitDelay(err: unknown): number | null {
    const e = err as { status?: number; message?: string; response?: { headers?: Record<string, string | undefined> } };
    const status = e?.status;
    const limited = status === 429 || (status === 403 && /rate limit|abuse|secondary/i.test(e.message ?? ''));
    if (!limited) return null;
    const retryAfter = Number(e.response?.headers?.['retry-after']);
    return Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5_000;
  }
}
