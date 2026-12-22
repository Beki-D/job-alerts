import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { applicationsApi, type SubmittedAnswer } from '../applicationsApi';

export function AnswerLibrary({ initialQuery = '', onUse }: { initialQuery?: string; onUse?: (answer: SubmittedAnswer) => void }) {
  const [input, setInput] = useState(initialQuery);
  const [q, setQ] = useState(initialQuery);
  const [page, setPage] = useState(0);
  const results = useQuery({ queryKey: ['submitted-answers', q, page], queryFn: () => applicationsApi.submittedAnswers(q, page) });
  return <section className="app-answer-library" aria-label="Answer library">
    <form className="app-answer-search" onSubmit={event => { event.preventDefault(); setQ(input.trim()); setPage(0); }}>
      <label className="field"><span>Search past answers</span><input type="search" value={input} maxLength={200} onChange={event => setInput(event.target.value)} placeholder="Question, answer, or employer" /></label>
      <button type="submit">Search</button>
    </form>
    {results.isPending && <p className="muted small" role="status">Loading past answers…</p>}
    {results.isError && <p className="error small" role="alert">Could not load past answers. <button type="button" onClick={() => void results.refetch()}>Try again</button></p>}
    {results.data && !results.data.items.length && <p className="muted small">{q ? 'No past answers match this search.' : 'Answers saved when you mark an application applied will appear here.'}</p>}
    {!!results.data?.items.length && <ul className="app-answer-results">
      {results.data.items.map((item, index) => <li key={`${item.applicationId}-${index}`}>
        <strong>{item.question}</strong>
        <p>{item.answer}</p>
        <div className="btn-row">
          <a className="small" href={`#applications/${item.applicationId}?focus=submission`}>{[item.job.title, item.job.company].filter(Boolean).join(' · ')}</a>
          <time className="small muted" dateTime={item.appliedAt}>{new Date(item.appliedAt).toLocaleDateString()}</time>
          {onUse && <button type="button" onClick={() => onUse(item)}>Use this answer</button>}
        </div>
      </li>)}
    </ul>}
    {(page > 0 || results.data?.nextPage != null) && <div className="btn-row">
      <button type="button" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
      <button type="button" disabled={results.data?.nextPage == null} onClick={() => setPage(p => p + 1)}>Next</button>
    </div>}
  </section>;
}
