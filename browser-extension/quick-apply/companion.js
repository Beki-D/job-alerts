/** Runs in the isolated world of the paired tab. The page receives no session data. */
export function showCompanion({ origin, application, message, busy, paused, filled, missing, dashboard, awaitingStart, openAfriwork }) {
  if (location.origin !== origin || !document.body) return false;
  const stateKey = '__jobAlertsCompanion';
  let panel = globalThis[stateKey];
  if (!panel) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; position: fixed; right: 14px; bottom: 14px; z-index: 2147483647; max-width: calc(100vw - 28px); }
      section { box-sizing: border-box; width: min(300px, calc(100vw - 28px)); padding: 12px; font: 13px/1.45 system-ui, sans-serif; color: #172336;
        background: #fcfdff; border: 1px solid #c9d4e7; border-radius: 12px; box-shadow: 0 10px 30px #1723362e; }
      section:has(details:not([open])) { border-radius: 20px; width: auto; padding: 5px 11px; }
      summary { cursor: pointer; font-weight: 700; color: #203b73; }
      strong, p { display: block; margin: 7px 0; overflow-wrap: anywhere; }
      [role="status"] { max-height: min(28vh, 155px); overflow: auto; }
      ul { margin: 4px 0 8px; padding-left: 20px; }
      .actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
      button { cursor: pointer; font: inherit; font-weight: 600; border: 1px solid #bac9e0; border-radius: 6px; padding: 4px 9px; background: #eef4ff; color: #203b73; }
      button:disabled { opacity: .55; cursor: default; }
      button:focus-visible, summary:focus-visible { outline: 2px solid #426dd2; outline-offset: 2px; }
    `;
    const section = document.createElement('section');
    section.setAttribute('aria-label', 'Job Alerts preparation');
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    summary.textContent = 'Job Alerts Quick Apply';
    const title = document.createElement('strong');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    const note = document.createElement('p');
    const counts = document.createElement('p');
    const list = document.createElement('ul');
    status.append(note, counts, list);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const makeButton = (label, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', async event => {
        if (!event.isTrusted) return;
        button.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({ action });
          if (result?.error) note.textContent = result.error;
        } catch {
          note.textContent = 'Open the Quick Apply extension to reconnect.';
        } finally {
          button.disabled = button === pause ? panel.paused : panel.busy;
        }
      });
      return button;
    };
    const resume = makeButton('Continue', 'companion-continue');
    const pause = makeButton('Pause', 'companion-pause');
    const afriwork = makeButton('Open Afriwork', 'companion-open-afriwork');
    const back = document.createElement('a');
    back.textContent = 'Job Alerts';
    back.target = '_blank';
    back.rel = 'noopener noreferrer';
    actions.append(resume, pause, afriwork, back);
    details.append(summary, title, status, actions);
    section.append(details);
    shadow.append(style, section);
    panel = { host, title, note, counts, list, resume, pause, afriwork, back, busy: false };
    globalThis[stateKey] = panel;
  }
  if (!panel.host.isConnected) document.body.append(panel.host);
  panel.busy = busy;
  panel.paused = paused;
  panel.title.textContent = application || 'Application preparation';
  panel.note.textContent = message || 'Continue when the application form is ready.';
  panel.counts.textContent = filled ? `${filled} ${filled === 1 ? 'field' : 'fields'} filled on this step` : '';
  panel.counts.hidden = !filled;
  panel.list.replaceChildren(...(missing || []).slice(0, 8).map(label => {
    const item = document.createElement('li');
    item.textContent = label;
    return item;
  }));
  panel.list.hidden = !missing?.length;
  panel.resume.disabled = busy;
  panel.resume.textContent = awaitingStart ? 'Start preparation' : 'Continue';
  panel.pause.disabled = paused;
  panel.afriwork.hidden = !openAfriwork;
  panel.afriwork.disabled = busy;
  panel.back.hidden = !dashboard;
  if (dashboard) panel.back.href = dashboard;
  return true;
}
