/** Typed calls to the local API (proxied at /api by Vite). */
export interface Reasons {
  fits: string[];
  concerns: string[];
  unknown: string[];
  /** Set when the job's rules about who may apply (for example, country) rule the person out. */
  eligibility?: 'eligible' | 'ineligible' | 'unknown';
}

export type MatchStatus = 'NEW' | 'SAVED' | 'HIDDEN' | 'APPLIED';

export interface SetRef {
  id: string;
  name: string;
  archived: boolean;
}

export interface MatchItem {
  id: string;
  score: number;
  status: MatchStatus;
  /** The criteria set that owns the job now. */
  set: SetRef;
  /** The score came from other criteria (an older version, or another set) and is being redone. */
  stale: boolean;
  scoredBy: SetRef & { version: number };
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
  /** E-mail addresses and Telegram usernames the posts name, for applying without a link. */
  contacts?: { emails: string[]; telegram: string[] };
  /** The drafted application for this job, if there is one. */
  applicationId?: string | null;
}

export type StatusCounts = Record<MatchStatus, number>;
/** Open new jobs by score band (Best 70+, Possible 50–69, below 50), and how many are being re-scored. */
export interface NewBands { best: number; possible: number; low: number; rescoring: number }
export type MatchCounts = StatusCounts & { newBands?: NewBands; sets: (SetRef & StatusCounts & { newBands?: NewBands })[] };

export interface Rules {
  salaryFloor?: { amount: number; currency: string; period: 'month' | 'year' | 'hour' | 'day' };
  employmentTypes?: string[];
  workArrangements?: string[];
  locations?: string[];
  excludeWords?: string[];
  salaryNotStated: 'keep' | 'hide';
  /** Job titles must contain one of these words or phrases (whole word, any case). */
  titleKeywords?: string[];
  /** On-site and hybrid jobs are fine inside this country; jobs elsewhere must be remote. */
  remoteOutsideCountry?: { countryCode: string; localLocations?: string[] };
  /** Salary never hides or lowers a job. */
  ignoreSalary?: boolean;
  /** Not edited in the app; kept as loaded. */
  filterBeforeSave?: boolean;
}

export interface CriteriaInput {
  description: string;
  rules: Rules;
}

export interface CriteriaSet extends CriteriaInput {
  id: string;
  name: string;
  position: number;
  archived: boolean;
  criteriaId: string;
  version: number;
  /** How many sources use this set. */
  sources: number;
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
  type: 'telegram_channel' | 'website';
  /** Channel username, or the website's listing page address. */
  handle: string;
  label: string;
  enabled: boolean;
  jobHost: string | null;
  titleFirstLine: boolean;
  companyAfterDivider: boolean;
  linkPattern: string | null;
  /** The criteria set this source's jobs are scored by. */
  criteriaSetId: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  coveredSince?: string | null;
  coverageGapAfterId?: number | null;
  posts: number;
}

export type SourcePatch = Partial<Pick<Source, 'enabled' | 'label' | 'jobHost' | 'titleFirstLine' | 'companyAfterDivider' | 'linkPattern' | 'criteriaSetId'>>;
export interface SourceJob {
  id: string; title: string; company: string | null; location: string | null;
  score: number | null; status: MatchStatus | null; rejectedBy: string | null; availability: string; link: string | null;
}

export type NewSource =
  | { type: 'telegram_channel'; handle: string; jobHost?: string | null; criteriaSetId?: string | null }
  | { type: 'website'; url: string; linkPattern?: string | null; criteriaSetId?: string | null };

export interface SiteCheck {
  ok: boolean;
  title: string;
  links: string[];
  total: number;
  how: string;
  sample: { url: string; title: string | null; company: string | null; readBy: string | null } | null;
  message: string | null;
}

export interface ChannelCheck {
  ok: boolean;
  title: string | null;
  posts: number;
  jobHost: string | null;
  message: string | null;
}

export interface DiscoveryRun {
  id: string;
  stage: 'COLLECT' | 'EXTRACT' | 'MATCH';
  status: 'running' | 'stopping' | 'interrupted' | 'cancelled' | 'failed' | 'completed';
  sources: { id: string; label: string; newPosts: number; gap: boolean; error?: string }[];
  progress: { source?: { label: string }; totalSources?: number; batches?: number; posts?: number; scoredUsers?: number; totalUsers?: number };
}

export interface RunsInfo {
  running: boolean;
  discovery?: DiscoveryRun | null;
  nextCollectAt: string | null;
  aiCallsToday: Record<string, number>;
  items: { id: string; kind: string; trigger: string; startedAt: string; finishedAt: string | null; counts: unknown; errors: string[]; note?: string | null }[];
}

export interface UnparsedPost {
  id: string;
  state: string;
  note: string | null;
  channel: string;
  label?: string;
  postedAt: string;
  text: string;
  postUrl: string;
}

export interface TelegramLink {
  linkCode: string | null;
  linked: boolean;
  botUsername: string | null;
  tokenSource?: 'app' | 'env' | null;
  botError?: string | null;
  includeDue?: boolean;
}

export class ApiError extends Error {}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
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
  matchCounts: () => call<MatchCounts>('GET', '/matches/counts'),
  setStatus: (id: string, status: MatchStatus) => call('PATCH', `/matches/${id}`, { status }),
  criteriaSets: (archived = false) => call<{ items: CriteriaSet[] }>('GET', `/criteria-sets${archived ? '?archived=1' : ''}`),
  createSet: (s: { name: string } & Partial<CriteriaInput>) => call<CriteriaSet>('POST', '/criteria-sets', s),
  updateSet: (id: string, s: { name?: string; expectedVersion?: number } & Partial<CriteriaInput>) => call<CriteriaSet>('PUT', `/criteria-sets/${id}`, s),
  reorderSets: (ids: string[]) => call<{ items: CriteriaSet[] }>('PUT', '/criteria-sets/order', { ids }),
  archiveSet: (id: string, moveSourcesTo: string) => call<{ items: CriteriaSet[] }>('POST', `/criteria-sets/${id}/archive`, { moveSourcesTo }),
  previewSet: (id: string, c: CriteriaInput) => call<{ items: PreviewItem[]; reason: string | null }>('POST', `/criteria-sets/${id}/preview`, c),
  sources: () => call<{ items: Source[] }>('GET', '/sources'),
  addSource: (s: NewSource) => call<Source>('POST', '/sources', s),
  testSource: <T extends SiteCheck | ChannelCheck>(s: NewSource) => call<T>('POST', '/sources/test', s),
  updateSource: (id: string, data: SourcePatch) => call<Source>('PATCH', `/sources/${id}`, data),
  removeSource: (id: string) => call<null>('DELETE', `/sources/${id}`),
  refreshSource: (id: string) => call<{ started: boolean }>('POST', `/sources/${id}/refresh`),
  sourceJobs: (id: string, offset: number) => call<{ total: number; items: SourceJob[] }>('GET', `/sources/${id}/jobs?offset=${offset}`),
  runs: () => call<RunsInfo>('GET', '/runs?limit=15'),
  refresh: () => call('POST', '/refresh'),
  cancelRun: (id: string) => call('POST', `/runs/${id}/cancel`),
  resumeRun: (id: string) => call('POST', `/runs/${id}/resume`),
  unparsed: () => call<{ items: UnparsedPost[] }>('GET', '/posts/unparsed'),
  telegram: () => call<TelegramLink>('GET', '/telegram/link'),
  setDigestDue: (includeDue: boolean) => call<TelegramLink>('PUT', '/telegram/due', { includeDue }),
  setBot: (token: string) => call<TelegramLink>('PUT', '/telegram/bot', { token }),
  removeBot: () => call<null>('DELETE', '/telegram/bot'),
};
