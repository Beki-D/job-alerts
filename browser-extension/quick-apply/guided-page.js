/** Serialized into the selected tab's isolated world. Decisions use a small, deterministic vocabulary. */
export async function guidedPage({ destination, intent, stepKey, fields = {}, answers = [], cv = null, routed = false, frameOrigin }) {
  if (frameOrigin ? location.origin !== frameOrigin || window === window.top : location.href !== destination) return { changed: true };
  destination = location.href;
  const page = new URL(destination);
  const google = page.origin === 'https://docs.google.com'
    && /^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/(?:viewform|formResponse)\/?$/.test(page.pathname);
  const normalize = value => String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible'
    && !element.closest('[hidden],[aria-hidden="true"],[inert]')
    && (typeof element.checkVisibility !== 'function' || element.checkVisibility({ opacityProperty: true }));
  const available = element => visible(element) && !element.matches(':disabled,[aria-disabled="true"],[readonly]');
  const labelText = element => {
    if (!element) return '';
    const copy = element.cloneNode(true);
    for (const control of copy.querySelectorAll('input,select,textarea,button,[aria-hidden="true"]')) control.remove();
    return copy.textContent;
  };
  const googleHeading = element => element.closest('[role="listitem"]')?.querySelector('[role="heading"]');
  const humanLabels = element => {
    const labels = [
    element.getAttribute('aria-label'),
    ...String(element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map(id => labelText(document.getElementById(id))),
    ...Array.from(element.labels ?? [], labelText),
    ].map(value => String(value ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!google || !element.matches('input,textarea,[role="radiogroup"]')) return labels;
    const question = labelText(googleHeading(element))?.trim();
    return question ? [question.replace(/\s*\*\s*$/, '')] : labels;
  };
  const identifiers = element => [element.name, element.id].map(normalize).filter(Boolean);
  const texts = element => [...humanLabels(element).map(normalize), normalize(element.getAttribute('autocomplete')), ...identifiers(element)].filter(Boolean);
  const label = element => (humanLabels(element)[0] || identifiers(element)[0])?.slice(0, 140) || 'Unlabelled field';
  const buttonText = button => normalize(button.getAttribute('aria-label') ?? (button.tagName === 'INPUT' ? button.value : button.textContent));
  const final = /^(submit|submit application|send application|apply now|finish application|confirm and submit|submit my application)$/;
  const next = /^(next|next step|continue|continue to review|review application)$/;
  const signIn = /^(sign in|log in|login|sign up|create account|create an account|reset password|verify your email)$/;
  const secret = /\b(password|passcode|credit card|debit card|bank account|social security|national id|passport|one time code|tax id|pin)\b/;
  const groups = [...document.querySelectorAll('form,[role="form"]')].filter(form => visible(form)
    && !form.parentElement?.closest('form,[role="form"]'));
  const formFields = form => [...form.querySelectorAll('input,textarea,select')].filter(field => available(field)
    && !['button', 'submit', 'reset', 'image', 'hidden'].includes(field.type));
  const formButtons = form => [...form.querySelectorAll(google ? 'button,input[type="submit"],input[type="button"],[role="button"]' : 'button,input[type="submit"],input[type="button"]')].filter(visible);
  const auth = groups.filter(form => form.querySelector('input[type="password"],input[autocomplete="one-time-code"]')
    || formButtons(form).some(button => signIn.test(buttonText(button)))
    || [...form.querySelectorAll('h1,h2,legend')].some(item => visible(item) && signIn.test(normalize(item.textContent))));
  const inspectedForm = globalThis.__jobAlertsRoutedForm;
  if (routed && inspectedForm?.address !== destination) return { changed: true };
  const forms = groups.filter(form => (!routed || form === inspectedForm.form) && !auth.includes(form) && !form.querySelector('input[autocomplete^="cc-"]')
    && (formFields(form).length || formButtons(form).some(button => final.test(buttonText(button)) || next.test(buttonText(button)))));
  if (forms.length !== 1) {
    const reason = forms.length ? 'ambiguous_form' : auth.length ? 'sign_in' : 'no_form';
    return { result: 'blocked', reason, filled: [], missing: [], cvAttached: false, observable: false };
  }
  const form = forms[0];
  const googleRadios = google ? [...form.querySelectorAll('[role="radiogroup"]')].filter(available) : [];
  const googleOptions = group => [...group.querySelectorAll('[role="radio"][aria-checked]')].filter(available);
  const googleRequired = element => google && (/\*\s*$/.test(labelText(googleHeading(element)) ?? '')
    || Boolean(element.closest('[role="listitem"]')?.querySelector('[aria-label="Required question"]')));
  const candidates = formFields(form);
  const buttons = formButtons(form);
  const heading = [...document.querySelectorAll('h1,h2,legend,[role="heading"]')].filter(visible)
    .slice(0, 20).map(item => normalize(item.textContent).slice(0, 160)).join(' ');
  const progressText = [...document.querySelectorAll('[aria-current="step"],[role="progressbar"],progress,[data-step],h1,h2,h3,p,legend')]
    .filter(visible).slice(0, 80)
    .map(item => `${item.getAttribute('aria-label') ?? ''} ${item.getAttribute('aria-valuetext') ?? ''} ${(item.textContent ?? '').slice(0, 100)}`).join(' ');
  const progress = [...progressText.matchAll(/\b(?:step|page)\s*(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})\b/gi)];
  const advancing = progress.length > 0 && progress.every(match => match[1] === progress[0][1] && match[2] === progress[0][2])
    && Number(progress[0][1]) > 0 && Number(progress[0][1]) < Number(progress[0][2]);
  const pageIdentity = frameOrigin ? `${location.origin}${location.pathname}` : location.href;
  const signature = JSON.stringify([pageIdentity, heading, progress[0]?.[0] ?? '', candidates.map(field => [field.type, ...texts(field)]),
    googleRadios.map(group => [label(group), ...googleOptions(group).map(option => option.getAttribute('aria-label') ?? option.textContent)]),
    buttons.map(button => [button.getAttribute('type'), buttonText(button)])]);
  const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature))),
    byte => byte.toString(16).padStart(2, '0')).join('');
  if (location.href !== destination || !form.isConnected) return { changed: true };
  const hasFinal = () => formButtons(form).some(button => final.test(buttonText(button))
    || (frameOrigin && /^(apply|send|send to employer|apply with profile)$/.test(buttonText(button))))
    || /\b(?:review and submit|ready to submit)\b/.test(heading);
  const nextControl = () => {
    const choices = formButtons(form).filter(button => next.test(buttonText(button)));
    const [button] = choices;
    if (hasFinal() || !advancing || choices.length !== 1 || !available(button) || button.hasAttribute('formaction')) return null;
    if (google) {
      const action = form.tagName === 'FORM' ? new URL(form.action) : null;
      const sameForm = action?.origin === page.origin && action.pathname.replace(/\/$/, '') === page.pathname.replace(/\/$/, '').replace(/viewform$/, 'formResponse');
      return sameForm && button.getAttribute('role') === 'button' && button.getAttribute('jsname') === 'OCpkoe'
        && buttonText(button) === 'next' ? button : null;
    }
    return button.tagName === 'BUTTON' && button.getAttribute('type')?.toLowerCase() === 'button' ? button : null;
  };

  const radioLabel = field => (field.closest('fieldset')?.querySelector('legend')?.textContent?.trim()
    || field.closest('[role="radiogroup"]')?.getAttribute('aria-label') || field.name || '').slice(0, 140);
  const missingFields = () => {
    const controls = formFields(form);
    const missing = controls.filter(field => {
      if (field.getAttribute('aria-invalid') === 'true') return true;
      const required = field.required || field.getAttribute('aria-required') === 'true' || googleRequired(field);
      if (field.type === 'radio') return required && (field.name ? !controls.some(option => option.type === 'radio' && option.name === field.name && option.checked) : !field.checked);
      if (field.type === 'checkbox') return required && !field.checked;
      if (field.type === 'file') return required && !field.files?.length;
      return (!field.value.trim() && required) || field.validity?.valid === false;
    }).map(field => secret.test(texts(field).join(' ')) ? 'Sensitive field' : field.type === 'radio' ? radioLabel(field) || label(field) : label(field));
    for (const group of googleRadios) {
      const needsInput = group.getAttribute('aria-invalid') === 'true' || ((group.getAttribute('aria-required') === 'true' || googleRequired(group))
        && !googleOptions(group).some(option => option.getAttribute('aria-checked') === 'true'));
      if (needsInput && available(group)) missing.push(secret.test(normalize(label(group))) ? 'Sensitive field' : label(group));
    }
    const customRequired = [...form.querySelectorAll('[aria-required="true"],[aria-invalid="true"]')]
      .some(field => !field.matches('input,textarea,select') && !googleRadios.includes(field) && available(field));
    return [...new Set(customRequired ? [...missing, 'Custom field'] : missing)].slice(0, 30);
  };

  if (intent === 'observe') return { key, observable: true };
  if (intent === 'advance') {
    const button = nextControl();
    if (key !== stepKey || !button || missingFields().length) return { clicked: false };
    button.click();
    return { clicked: true };
  }

  const aliases = {
    name: ['name', 'full name', 'applicant name', 'your name', 'legal name'],
    firstName: ['given name', 'first name', 'forename'],
    lastName: ['family name', 'last name', 'surname'],
    email: ['email', 'email address', 'e mail', 'e mail address'],
    phone: ['phone', 'phone number', 'tel', 'mobile', 'mobile number', 'telephone'],
    location: ['current location', 'location', 'city', 'address level2'],
    linkedin: ['linkedin', 'linkedin url', 'linkedin profile'],
    github: ['github', 'github url', 'github profile'],
    portfolio: ['portfolio', 'portfolio url', 'personal website'],
    coverLetter: ['cover letter', 'covering letter', 'application message', 'motivation letter'],
  };
  const prior = new Map();
  for (const answer of answers) {
    if (typeof answer?.question !== 'string' || typeof answer.answer !== 'string' || !answer.answer.trim()) continue;
    const name = normalize(answer.question);
    prior.set(name, prior.has(name) && prior.get(name) !== answer.answer ? null : answer.answer);
  }
  const planned = [];
  const plannedRadios = [];
  let attachedField;
  let manualCv = false;
  const emit = field => {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  for (const field of candidates) {
    if (location.href !== destination || !form.isConnected) break;
    if (!field.isConnected || !available(field)) continue;
    const names = texts(field);
    if (names.some(name => secret.test(name)) || ['password', 'checkbox'].includes(field.type)) continue;
    if (field.type === 'radio') {
      const group = radioLabel(field);
      const answer = prior.get(normalize(group));
      const peers = candidates.filter(peer => peer.type === 'radio' && peer.name === field.name);
      if (!field.name || !answer || peers.some(peer => peer.checked)) continue;
      const matches = peers.filter(peer => texts(peer).includes(normalize(answer)));
      if (matches.length !== 1 || matches[0] !== field) continue;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set.call(field, true);
      emit(field);
      planned.push({ field, expected: true, title: group });
      continue;
    }
    if (field.value && !(field.tagName === 'SELECT' && field.selectedOptions[0]?.disabled)) continue;
    if (field.type === 'file' && cv && !attachedField && names.some(name => ['cv', 'resume', 'upload cv', 'upload resume', 'curriculum vitae'].includes(name))) {
      const accept = field.accept.split(',').map(type => type.trim().toLowerCase()).filter(Boolean);
      if (accept.length && !accept.some(type => type.startsWith('.') ? cv.fileName.toLowerCase().endsWith(type)
        : cv.mimeType === type || (type.endsWith('/*') && cv.mimeType.startsWith(type.slice(0, -1))))) {
        manualCv = true;
        continue;
      }
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(cv.data), char => char.charCodeAt(0))], cv.fileName, { type: cv.mimeType }));
      field.files = transfer.files;
      emit(field);
      attachedField = field;
      continue;
    }
    if (field.tagName === 'INPUT' && !['text', 'email', 'tel', 'url', 'number'].includes(field.type)) continue;
    if (field.multiple) continue;
    const labels = humanLabels(field).map(normalize);
    const matchingNames = labels.length ? labels : identifiers(field);
    const autocomplete = normalize(field.getAttribute('autocomplete'));
    const keys = Object.keys(aliases).filter(name => [...matchingNames, autocomplete].some(option => aliases[name].includes(option)));
    const exact = [...new Set(matchingNames.map(name => prior.get(name)).filter(Boolean))];
    if (keys.length > 1 || exact.length > 1) continue;
    let value = exact[0] ?? (keys.length ? fields[keys[0]] : undefined);
    if (!value || (field.maxLength >= 0 && value.length > field.maxLength)) continue;
    if (field.tagName === 'SELECT') {
      const options = [...field.options].filter(option => !option.disabled && normalize(option.textContent) === normalize(value));
      if (options.length !== 1) continue;
      value = options[0].value;
    }
    const proto = field.tagName === 'INPUT' ? HTMLInputElement.prototype
      : field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    emit(field);
    planned.push({ field, expected: value, title: label(field) });
  }
  for (const group of googleRadios) {
    if (location.href !== destination || !group.isConnected || !available(group)) continue;
    const question = label(group);
    if (secret.test(normalize(question))) continue;
    const answer = prior.get(normalize(question));
    const options = googleOptions(group);
    if (!answer || options.some(option => option.getAttribute('aria-checked') === 'true')) continue;
    const matches = options.filter(option => normalize(option.getAttribute('aria-label') ?? option.textContent) === normalize(answer));
    if (matches.length !== 1) continue;
    matches[0].click();
    plannedRadios.push({ option: matches[0], title: question });
  }
  // Wait for framework handlers, then count only values still visible in the same form.
  await new Promise(resolve => setTimeout(resolve, 200));
  if (location.href !== destination || !form.isConnected) return { changed: true };
  const verified = planned.filter(({ field, expected }) => field.isConnected && (expected === true ? field.checked : field.value === expected));
  const filled = [...verified, ...plannedRadios.filter(({ option }) => option.isConnected && option.getAttribute('aria-checked') === 'true')]
    .map(item => item.title).slice(0, 40);
  const missing = missingFields();
  const cvAttached = attachedField?.isConnected === true && attachedField.files?.[0]?.name === cv.fileName;
  const cvNeedsHelp = !cvAttached && (manualCv || attachedField);
  const finalControl = hasFinal();
  const result = cvNeedsHelp || missing.length ? 'blocked' : finalControl ? 'review' : nextControl() ? 'next' : 'blocked';
  const reason = cvNeedsHelp ? 'cv_manual' : missing.length ? 'required_fields' : finalControl ? 'final_review' : result === 'next' ? 'safe_next'
    : google && formButtons(form).some(button => next.test(buttonText(button))) ? 'google_continue' : 'navigation_manual';
  return { key, observable: true, result, reason, filled, missing, cvAttached };
}
