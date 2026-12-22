const heading = document.querySelector('#heading');
const job = document.querySelector('#job');
const instructions = document.querySelector('#instructions');
const choices = document.querySelector('#choices');
const remember = document.querySelector('#remember');
const temporary = document.querySelector('#temporary');
const dashboard = document.querySelector('#dashboard');

function busy(value) { remember.disabled = temporary.disabled = value; }

async function choose(mode) {
  busy(true);
  try {
    const result = await chrome.runtime.sendMessage({ action: 'access-choice', mode });
    if (!result?.started) throw new Error(result?.error ?? 'Quick Apply could not open the site. Try again.');
  } catch (error) {
    instructions.textContent = error.message;
    busy(false);
  }
}

try {
  const site = await chrome.runtime.sendMessage({ action: 'access-state' });
  if (!site?.patterns?.length) throw new Error('Open the application from Job Alerts to request site access.');
  heading.textContent = site.miniApp ? 'Continue in Telegram Web' : `Continue on ${site.host}`;
  job.textContent = site.application ?? '';
  job.hidden = !site.application;
  instructions.textContent = site.miniApp
    ? 'Allow Telegram Web and the Afriwork form inside it. Telegram will open the Mini App using your signed-in account in this browser.'
    : 'Remember access to start automatically on this site next time. For one-time access, open Quick Apply from the toolbar after the page opens.';
  temporary.hidden = site.miniApp;
  dashboard.href = site.dashboard;
  dashboard.hidden = false;
  choices.hidden = false;

  remember.addEventListener('click', async () => {
    busy(true);
    try {
      // The permission prompt must start directly in this button's user gesture.
      const granted = await chrome.permissions.request({ origins: site.patterns });
      if (granted) await choose('remember');
      else {
        instructions.textContent = site.miniApp ? 'Approve both sites to prepare the Mini App, or return to Job Alerts.'
          : 'Site access was declined. You can use Quick Apply in just this tab.';
        busy(false);
      }
    } catch (error) {
      instructions.textContent = error.message;
      busy(false);
    }
  });
  temporary.addEventListener('click', () => void choose('temporary'));
} catch (error) {
  instructions.textContent = error.message;
}
