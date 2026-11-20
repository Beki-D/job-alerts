/** Typed calls to the local API (proxied at /api by Vite). */
export interface Reasons {
  fits: string[];
  concerns: string[];
  unknown: string[];
}

export interface MatchItem {
  id: string;
  score: number;
  status: 'NEW' | 'SAVED' | 'HIDDEN' | 'APPLIED';
  reasons: Reasons;
  rejectedBy: string | null;
  job: {
    id: string;
    title: string;
    company: string | null;
    location: string | null;
    employmentType: string | null;
    workArrangement: string | null;
    salaryText: string | null;
    deadline: string | null;
    deadlineText: string | null;
    applyUrl: string | null;
    description: string;
    status: string;
  };
  sightings: { channel: string; label: string; postUrl: string; postedAt: string }[];
}

export interface Rules {
  salaryFloor?: { amount: number; currency: string; period: 'month' | 'year' | 'hour' | 'day' };
  employmentTypes?: string[];
  workArrangements?: string[];
  locations?: string[];
  excludeWords?: string[];
  salaryNotStated: 'keep' | 'hide';
}

export interface Criteria {
  version: number;
  description: string;
  rules: Rules;
}

export interface PreviewItem {
  jobId: string;
  title: string;
  company: string | null;
  score: number;
  rejectedBy: string | null;
  reasons: Reasons | null;
}

export interface Source {
  id: string;
  handle: string;
  label: string;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
  posts: number;
}

export interface RunsInfo {
  running: boolean;
  nextCollectAt: string | null;
  aiCallsToday: Record<string, number>;
  items: { id: string; kind: string; trigger: string; startedAt: string; finishedAt: string | null; counts: unknown; errors: string[] }[];
}

export interface UnparsedPost {
  id: string;
  state: string;
  note: string | null;
  channel: string;
  postedAt: string;
  text: string;
  postUrl: string;
}

export interface TelegramLink {
  linkCode: string | null;
  linked: boolean;
  botUsername: string | null;
}

export class ApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data as { message?: string } | null)?.message ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  matches: (params: Record<string, string>) => call<{ total: number; items: MatchItem[] }>('GET', `/matches?${new URLSearchParams(params)}`),
  setStatus: (id: string, status: MatchItem['status']) => call('PATCH', `/matches/${id}`, { status }),
  criteria: () => call<Criteria>('GET', '/criteria'),
  saveCriteria: (c: Omit<Criteria, 'version'>) => call<Criteria>('PUT', '/criteria', c),
  preview: (c: Omit<Criteria, 'version'>) => call<{ items: PreviewItem[] }>('POST', '/criteria/preview', c),
  sources: () => call<{ items: Source[] }>('GET', '/sources'),
  addSource: (handle: string, label?: string) => call<Source>('POST', '/sources', { handle, label }),
  updateSource: (id: string, data: { enabled?: boolean; label?: string }) => call<Source>('PATCH', `/sources/${id}`, data),
  runs: () => call<RunsInfo>('GET', '/runs?limit=15'),
  refresh: () => call('POST', '/refresh'),
  unparsed: () => call<{ items: UnparsedPost[] }>('GET', '/posts/unparsed'),
  telegram: () => call<TelegramLink>('GET', '/telegram/link'),
};
