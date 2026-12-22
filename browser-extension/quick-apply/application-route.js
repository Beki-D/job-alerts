/** Read the rendered job only. No form input, navigation, or site requests are performed here. */
export function inspectApplicationRoute({ destination, jobTitle, trusted, force, reviewed, frameOrigin, company }) {
  if (frameOrigin ? location.origin !== frameOrigin || window === window.top : location.href !== destination) return { kind: 'changed' };
  destination = location.href;
  const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const show = item => item.getClientRects().length > 0 && getComputedStyle(item).visibility === 'visible'
    && !item.closest('[hidden],[aria-hidden="true"],[inert],nav,[role="navigation"],footer');
  const text = item => item.getAttribute('aria-label') ?? item.textContent;
  const applyText = /^(apply|apply now|apply here|start application|apply for (?:this job|this role|this position)|application form)$/;
  const formText = /\b(application form|job application|submit application|submit your application|apply for this job|apply for this position|apply for this role)\b/;
  const signIn = /^(sign in|log in|login|create account|sign up|verify your email|reset password)$/;
  const title = normalize(jobTitle);
  const headings = [...document.querySelectorAll('h1,h2,[role="heading"]')].filter(show).slice(0, 45);
  const textIncludes = (value, term) => ` ${normalize(value)} `.includes(` ${term} `);
  const titleInHeading = title.length >= 4 && headings.some(heading => textIncludes(heading.textContent, title));
  const visibleBody = frameOrigin ? (document.querySelector('main,[role="main"]') ?? document.body)?.innerText?.slice(0, 15_000) : '';
  const employer = normalize(company);
  const titleSeen = titleInHeading || (frameOrigin && title.length >= 4 && employer.length >= 3 && textIncludes(visibleBody, title) && textIncludes(visibleBody, employer));
  const google = location.origin === 'https://docs.google.com' && /^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/(?:viewform|formResponse)\/?$/.test(location.pathname);
  if (reviewed && (headings.some(item => /^(application submitted|application received|thank you for applying|your application has been submitted)$/.test(normalize(item.textContent)))
    || (google && location.pathname.endsWith('/formResponse') && [...document.querySelectorAll('[role="alert"], [role="main"], main')].filter(show)
      .some(item => /^your response has been recorded$/.test(normalize(item.textContent)))))) return { kind: 'confirmation' };
  if (frameOrigin && (!titleSeen || (employer.length >= 3 && !textIncludes(visibleBody, employer)))) return { kind: 'blocked', reason: 'select_mini_app_job' };
  const forms = [...document.querySelectorAll('form,[role="form"]')].filter(show).filter(form => !form.parentElement?.closest('form,[role="form"]'));

  const authenticate = form => Boolean(form.querySelector('input[type="password"],input[autocomplete="one-time-code"]'))
    || [...form.querySelectorAll('button,[role="button"],h1,h2')].filter(show).some(item => signIn.test(normalize(text(item))));
  const contactForm = form => {
    if (authenticate(form) || form.querySelector('[autocomplete^="cc-"]')) return false;
    const fields = [...form.querySelectorAll('input,textarea,select,[role="radiogroup"]')].filter(item => show(item)
      && !item.matches('[type="button"],[type="submit"],[type="hidden"],:disabled'));
    if (!fields.length) return false;
    // A board search/contact widget is common on the same page as a job.
    const labels = fields.map(field => normalize([field.getAttribute('aria-label'), field.name, field.id, field.autocomplete,
      ...Array.from(field.labels ?? [], label => label.textContent)].join(' ')));
    const employerFields = labels.filter(label => /\b(applicant|resume|cv|cover letter|full name|first name|last name|given name|family name|email address|resume upload)\b/.test(label)).length;
    const hasCv = fields.some(field => field.type === 'file');
    const near = [...form.querySelectorAll('button,[role="button"],legend,h1,h2')].filter(show).slice(0, 30).map(item => normalize(text(item))).join(' ');
    const applicationHeading = headings.some(item => formText.test(normalize(item.textContent)));
    const hasSubmit = Boolean(form.querySelector('[type="submit"]')) || /\b(submit|next|continue)\b/.test(near);
    const applicationPath = /\/(?:apply|application)(?:\/|$)/i.test(location.pathname);
    return force || (google && trusted) || ((trusted || titleSeen) && (formText.test(near) || ((applicationHeading || applicationPath) && employerFields >= 2 && hasSubmit)
      || (hasCv && (employerFields > 0 || titleSeen))));
  };

  const matches = forms.filter(contactForm);
  if (matches.length === 1) {
    globalThis.__jobAlertsRoutedForm = { form: matches[0], address: destination };
    return { kind: 'form' };
  }
  if (matches.length > 1) return { kind: 'blocked', reason: 'select_form' };
  if (forms.some(authenticate) || headings.some(item => signIn.test(normalize(text(item))))) return { kind: 'blocked', reason: 'sign_in' };

  const hrefs = new Set();
  const scoped = document.querySelector('main,[role="main"]') ?? document.body;
  if (titleSeen && scoped) {
    for (const anchor of scoped.querySelectorAll('a[href]')) {
      const label = normalize(text(anchor));
      const employerLink = frameOrigin && /^(?:apply on (?:the )?(?:company|employer)(?: s)? (?:site|website)|open (?:the )?application form|external application)$/.test(label);
      if (!show(anchor) || (!applyText.test(label) && !employerLink && label !== `apply for ${title}`) || anchor.hasAttribute('download')) continue;
      let addr;
      try { addr = new URL(anchor.getAttribute('href'), location.href); } catch { continue; }
      if (addr.protocol !== 'https:' || addr.username || addr.password || addr.port || !addr.hostname.includes('.') || /^\d+(?:\.\d+){3}$/.test(addr.hostname)
        || /\.(?:local|localhost|internal|home|lan|test|invalid)\.?$/i.test(addr.hostname)
        || /^(?:www\.)?(?:t\.me|telegram\.me)$/i.test(addr.hostname) || addr.href === destination || addr.pathname === '/' || addr.href.length > 2000
        || /(?:^|\/)(?:logout|signout|delete|withdraw|pay|checkout|payment|submit|formResponse)(?:\/|$)/i.test(addr.pathname)) continue;
      if (frameOrigin && (addr.origin === frameOrigin || /tgwebapp|initdata|auth|signature|session|token/i.test(addr.hash)
        || [...addr.searchParams.keys()].some(key => /tgwebapp|initdata|auth|signature|session|token/i.test(key)))) continue;
      hrefs.add(addr.href);
    }
  }
  if (hrefs.size === 1) return { kind: 'link', destination: [...hrefs][0] };
  const manual = hrefs.size > 1 || [...(scoped?.querySelectorAll('button,[role="button"],a') ?? [])].some(item => show(item) && applyText.test(normalize(text(item))));
  return { kind: 'blocked', reason: frameOrigin ? 'open_mini_app_form' : manual ? 'choose_apply_link' : forms.length ? 'select_form' : 'route_not_found' };
}
