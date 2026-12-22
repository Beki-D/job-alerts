/** Runs in the extension's isolated world in the user-selected top-level document. */
export function fillPage({ destination, fields, cv }) {
  if (location.href !== destination) return { error: 'This tab changed. Open the intended form and create a new code.' };
  const tidy = text => String(text ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const aliases = {
    name: ['name', 'full name', 'applicant name', 'your name', 'legal name'],
    firstName: ['given name', 'first name', 'forename'],
    lastName: ['family name', 'last name', 'surname'],
    email: ['email', 'email address', 'e mail', 'e mail address'],
    phone: ['phone', 'phone number', 'tel', 'mobile', 'mobile number', 'telephone'],
    location: ['current location', 'location', 'city'],
    linkedin: ['linkedin', 'linkedin url', 'linkedin profile'],
    portfolio: ['portfolio', 'portfolio url', 'personal website'],
    coverLetter: ['cover letter', 'covering letter', 'application message', 'motivation letter'],
  };
  const labels = field => [
    field.getAttribute('autocomplete'), field.getAttribute('aria-label'),
    ...Array.from(field.labels ?? [], label => label.textContent), field.name, field.id,
  ].map(tidy);
  const visible = field => !field.matches(':disabled,[readonly]') && field.getClientRects().length > 0
    && getComputedStyle(field).visibility === 'visible' && !field.closest('[hidden],[aria-hidden="true"],[inert]');
  const words = fields.name?.trim().split(/\s+/) ?? [];
  const values = { ...fields, firstName: words.length > 1 ? words[0] : '', lastName: words.length > 1 ? words.slice(1).join(' ') : '' };
  let filled = 0;
  let attached = false;
  for (const field of document.querySelectorAll('input,textarea')) {
    if (!visible(field) || field.value) continue;
    if (field.form?.querySelector('input[type="password"],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]')) continue;
    const options = labels(field);
    if (field.type === 'file' && cv && !attached && options.some(label => ['cv', 'resume', 'upload cv', 'upload resume', 'curriculum vitae'].includes(label))) {
      const accept = field.accept.split(',').map(type => type.trim().toLowerCase()).filter(Boolean);
      if (accept.length && !accept.some(type => type.startsWith('.') ? cv.fileName.toLowerCase().endsWith(type)
        : cv.mimeType === type || (type.endsWith('/*') && cv.mimeType.startsWith(type.slice(0, -1))))) continue;
      const bytes = Uint8Array.from(atob(cv.data), char => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], cv.fileName, { type: cv.mimeType }));
      field.files = transfer.files;
      attached = field.files.length === 1;
      if (attached) {
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
      continue;
    }
    if (field.tagName === 'INPUT' && !['text', 'email', 'tel', 'url'].includes(field.type)) continue;
    const key = Object.keys(aliases).find(name => values[name] && options.some(option => aliases[name].includes(option)));
    if (!key || (field.maxLength >= 0 && values[key].length > field.maxLength)) continue;
    const prototype = field.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, values[key]);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    if (field.value === values[key]) filled++;
  }
  return {
    message: `Filled ${filled} ${filled === 1 ? 'field' : 'fields'}.${cv ? attached ? ' CV attached.' : ' Attach your CV manually.' : ''} Review the form before submitting it yourself.`,
  };
}
