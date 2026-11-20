/** Fetches a channel's public web preview page. Polite: one request per host every few seconds, honest User-Agent, retries on server errors. */
export interface PreviewFetcher {
  fetchPage(handle: string, before?: number): Promise<string>;
}

export const USER_AGENT = 'job-alerts/0.1 (personal job digest)';

/** Waits so that requests to one host are at least `spacingMs` apart. */
export class HostThrottle {
  private readonly next = new Map<string, number>();

  constructor(
    private readonly spacingMs = 3_000,
    private readonly sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    private readonly now = () => Date.now(),
  ) {}

  async wait(host: string): Promise<void> {
    const at = this.next.get(host) ?? 0;
    const wait = at - this.now();
    this.next.set(host, Math.max(at, this.now()) + this.spacingMs);
    if (wait > 0) await this.sleep(wait);
  }
}

export async function politeGet(url: string, throttle: HostThrottle, attempts = 3): Promise<string> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    await throttle.wait(new URL(url).host);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) return await res.text();
      lastError = new Error(`HTTP ${res.status} for ${url}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export class HttpPreviewFetcher implements PreviewFetcher {
  constructor(private readonly throttle = new HostThrottle()) {}

  fetchPage(handle: string, before?: number): Promise<string> {
    const url = `https://t.me/s/${encodeURIComponent(handle)}${before ? `?before=${before}` : ''}`;
    return politeGet(url, this.throttle);
  }
}
