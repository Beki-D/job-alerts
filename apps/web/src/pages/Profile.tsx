import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type Contact, type CvDetail, type CvItem, type Profile as ProfileData, profileApi } from '../profileApi';
import './Profile.css';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/* ---------- Contact and knowledge ---------- */

interface LinkRow {
  id: number;
  label: string;
  url: string;
}

interface Form {
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  links: LinkRow[];
  knowledge: string;
}

let nextLinkId = 1;

function toForm(p: ProfileData): Form {
  return {
    name: p.contact.name ?? '',
    firstName: p.contact.firstName ?? '',
    lastName: p.contact.lastName ?? '',
    email: p.contact.email ?? '',
    phone: p.contact.phone ?? '',
    location: p.contact.location ?? '',
    links: (p.contact.links ?? []).map((l) => ({ id: nextLinkId++, label: l.label, url: l.url })),
    knowledge: p.knowledge,
  };
}

/** What gets saved: trimmed, with empty fields and link rows without an address left out. */
function toContact(f: Form): Contact {
  const contact: Contact = {};
  for (const key of ['name', 'firstName', 'lastName', 'email', 'phone', 'location'] as const) {
    const value = f[key].trim();
    if (value) contact[key] = value;
  }
  const links = f.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.url);
  if (links.length) contact.links = links;
  return contact;
}

function ProfileForm({ profile }: { profile: ProfileData }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => toForm(profile));
  // The profile the form was built from, and the version a save may overwrite.
  const [base, setBase] = useState(profile);
  const [expected, setExpected] = useState(profile.updatedAt);
  const [flash, setFlash] = useState(false);

  // The profile changed elsewhere (e.g. chat added a fact): take the new value of every field the user hasn't
  // touched. If they edited a field that also changed, keep their text and the old version, so the save is
  // refused (409) instead of silently overwriting the other change.
  if (profile !== base) {
    const before = toForm(base);
    const next = toForm(profile);
    const contactTouched = JSON.stringify(toContact(form)) !== JSON.stringify(toContact(before));
    const knowledgeTouched = form.knowledge !== before.knowledge;
    const contactClash = contactTouched && JSON.stringify(toContact(next)) !== JSON.stringify(toContact(before));
    const knowledgeClash = knowledgeTouched && next.knowledge !== before.knowledge;
    setBase(profile);
    setForm({ ...(contactTouched ? form : next), knowledge: knowledgeTouched ? form.knowledge : next.knowledge });
    if (!contactClash && !knowledgeClash) setExpected(profile.updatedAt);
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const save = useMutation({
    mutationFn: () => profileApi.saveProfile({ knowledge: form.knowledge, contact: toContact(form), expectedUpdatedAt: expected }),
    onSuccess: (saved) => {
      qc.setQueryData(['profile'], saved);
      setFlash(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setFlash(false), 3000);
    },
  });

  const saved = toForm(profile);
  const dirty = form.knowledge !== saved.knowledge || JSON.stringify(toContact(form)) !== JSON.stringify(toContact(saved));

  const change = (patch: Partial<Form>) => {
    save.reset();
    setFlash(false);
    setForm({ ...form, ...patch });
  };
  const changeLink = (id: number, patch: Partial<LinkRow>) => change({ links: form.links.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (dirty) save.mutate();
  };

  return (
    <form className="stack" onSubmit={submit}>
      <div className="card">
        <h3 className="card-title">Contact details</h3>
        <div className="grid-2">
          <label className="field">
            <span>Name</span>
            <input value={form.name} autoComplete="name" onChange={(e) => change({ name: e.target.value })} />
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" value={form.email} autoComplete="email" onChange={(e) => change({ email: e.target.value })} />
          </label>
          <label className="field">
            <span>Phone</span>
            <input type="tel" value={form.phone} autoComplete="tel" onChange={(e) => change({ phone: e.target.value })} />
          </label>
          <label className="field">
            <span>Location</span>
            <input value={form.location} placeholder="e.g. Addis Ababa" onChange={(e) => change({ location: e.target.value })} />
          </label>
          <label className="field">
            <span>Given name for forms</span>
            <input value={form.firstName} autoComplete="given-name" onChange={e => change({ firstName: e.target.value })} />
          </label>
          <label className="field">
            <span>Family name for forms</span>
            <input value={form.lastName} autoComplete="family-name" onChange={e => change({ lastName: e.target.value })} />
          </label>
        </div>

        <div className="profile-links">
          <h4 className="profile-subtitle">Links</h4>
          {form.links.length === 0 && <p className="muted small">No links yet. Add a portfolio, GitHub or LinkedIn address.</p>}
          {form.links.map((l, i) => (
            <div key={l.id} className="profile-link-row">
              <label className="field">
                <span className="profile-sr-only">{`Link ${i + 1} label`}</span>
                <input value={l.label} placeholder="Label, e.g. GitHub" onChange={(e) => changeLink(l.id, { label: e.target.value })} />
              </label>
              <label className="field">
                <span className="profile-sr-only">{`Link ${i + 1} URL`}</span>
                <input type="url" value={l.url} placeholder="https://" onChange={(e) => changeLink(l.id, { url: e.target.value })} />
              </label>
              <button type="button" className="quiet small" aria-label={`Remove link ${i + 1}`} onClick={() => change({ links: form.links.filter((x) => x.id !== l.id) })}>Remove</button>
            </div>
          ))}
          <div>
            <button type="button" className="small" onClick={() => change({ links: [...form.links, { id: nextLinkId++, label: '', url: '' }] })}>Add link</button>
          </div>
        </div>
      </div>

      <div className="card">
        <label className="field">
          <span>What should applications know about you?</span>
          <textarea
            className="profile-knowledge"
            rows={20}
            value={form.knowledge}
            aria-describedby="profile-knowledge-hint"
            placeholder="Your experience, skills, projects and achievements, salary expectations, and when you can start."
            onChange={(e) => change({ knowledge: e.target.value })}
          />
        </label>
        <small id="profile-knowledge-hint" className="muted">Markdown is fine. Drafts use only this text and your CV.</small>
      </div>

      <div className="actions sticky-actions">
        <button type="submit" className="primary" disabled={!dirty || save.isPending}>Save profile</button>
        {dirty && !save.isPending && <span className="muted small">Unsaved changes</span>}
        {flash && !dirty && <span className="ok">Saved</span>}
        {save.error && <span className="error">{(save.error as Error).message}</span>}
      </div>
    </form>
  );
}

/* ---------- CV library ---------- */

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

const stripExtension = (name: string) => name.replace(/\.[^./\\]+$/, '');

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function CvUpload() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState('');
  const [makeDefault, setMakeDefault] = useState(true);
  const [fileError, setFileError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Choose a file first.');
      const data = await readBase64(file);
      return profileApi.uploadCv({ label: label.trim() || stripExtension(file.name), fileName: file.name, data, makeDefault });
    },
    onSuccess: () => {
      setFile(null);
      setLabel('');
      setMakeDefault(true);
      setInputKey((k) => k + 1);
      void qc.invalidateQueries({ queryKey: ['cvs'] });
    },
  });

  const pick = (picked: File | undefined) => {
    upload.reset();
    setFileError(null);
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      setFile(null);
      setLabel('');
      setInputKey((k) => k + 1);
      setFileError(`That file is ${formatSize(picked.size)}. The limit is 10 MB.`);
      return;
    }
    setFile(picked);
    setLabel(stripExtension(picked.name));
  };

  return (
    <form
      className="profile-upload"
      onSubmit={(e) => {
        e.preventDefault();
        if (file) upload.mutate();
      }}
    >
      <label className="field">
        <span>CV file</span>
        <input key={inputKey} type="file" accept=".pdf,.docx,.doc,.odt,.rtf,.txt,.md" aria-describedby="profile-file-hint" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      <small id="profile-file-hint" className="muted">PDF, Word, OpenDocument, RTF or text, up to 10 MB.</small>
      <label className="field">
        <span>CV name</span>
        <input value={label} placeholder="e.g. Backend CV" onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
        Use as default
      </label>
      <div className="btn-row">
        <button type="submit" className="primary" disabled={!file || upload.isPending}>{upload.isPending ? 'Uploading…' : 'Upload'}</button>
        {fileError && <span className="error">{fileError}</span>}
        {upload.error && <span className="error">{(upload.error as Error).message}</span>}
      </div>
    </form>
  );
}

function CvTextForm({ cv }: { cv: CvDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState(cv.text);
  const save = useMutation({
    mutationFn: () => profileApi.updateCv(cv.id, { text }),
    onSuccess: (item) => {
      qc.setQueryData<CvDetail>(['cv', cv.id], { ...item, text });
      void qc.invalidateQueries({ queryKey: ['cvs'] });
    },
  });
  return (
    <form
      className="profile-cv-text"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label className="field">
        <span className="profile-sr-only">{`Text of ${cv.label}`}</span>
        <textarea
          className="profile-knowledge"
          rows={14}
          value={text}
          placeholder="Paste the text of this CV here."
          onChange={(e) => {
            save.reset();
            setText(e.target.value);
          }}
        />
      </label>
      <div className="btn-row">
        <button type="submit" className="primary small" disabled={save.isPending || text === cv.text}>Save text</button>
        {save.isSuccess && text === cv.text && <span className="ok small">Saved</span>}
        {save.error && <span className="error small">{(save.error as Error).message}</span>}
      </div>
    </form>
  );
}

function CvText({ id }: { id: string }) {
  const detail = useQuery({ queryKey: ['cv', id], queryFn: () => profileApi.cv(id), staleTime: 0, gcTime: 0 });
  if (detail.error) return <p className="error small">{(detail.error as Error).message}</p>;
  if (!detail.data) return <p className="muted small">Loading…</p>;
  return <CvTextForm cv={detail.data} />;
}

function CvRow({ cv }: { cv: CvItem }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['cvs'] });
  const makeDefault = useMutation({ mutationFn: () => profileApi.updateCv(cv.id, { makeDefault: true }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => profileApi.removeCv(cv.id), onSuccess: refresh });
  const noText = cv.textStatus === 'no_text' || cv.textStatus === 'unsupported';

  return (
    <li className="profile-cv">
      <div className="profile-cv-head">
        <div className="profile-cv-main">
          <span className="profile-cv-name">
            {cv.label} {cv.isDefault && <span className="pill pill-ok">Default</span>}
          </span>
          <span className="muted small">
            {cv.fileName} · {formatSize(cv.size)} · added {new Date(cv.createdAt).toLocaleDateString()}
          </span>
        </div>
        <div className="btn-row">
          {!cv.isDefault && <button type="button" className="small" disabled={makeDefault.isPending} onClick={() => makeDefault.mutate()}>Make default</button>}
          <button type="button" className="small" aria-expanded={editing} onClick={() => setEditing(!editing)}>Text</button>
          <a className="button small" href={profileApi.cvFileUrl(cv.id)} target="_blank" rel="noopener">Open file</a>
          <button
            type="button"
            className="danger small"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(`Remove ${cv.label}? Applications that used it keep it; new drafts will not.`)) remove.mutate();
            }}
          >
            Remove
          </button>
        </div>
      </div>
      {noText && <p className="warn small">No text could be read from this file. Paste the CV text under Text so drafts can use it.</p>}
      {makeDefault.error && <p className="error small">{(makeDefault.error as Error).message}</p>}
      {remove.error && <p className="error small">{(remove.error as Error).message}</p>}
      {editing && <CvText id={cv.id} />}
    </li>
  );
}

function CvLibrary() {
  const cvs = useQuery({ queryKey: ['cvs'], queryFn: profileApi.cvs });
  return (
    <div className="card">
      <h3 className="card-title">CVs</h3>
      <p className="muted small">Drafts use the default CV unless you pick another. Its text is sent to the AI models along with your profile.</p>
      <CvUpload />
      {cvs.error && <p className="error">{`Could not load CVs: ${(cvs.error as Error).message}`}</p>}
      {!cvs.data && !cvs.error && <p className="muted">Loading…</p>}
      {cvs.data && cvs.data.items.length === 0 && <p className="empty">No CVs yet. Upload one above.</p>}
      {cvs.data && cvs.data.items.length > 0 && (
        <ul className="profile-cv-list">
          {cvs.data.items.map((cv) => <CvRow key={cv.id} cv={cv} />)}
        </ul>
      )}
    </div>
  );
}

/* ---------- Page ---------- */

/** The applicant's contact details, what applications should know, and the CV library. */
export function Profile() {
  const profile = useQuery({ queryKey: ['profile'], queryFn: profileApi.profile });

  return (
    <section className="narrow stack">
      <header className="page-head">
        <h2>Profile</h2>
        <p className="muted">Applications are drafted only from what you write here and your CV. Drafts send this text to the AI models set in AI_CHAIN.</p>
      </header>

      {profile.error && <p className="error">{`Could not load your profile: ${(profile.error as Error).message}`}</p>}
      {!profile.data && !profile.error && <p className="muted">Loading…</p>}
      {profile.data && <ProfileForm profile={profile.data} />}

      <CvLibrary />
    </section>
  );
}
