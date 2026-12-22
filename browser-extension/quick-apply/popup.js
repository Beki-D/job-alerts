const result = document.querySelector('#result');
const application = document.querySelector('#application');
const resume = document.querySelector('#resume');
const remember = document.querySelector('#remember-site');
const selectForm = document.querySelector('#select-form');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const controls = [resume, remember, selectForm];
let current;

const request = (action, details = {}) => chrome.runtime.sendMessage({ action, tabId: tab.id, ...details });

async function state(displayMessage = true) {
  if (!tab?.id) return;
  current = await request('state');
  application.hidden = !current.application;
  application.textContent = current.application ?? '';
  resume.hidden = !current.active || !current.canContinue;
  resume.textContent = current.connectHost ? `Continue on ${current.connectHost}` : 'Continue preparation';
  remember.hidden = !current.rememberPattern;
  selectForm.hidden = !current.canSelectForm;
  for (const button of controls) button.disabled = current.running;
  if (current.running) result.textContent = 'Preparing this application…';
  else if (displayMessage && (current.connectHost || current.message)) {
    result.textContent = current.connectHost ? 'Check that this is the employer form before continuing.' : current.message;
  }
  if (current.running) setTimeout(() => void state(), 1000);
}

async function run(selection, action = 'run') {
  for (const button of controls) button.disabled = true;
  result.textContent = 'Checking this tab…';
  try {
    const response = await request(action, { selection });
    if (response.error) throw new Error(response.error);
    result.textContent = response.message ?? 'Review the current form before continuing.';
  } catch (error) {
    result.textContent = error.message;
  } finally {
    await state(false);
  }
}

resume.addEventListener('click', () => void run(current.connectHost ? 'connect' : undefined));
selectForm.addEventListener('click', () => void run('form'));
remember.addEventListener('click', async () => {
  if (!current.rememberPattern) return;
  try {
    if (await chrome.permissions.request({ origins: [current.rememberPattern] })) await run('connect', 'remember-current-site');
  } catch (error) {
    result.textContent = error.message;
  }
});
await state();
if (current?.startOnToolbar && !current.running) void run(current.connectHost ? 'connect' : undefined);
