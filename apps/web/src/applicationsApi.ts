import { call } from './api';

export type ApplicationStatus = 'SAVED' | 'DRAFT' | 'APPLIED';
export type ApplicationView = 'saved' | 'due' | 'needs-you';
export type ApplicationOutcome = 'AWAITING_REPLY' | 'INTERVIEW' | 'OFFER' | 'REJECTED' | 'WITHDRAWN';
export interface ApplicationAnswer { question: string; answer: string }
export interface SubmittedAnswer extends ApplicationAnswer {
  applicationId: string;
  appliedAt: string;
  job: { title: string; company: string | null };
}
export interface ApplicationReview {
  id: string;
  title: string;
  company: string | null;
  action: 'interrupted' | 'questions' | 'needs_you' | 'review' | 'follow_up' | 'paused' | 'ready' | 'working' | 'draft';
  unanswered: number;
  reason?: string;
  followUp: string | null;
}
export interface WritingSnapshot {
  coverLetter: string;
  answers: ApplicationAnswer[];
  cv: { id: string; label: string } | null;
  at: string;
}
export interface BrowserPreparationEvent {
  id: number;
  action: string;
  at: string;
  detail: { filled?: string[]; missing?: string[]; reason?: string; result?: string; cvAttached?: boolean; origin?: string };
}
export interface BrowserPreparation {
  origin: string;
  status: string;
  updatedAt: string;
  events: BrowserPreparationEvent[];
  before: number | null;
}
export interface ApplicationPatch {
  coverLetter?: string;
  status?: 'DRAFT' | 'APPLIED';
  cvId?: string | null;
  bookmarked?: boolean;
  notes?: string;
  outcome?: ApplicationOutcome | null;
  followUp?: string | null;
  answers?: ApplicationAnswer[];
  expectedUpdatedAt?: string;
}

export interface KeyPoint {
  point: string;
  source: 'cv' | 'knowledge' | 'job';
}

export interface ApplicationItem {
  id: string;
  status: ApplicationStatus;
  bookmarked?: boolean;
  appliedAt?: string | null;
  notes?: string;
  outcome?: ApplicationOutcome | null;
  followUp?: string | null;
  coverLetter: string;
  keyPoints: KeyPoint[];
  questions: string[];
  answers?: ApplicationAnswer[];
  revisions?: WritingSnapshot[];
  submission?: WritingSnapshot | null;
  instruction: string | null;
  draftedBy: string | null;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  cv: { id: string; label: string } | null;
  job: {
    id: string;
    title: string;
    company: string | null;
    location: string | null;
    deadline: string | null;
    applyUrl: string | null;
    status: string;
  };
  matchId: string | null;
  score: number | null;
}

export interface CvOption {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface ApplyRoute {
  kind: 'website' | 'email' | 'telegram' | 'telegram-mini-app' | 'source';
  url: string;
  label: string;
  evidence: string;
}

export const applicationsApi = {
  reviewQueue: () => call<{ items: ApplicationReview[] }>('GET', '/applications/review-queue'),
  submittedAnswers: (q: string, page: number) => call<{ items: SubmittedAnswer[]; nextPage: number | null }>('GET',
    `/applications/submitted-answers?${new URLSearchParams({ q, page: String(page) })}`),
  list: (status?: ApplicationStatus, view?: ApplicationView, q?: string) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (view) query.set('view', view);
    if (q) query.set('q', q);
    return call<{ items: ApplicationItem[] }>('GET', `/applications${query.size ? `?${query}` : ''}`);
  },
  get: (id: string) => call<ApplicationItem>('GET', `/applications/${id}`),
  start: (jobId: string) => call<{ id: string }>('POST', `/jobs/${jobId}/application/start`),
  routes: (id: string) => call<{ items: ApplyRoute[] }>('GET', `/applications/${id}/routes`),
  launch: (id: string, destination: string, attachCv: boolean) =>
    call<{ code: string }>('POST', `/applications/${id}/launch`, { destination, attachCv }),
  /** Creates the draft, or redrafts it. Can take up to a minute. */
  draft: (jobId: string, body: { instruction?: string; cvId?: string | null } = {}) =>
    call<ApplicationItem>('POST', `/jobs/${jobId}/application`, body),
  update: (id: string, patch: ApplicationPatch) =>
    call<ApplicationItem>('PATCH', `/applications/${id}`, patch),
  remove: (id: string) => call<null>('DELETE', `/applications/${id}`),
  preparation: (id: string, before?: number) => call<{ preparation: BrowserPreparation | null }>('GET', `/applications/${id}/preparation${before ? `?before=${before}` : ''}`),
  pausePreparation: (id: string) => call<{ status: string }>('POST', `/applications/${id}/preparation/pause`),
  cvs: () => call<{ items: CvOption[] }>('GET', '/cvs'),
};
