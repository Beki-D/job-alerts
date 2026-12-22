/** Typed calls for the Profile page: contact details, knowledge text and the CV library. */
import { call } from './api';

export interface ContactLink {
  label: string;
  url: string;
}

export interface Contact {
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  location?: string;
  links?: ContactLink[];
}

export interface Profile {
  knowledge: string;
  contact: Contact;
  updatedAt: string | null;
}

export type CvTextStatus = 'read' | 'no_text' | 'unsupported' | 'edited';

export interface CvItem {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  size: number;
  textStatus: CvTextStatus;
  textLength: number;
  isDefault: boolean;
  createdAt: string;
}

export type CvDetail = CvItem & { text: string };

export interface NewCv {
  label: string;
  fileName: string;
  /** Base64 of the file, without a data: prefix. */
  data: string;
  makeDefault: boolean;
}

export interface CvPatch {
  label?: string;
  makeDefault?: true;
  text?: string;
}

export const profileApi = {
  profile: () => call<Profile>('GET', '/profile'),
  saveProfile: (p: { knowledge?: string; contact?: Contact; expectedUpdatedAt?: string | null }) => call<Profile>('PUT', '/profile', p),
  cvs: () => call<{ items: CvItem[] }>('GET', '/cvs'),
  uploadCv: (cv: NewCv) => call<CvItem>('POST', '/cvs', cv),
  cv: (id: string) => call<CvDetail>('GET', `/cvs/${id}`),
  updateCv: (id: string, patch: CvPatch) => call<CvItem>('PATCH', `/cvs/${id}`, patch),
  removeCv: (id: string) => call<null>('DELETE', `/cvs/${id}`),
  /** Address that serves the file itself; open it with a plain link. */
  cvFileUrl: (id: string) => `/api/cvs/${id}/file`,
};
