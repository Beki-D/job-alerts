import { guidedPage } from './guided-page.js';
import { showCompanion } from './companion.js';
import { inspectApplicationRoute } from './application-route.js';
import { sitePermission } from './site-access.js';
import { AFRIWORK_ORIGIN, probeTelegram, TELEGRAM_ORIGIN } from './telegram-mini-app.js';

const running = new Set();
const halted = new Set();
const pausing = new Set();
const opening = new Set();
const miniAppProbes = new Map();
let registerFrameScript;
const accessPage = chrome.runtime.getURL('access.html');
const popupPage = chrome.runtime.getURL('popup.html');
const keyFor = tabId => `preparation-${tabId}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const guidance = {
  required_fields: 'Complete the required fields shown on the form, then continue.',
  navigation_manual: 'Review this page and click the appropriate Next button yourself, then continue here.',
  final_review: 'The form is ready for your review. Submit it yourself and then mark it applied in Job Alerts.',
  sign_in: 'Sign in in this tab, open the application form, then continue.',
  no_form: 'Open the application form, or complete this page directly, then continue.',
  ambiguous_form: 'Several forms are visible. Open the specific application form or complete this page yourself.',
  page_not_ready: 'Wait for the form to load, then continue.',
  different_site: 'The tab opened another site. Open Quick Apply there to continue.',
  unconfirmed_navigation: 'Next may have run. Inspect the page before continuing. The same step will not be clicked again.',
  selection_changed: 'The page changed during filling. Inspect it, then continue.',
  step_limit: 'The last step was saved. Check the page and continue to prepare more steps.',
  browser_error: 'The browser step stopped. Review the form before continuing.',
  recovery_check: 'Check the current page and move to the next step yourself if needed before continuing.',
  cv_manual: 'Attach your CV using the form, then continue.',
  paused: 'Preparation paused. Review the form, then continue when ready.',
  google_continue: 'Use Next in Google Forms, then choose Continue here.',
  select_form: 'Open the application form for this job, then choose Continue. If the employer form is already here, use Prepare this form in the extension.',
  choose_apply_link: 'Choose the correct Apply link on this posting, then continue from the employer’s form.',
  route_not_found: 'No clear Apply link was found. Open the employer’s application form, then continue from the extension.',
  form_link_changed: 'The application form is on another site. Open it and connect the extension there to continue.',
  submission_confirmation: 'This site shows a submission confirmation. Return to Job Alerts to mark the application applied.',
  telegram_sign_in: 'Sign in to Telegram Web here, then choose Continue. Quick Apply will use that session.',
  open_mini_app: 'Open Afriwork from Telegram, then choose Continue in this tab.',
  select_mini_app_job: 'Open the exact job shown above in Afriwork, then choose Continue.',
  open_mini_app_form: 'Use the job’s ordinary Apply button or employer link in Afriwork, then choose Continue.',
};

async function post(session, path, body) {
  const response = await fetch(`${session.base}/api/quick-apply/${path}`, {
    method: 'POST', credentials: 'omit', redirect: 'error',
    headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'The Job Alerts preparation could not continue.');
  return result;
}

async function inject(tabId, func, payload, documentId) {
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
  const [injection] = await chrome.scripting.executeScript({ target, func, args: [payload] });
  if (!injection?.result) throw new Error('The browser did not return a page result.');
  return injection.result;
}

function formScope(address) {
  const url = new URL(address);
  return url.origin === 'https://docs.google.com'
    ? /^\/forms\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)\/(?:viewform|formResponse)\/?$/.exec(url.pathname)?.[1]
    : undefined;
}

async function selected(tabId, origin, scope) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url?.startsWith('https://')) throw new Error('Open the HTTPS application form in this tab.');
  if ((origin && new URL(tab.url).origin !== origin) || (scope && formScope(tab.url) !== scope)) return null;
  return tab;
}

async function waitForAdvance(tabId, getPage, previousKey) {
  const until = Date.now() + 9_000;
  let last = '';
  while (Date.now() < until) {
    await sleep(350);
    const tab = await getPage();
    if (!tab) return { reason: 'different_site' };
    if (tab.status !== 'complete') continue;
    const observed = await inject(tabId, guidedPage, { destination: tab.url, frameOrigin: tab.frameOrigin, intent: 'observe' }, tab.documentId).catch(() => null);
    const key = observed?.key;
    if (!key || key === previousKey) { last = ''; continue; }
    if (key === last) return { destination: tab.url };
    last = key;
  }
  return { reason: 'unconfirmed_navigation' };
}

const saved = async tabId => (await chrome.storage.session.get(keyFor(tabId)))[keyFor(tabId)];
const save = (tabId, session) => chrome.storage.session.set({ [keyFor(tabId)]: session });
const badge = (tabId, text) => chrome.action.setBadgeText({ tabId, text }).catch(() => {});
const routePatterns = (destination, miniApp) => miniApp && new URL(destination).origin === TELEGRAM_ORIGIN
  ? [sitePermission(TELEGRAM_ORIGIN), sitePermission(AFRIWORK_ORIGIN)] : [sitePermission(destination)];
const remembered = async (destination, miniApp) => chrome.permissions.contains({ origins: routePatterns(destination, miniApp) });

async function telegramDestination(tabId, destination) {
  const { windowId } = await chrome.tabs.get(tabId);
  const tabs = await chrome.tabs.query({ windowId, url: `${TELEGRAM_ORIGIN}/*` });
  const selected = tabs.filter(tab => tab.id !== tabId && tab.url && /^\/(?:a|k)(?:\/|$)/.test(new URL(tab.url).pathname))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  if (!selected) return destination;
  const existing = new URL(selected.url);
  const target = new URL(destination);
  target.pathname = existing.pathname.startsWith('/k') ? '/k/' : '/a/';
  const account = existing.searchParams.get('account');
  if (account && /^[1-9]\d?$/.test(account)) target.searchParams.set('account', account);
  return target.href;
}

function enableMiniAppFrames() {
  if (!registerFrameScript) {
    const id = 'afriwork-telegram-frame';
    registerFrameScript = chrome.scripting.getRegisteredContentScripts({ ids: [id] }).then(scripts => {
      if (scripts.length) return;
      return chrome.scripting.registerContentScripts([{ id, matches: [`${AFRIWORK_ORIGIN}/*`], js: ['mini-app-frame.js'],
        runAt: 'document_start', allFrames: true, persistAcrossSessions: false }]);
    }).finally(() => { registerFrameScript = undefined; });
  }
  return registerFrameScript;
}

async function observeMiniApp(tabId) {
  const challenge = crypto.randomUUID();
  let deliver;
  const frame = new Promise(resolve => { deliver = resolve; });
  miniAppProbes.set(tabId, { challenge, deliver });
  try {
    const status = await inject(tabId, probeTelegram, { origin: AFRIWORK_ORIGIN, challenge });
    if (status !== 'found') return { status };
    const documentId = await Promise.race([frame, sleep(650).then(() => null)]);
    return { status, documentId };
  } finally {
    if (miniAppProbes.get(tabId)?.challenge === challenge) miniAppProbes.delete(tabId);
  }
}

function dashboardOrigin(sender) {
  if (!sender.url || sender.frameId !== 0 || !sender.tab) return null;
  try {
    const base = new URL(sender.url);
    return base.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(base.hostname) && base.origin === sender.origin ? base.origin : null;
  } catch { return null; }
}

async function launchFromDashboard(base, code) {
  if (!base || typeof code !== 'string' || !/^[\w-]{32}$/.test(code)) return { error: 'Open Quick Apply from Job Alerts.' };
  const launch = await post({ base, token: code }, 'connect', {});
  const start = new URL(launch.destination);
  if (start.protocol !== 'https:' || start.origin !== launch.origin) throw new Error('The suggested application address changed. Try again from Job Alerts.');
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  try {
    const session = {
      base, token: launch.token, origin: launch.origin, scope: formScope(start.href) ?? null, routed: true,
      application: launch.application, applicationId: launch.applicationId, jobTitle: launch.jobTitle, company: launch.company, expected: start.href,
      ...(launch.miniApp && launch.miniApp.origin === AFRIWORK_ORIGIN && start.origin === TELEGRAM_ORIGIN ? { miniApp: true } : {}),
    };
    return await openRoute(tab.id, session, start.href, { activate: true });
  } catch (error) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
}

const moved = (session, url) => new URL(url).origin !== session.origin || (session.scope && formScope(url) !== session.scope);

async function connectSite(session, destination, automatic = false) {
  if (!moved(session, destination)) return session;
  const { origin } = await post(session, 'session/route', { kind: 'connect', from: session.origin, destination, automatic });
  return { ...session, origin, scope: formScope(destination) ?? null, confirmed: null, reviewed: false };
}

async function navigateRoute(tabId, session, destination, automatic, active, followingLink = false) {
  // For remembered sites the worker can verify the destination before running. A temporary grant
  // starts only when the user invokes the extension on the actual site.
  const telegram = session.miniApp && new URL(destination).origin === TELEGRAM_ORIGIN;
  if (telegram) {
    await enableMiniAppFrames();
    destination = await telegramDestination(tabId, destination);
  }
  const next = automatic ? await connectSite(session, destination, followingLink) : session;
  const message = automatic ? 'Opening the application page…' : 'Open Quick Apply from the toolbar to start on this tab.';
  const autoStartUntil = automatic ? Date.now() + 20_000 : null;
  await save(tabId, { ...next, expected: destination, pendingAccess: null, autoStartUntil, awaitingStart: !automatic,
    canSelectForm: false, message });
  await badge(tabId, automatic ? '' : 'GO');
  await chrome.tabs.update(tabId, { url: destination, ...(active ? { active: true } : {}) });
  if (autoStartUntil) void waitForAutomaticStart(tabId, autoStartUntil).catch(() => {});
  return { opened: true, mode: automatic ? 'preparing' : 'tab', message };
}

async function openRoute(tabId, session, destination, { activate = false, followingLink = false } = {}) {
  if (await remembered(destination, session.miniApp)) return navigateRoute(tabId, session, destination, true, activate, followingLink);
  const message = 'Choose site access in the browser tab to continue.';
  await save(tabId, { ...session, pendingAccess: destination, autoStartUntil: null, awaitingStart: false, message });
  await badge(tabId, '');
  await chrome.tabs.update(tabId, { url: accessPage, ...(activate ? { active: true } : {}) });
  return { opened: true, mode: 'approval', message };
}

async function accessChoice(tabId, mode) {
  if (opening.has(tabId) || !['remember', 'temporary'].includes(mode)) return {};
  opening.add(tabId);
  try {
    const session = await saved(tabId);
    if (!session?.pendingAccess) throw new Error('This application is no longer waiting for site access.');
    const destination = session.pendingAccess;
    const automatic = mode === 'remember';
    if (session.miniApp && !automatic) throw new Error('Quick Apply needs access to Telegram Web and the Afriwork frame.');
    if (automatic && !await remembered(destination, session.miniApp)) throw new Error('Approve the listed sites to continue.');
    await navigateRoute(tabId, session, destination, automatic, false);
    return { started: true };
  } finally {
    opening.delete(tabId);
  }
}

async function waitForDocument(tabId, previous) {
  for (let attempt = 0; attempt < 30; attempt++) {
    await sleep(300);
    try {
      const tab = await selected(tabId);
      if (tab.url !== previous && tab.status === 'complete') return tab;
    } catch { /* New origins require a fresh browser toolbar activation. */ }
  }
  return null;
}

async function findForm(tabId, session, tab, force, automatic) {
  for (let hops = 0; hops < 4; hops++) {
    if (halted.has(tabId)) return { message: guidance.paused };
    if (moved(session, tab.url)) return { message: guidance.form_link_changed };
    if (tab.status !== 'complete') return { message: guidance.page_not_ready };
    const route = await inject(tabId, inspectApplicationRoute, { destination: tab.url, jobTitle: session.jobTitle,
      trusted: tab.url === session.expected || session.confirmed === tab.url || (session.scope && formScope(tab.url) === session.scope), force, reviewed: session.reviewed });
    if (halted.has(tabId)) return { message: guidance.paused };
    if (route.kind === 'form') {
      await checkpoint(tabId, { confirmed: tab.url, awaitingStart: false });
      return { tab };
    }
    if (route.kind === 'changed') return { message: guidance.selection_changed };
    if (route.kind === 'confirmation') {
      await post(session, 'session/route', { kind: 'checkpoint', from: tab.url, reason: 'submission_confirmation', automatic });
      return { message: guidance.submission_confirmation };
    }
    if (route.kind === 'blocked') {
      await post(session, 'session/route', { kind: 'checkpoint', from: tab.url, reason: route.reason, automatic });
      await checkpoint(tabId, { canSelectForm: route.reason === 'select_form', awaitingStart: false });
      return { message: guidance[route.reason] };
    }
    const crossSite = new URL(route.destination).origin !== session.origin;
    const siteHops = session.siteHops ?? 0;
    if (hops === 3 || (crossSite && siteHops >= 4)) return { message: 'Open the correct employer form in this tab, then continue.' };
    const response = await post(session, 'session/route', { kind: 'link', from: tab.url, destination: route.destination, automatic });
    if (halted.has(tabId)) return { message: guidance.paused };
    if (response.crossSite) {
      const current = await saved(tabId);
      if (!current || halted.has(tabId)) return {};
      return openRoute(tabId, { ...current, siteHops: siteHops + 1 }, route.destination, { followingLink: automatic });
    }
    const previous = tab.url;
    session.expected = route.destination;
    await checkpoint(tabId, { expected: route.destination, message: 'Following the Apply link…' });
    if (halted.has(tabId)) return { message: guidance.paused };
    await chrome.tabs.update(tabId, { url: route.destination });
    tab = await waitForDocument(tabId, previous);
    if (!tab) return { message: 'Check the page that opened, then continue from the extension.' };
  }
  return { message: guidance.route_not_found };
}

async function show(tabId) {
  const session = await saved(tabId);
  if (!session) return;
  const origin = session.miniApp ? TELEGRAM_ORIGIN : session.origin;
  if (!await selected(tabId, origin, session.scope)) return;
  const { application, message, filled, missing, applicationId, base, awaitingStart } = session;
  const paused = halted.has(tabId) || session.paused === true;
  await inject(tabId, showCompanion, { origin, application, message, filled, missing, busy: running.has(tabId) || pausing.has(tabId), paused,
    dashboard: applicationId ? `${base}/#applications/${applicationId}?focus=browser` : null, awaitingStart,
    openAfriwork: session.miniApp && session.waitingForMiniApp && !session.telegramLogin });
}

async function checkpoint(tabId, data) {
  const session = await saved(tabId);
  if (!session) return;
  await save(tabId, { ...session, ...data });
  await show(tabId).catch(() => {});
}

async function pause(tabId) {
  const session = await saved(tabId);
  if (!session || pausing.has(tabId)) return {};
  const tab = await selected(tabId, session.miniApp ? TELEGRAM_ORIGIN : session.origin, session.scope);
  if (!tab) return { error: guidance.different_site };
  halted.add(tabId);
  pausing.add(tabId);
  try {
    const result = await post(session, 'session/pause', { destination: session.miniApp ? `${session.origin}/` : tab.url });
    const message = result.status === 'interrupted' ? guidance.recovery_check : guidance.paused;
    await checkpoint(tabId, { message, paused: true });
    return { message };
  } finally {
    pausing.delete(tabId);
    await show(tabId).catch(() => {});
  }
}

async function waitForMiniApp(tabId, waitMs) {
  const deadline = Date.now() + waitMs;
  let observed;
  do {
    if (halted.has(tabId) || !await selected(tabId, TELEGRAM_ORIGIN)) return { status: 'closed' };
    observed = await observeMiniApp(tabId);
    if (observed.documentId || observed.status === 'login' || observed.status === 'ambiguous') return observed;
    await sleep(550);
  } while (Date.now() < deadline);
  return observed;
}

async function miniAppCheckpoint(tabId, session, reason, automatic) {
  if (halted.has(tabId)) return {};
  await post(session, 'session/route', { kind: 'checkpoint', from: `${session.origin}/`, reason, automatic });
  await checkpoint(tabId, { waitingForMiniApp: reason === 'open_mini_app' || reason === 'telegram_sign_in', telegramLogin: reason === 'telegram_sign_in' });
  return { message: guidance[reason] };
}

async function runMiniApp(tabId, session, automatic) {
  if (!await selected(tabId, TELEGRAM_ORIGIN)) return { message: guidance.different_site };
  if (!await remembered(TELEGRAM_ORIGIN, true)) return { message: 'Allow Telegram Web and Afriwork access in Quick Apply to continue.' };
  await enableMiniAppFrames();
  await badge(tabId, '');
  await checkpoint(tabId, { message: 'Waiting for Telegram to open the Afriwork Mini App…', autoStartUntil: null,
    awaitingStart: false, paused: false, waitingForMiniApp: false, telegramLogin: false, filled: 0, missing: [] });
  const observed = await waitForMiniApp(tabId, automatic ? 20_000 : 7000);
  if (halted.has(tabId)) return {};
  if (!observed.documentId) {
    if (observed.status === 'closed') return { message: guidance.different_site };
    if (observed.status === 'ambiguous') return { message: 'Leave only the Afriwork window for this job open, then choose Continue.' };
    return miniAppCheckpoint(tabId, session, observed.status === 'login' ? 'telegram_sign_in' : 'open_mini_app', automatic);
  }

  const page = { url: `${AFRIWORK_ORIGIN}/`, frameOrigin: AFRIWORK_ORIGIN, documentId: observed.documentId, status: 'complete' };
  const inspect = (reviewed = false) => inject(tabId, inspectApplicationRoute, {
    jobTitle: session.jobTitle, company: session.company, frameOrigin: AFRIWORK_ORIGIN, reviewed,
  }, page.documentId);
  let route = await inspect(session.reviewed);
  for (let attempt = 0; attempt < 6 && !halted.has(tabId) && route.kind === 'blocked' && route.reason === 'select_mini_app_job'; attempt++) {
    await sleep(550);
    route = await inspect(session.reviewed);
  }
  if (halted.has(tabId)) return {};
  if (route.kind === 'changed') return { message: guidance.selection_changed };
  if (route.kind === 'blocked') return miniAppCheckpoint(tabId, session,
    route.reason === 'select_mini_app_job' || route.reason === 'sign_in' ? route.reason : 'open_mini_app_form', automatic);
  if (route.kind === 'confirmation') return miniAppCheckpoint(tabId, session, 'submission_confirmation', automatic);

  session = await connectSite(session, page.url, automatic);
  await checkpoint(tabId, { origin: session.origin, scope: session.scope, reviewed: session.reviewed, waitingForMiniApp: false });
  if (halted.has(tabId)) return {};
  if (route.kind === 'link') {
    await post(session, 'session/route', { kind: 'link', from: page.url, destination: route.destination, automatic });
    if (halted.has(tabId)) return {};
    const current = await saved(tabId);
    if (!current) return {};
    // The next tab document is the evidenced employer site. Telegram still owns its own session.
    return openRoute(tabId, { ...current, miniApp: false }, route.destination, { followingLink: automatic });
  }
  const getPage = async () => {
    if (!await selected(tabId, TELEGRAM_ORIGIN)) return null;
    const current = await observeMiniApp(tabId);
    return current.documentId === page.documentId ? page : null;
  };
  return fillForm(tabId, session, getPage, automatic);
}

async function run(tabId, selection, automatic) {
  let session = await saved(tabId);
  if (!session) throw new Error('Open this application from Job Alerts first.');
  if (session.miniApp) return runMiniApp(tabId, session, automatic);
  const tab = await selected(tabId);
  if (session.routed && moved(session, tab.url)) {
    if (selection !== 'connect' && !(session.awaitingStart && session.expected === tab.url)) return { message: guidance.form_link_changed };
    session = { ...await connectSite(session, tab.url), expected: tab.url };
    await save(tabId, session);
  }
  await badge(tabId, '');
  await checkpoint(tabId, { message: 'Checking this application form…', autoStartUntil: null, awaitingStart: false, paused: false, filled: 0, missing: [] });
  if (session.routed) {
    const outcome = await findForm(tabId, session, tab, selection === 'form', automatic);
    if (!outcome.tab) return outcome;
  }
  return fillForm(tabId, session, () => selected(tabId, session.origin, session.scope), automatic);
}

async function fillForm(tabId, session, getPage, automatic) {
  let lease;
  let uncertain = false;
  const report = details => post(session, 'session/event', { lease, ...details });
  try {
    for (let step = 0; step < 5; step++) {
      if (halted.has(tabId)) return {};
      const tab = await getPage();
      if (!tab) return { message: guidance.different_site };
      const payload = await post(session, 'session/begin', { destination: tab.url, automatic: automatic || step > 0 });
      lease = payload.lease;
      if (halted.has(tabId)) {
        await report({ kind: 'stop', reason: 'user_pause', uncertain: false }).catch(() => {});
        return {};
      }
      if (tab.status !== 'complete') {
        await report({ kind: 'stop', reason: 'page_not_ready', uncertain: false });
        return { message: guidance.page_not_ready };
      }
      uncertain = true;
      const output = await inject(tabId, guidedPage, { ...payload, frameOrigin: tab.frameOrigin, intent: 'fill', routed: session.routed && step === 0 }, tab.documentId);
      if (output.changed) {
        await report({ kind: 'stop', reason: 'selection_changed', uncertain: true });
        return { message: guidance.selection_changed };
      }
      let { result, reason } = output;
      if (result === 'next' && (!payload.allowAdvance || step === 4)) {
        result = 'blocked';
        reason = payload.allowAdvance ? 'step_limit' : 'recovery_check';
      }
      await report({ kind: 'filled', result, reason, filled: output.filled, missing: output.missing, cvAttached: output.cvAttached });
      uncertain = false;
      if (halted.has(tabId)) return {};
      await checkpoint(tabId, { message: guidance[reason] ?? 'Preparing the next step…', filled: output.filled.length,
        missing: output.missing, reviewed: reason === 'final_review', canSelectForm: false });
      if (result !== 'next') return { message: guidance[reason] };
      if (halted.has(tabId)) return {};
      await report({ kind: 'advance', stepKey: output.key });
      if (halted.has(tabId)) return {};
      uncertain = true;
      const advance = await inject(tabId, guidedPage, { destination: tab.url, frameOrigin: tab.frameOrigin, intent: 'advance', stepKey: output.key, routed: session.routed && step === 0 }, tab.documentId);
      if (!advance.clicked) {
        await report({ kind: 'stop', reason: 'selection_changed', uncertain: false });
        return { message: guidance.selection_changed };
      }
      const arrived = await waitForAdvance(tabId, getPage, output.key);
      if (!arrived.destination) {
        await report({ kind: 'stop', reason: arrived.reason, uncertain: true });
        return { message: guidance[arrived.reason] };
      }
      await report({ kind: 'arrived', destination: arrived.destination });
      lease = undefined;
      uncertain = false;
    }
  } catch (error) {
    if (lease) await report({ kind: 'stop', reason: 'browser_error', uncertain }).catch(() => {});
    if (halted.has(tabId)) return {};
    throw error;
  }
  return { message: guidance.step_limit };
}

async function dispatch(message, sender) {
  if (message.action === 'dashboard-launch') return launchFromDashboard(dashboardOrigin(sender), message.code);
  if (message.action === 'dashboard-ping') return { connected: Boolean(dashboardOrigin(sender)) };
  if (message.action === 'afriwork-document' || message.action === 'afriwork-opened') {
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId) || !(sender.frameId > 0) || sender.origin !== AFRIWORK_ORIGIN || !sender.documentId) return {};
    if (message.action === 'afriwork-document') {
      const probe = miniAppProbes.get(tabId);
      if (probe?.challenge === message.challenge) probe.deliver(sender.documentId);
    } else {
      const session = await saved(tabId);
      if (session?.miniApp && session.waitingForMiniApp && !session.paused && !running.has(tabId)) {
        void runPreparation(tabId, undefined, true).catch(() => {});
      }
    }
    return {};
  }
  if (message.action === 'access-state' || message.action === 'access-choice') {
    if (!Number.isInteger(sender.tab?.id) || sender.frameId !== 0 || sender.url !== accessPage) return {};
    if (message.action === 'access-choice') return accessChoice(sender.tab.id, message.mode);
    const session = await saved(sender.tab.id);
    if (!session?.pendingAccess) return {};
    return { host: new URL(session.pendingAccess).hostname, patterns: routePatterns(session.pendingAccess, session.miniApp), application: session.application,
      miniApp: session.miniApp === true,
      dashboard: `${session.base}/#applications/${session.applicationId}?focus=browser` };
  }
  if (['companion-continue', 'companion-pause', 'companion-open-afriwork'].includes(message.action)) {
    if (!Number.isInteger(sender.tab?.id) || sender.frameId !== 0) return {};
    const session = await saved(sender.tab.id);
    if (!session || sender.origin !== (session.miniApp ? TELEGRAM_ORIGIN : session.origin)) return {};
    if (message.action === 'companion-pause') return pause(sender.tab.id);
    if (message.action === 'companion-open-afriwork') {
      if (!session.miniApp || !session.waitingForMiniApp || session.telegramLogin || running.has(sender.tab.id)) return {};
      const tab = await selected(sender.tab.id, TELEGRAM_ORIGIN);
      if (!tab) return {};
      const destination = new URL(tab.url);
      destination.hash = `?${new URLSearchParams({ tgaddr: 'tg://resolve?domain=afriworkapplicantbot&appname=applicantapp' })}`;
      await chrome.tabs.update(sender.tab.id, { url: destination.href });
      await chrome.tabs.reload(sender.tab.id);
      return { message: 'Select this job in the Afriwork Applicant Mini App.' };
    }
    message = { action: 'run', tabId: sender.tab.id };
  } else if (sender.url !== popupPage) {
    return {};
  }
  if (!Number.isInteger(message.tabId)) return {};
  if (message.action === 'state') {
    const session = await saved(message.tabId);
    const tab = session?.routed ? await selected(message.tabId).catch(() => null) : null;
    const connectHost = tab && !session.miniApp && moved(session, tab.url) ? new URL(tab.url).hostname : null;
    let rememberPattern;
    if (tab && session.routed && !session.miniApp) {
      try {
        if (!await remembered(tab.url)) rememberPattern = sitePermission(tab.url);
      } catch { /* A restricted browser page has no site permission option. */ }
    }
    return { active: Boolean(session), running: running.has(message.tabId), message: session?.message, application: session?.application,
      startOnToolbar: Boolean(tab && session?.awaitingStart && (!connectHost || session.expected === tab.url)),
      canContinue: Boolean(tab), connectHost, rememberPattern, canSelectForm: !connectHost && Boolean(session?.canSelectForm) };
  }
  if (message.action === 'remember-current-site') {
    if (running.has(message.tabId)) return {};
    const session = await saved(message.tabId);
    if (!session?.routed) return {};
    const tab = await selected(message.tabId);
    if (!await remembered(tab.url)) return { error: 'Approve browser access to remember this site.' };
    return runPreparation(message.tabId, 'connect');
  }
  if (message.action === 'run') return runPreparation(message.tabId, message.selection);
  return {};
}

async function runPreparation(tabId, selection, automatic = false) {
  if (running.has(tabId) || pausing.has(tabId)) return { error: 'A step is already running or pausing in this tab.' };
  halted.delete(tabId);
  running.add(tabId);
  try {
    const result = await run(tabId, selection, automatic);
    if (result.message && !halted.has(tabId)) await checkpoint(tabId, { message: result.message });
    return result;
  } catch (error) {
    if (!halted.has(tabId)) await checkpoint(tabId, { message: error.message });
    return { error: error.message };
  } finally {
    running.delete(tabId);
    void browserReady(tabId).catch(() => {});
  }
}

async function waitForAutomaticStart(tabId, deadline) {
  while ((await saved(tabId))?.autoStartUntil === deadline) {
    await browserReady(tabId);
    if (Date.now() >= deadline) return;
    await sleep(400);
  }
}

async function browserReady(tabId) {
  if (running.has(tabId) || pausing.has(tabId)) return;
  const session = await saved(tabId);
  if (!session || session.pendingAccess) return;
  if (!session.autoStartUntil) {
    await show(tabId).catch(() => {});
    return;
  }
  if (Date.now() >= session.autoStartUntil) {
    const current = await saved(tabId);
    if (!running.has(tabId) && current?.autoStartUntil === session.autoStartUntil) {
      await save(tabId, { ...current, autoStartUntil: null, awaitingStart: true, message: 'Open Quick Apply from the toolbar once the application page loads.' });
      await badge(tabId, 'GO');
    }
    return;
  }
  const tab = await chrome.tabs.get(tabId);
  // A new tab can report its initial blank document as complete while Chrome is still opening the route.
  if (tab.status !== 'complete') return;
  const correctSite = tab.url?.startsWith('https://') && (session.miniApp ? new URL(tab.url).origin === TELEGRAM_ORIGIN : !moved(session, tab.url));
  if (correctSite && await remembered(tab.url, session.miniApp).catch(() => false)) {
    const current = await saved(tabId);
    if (!running.has(tabId) && current?.autoStartUntil === session.autoStartUntil) await runPreparation(tabId, undefined, true);
  }
}

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id) return false;
  void dispatch(message, sender).then(answer, error => answer({ error: error.message }));
  return true;
});
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status === 'complete') void browserReady(tabId).catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  halted.delete(tabId);
  miniAppProbes.delete(tabId);
  void chrome.storage.session.remove(keyFor(tabId));
});
