// The only page-facing channel is scoped to the local dashboard. The token goes to the worker.
window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const { type, requestId, code } = event.data ?? {};
  const launch = type === 'job-alerts:open-application';
  if (!launch && type !== 'job-alerts:check-extension') return;
  if (typeof requestId !== 'string' || !/^[\w-]{36}$/.test(requestId)) return;
  if (launch && (typeof code !== 'string' || !/^[\w-]{32}$/.test(code))) return;
  let result;
  try {
    result = await chrome.runtime.sendMessage(launch ? { action: 'dashboard-launch', code } : { action: 'dashboard-ping' });
  } catch {
    result = { error: 'Reload the Quick Apply extension and refresh Job Alerts.' };
  }
  window.postMessage({ type: launch ? 'job-alerts:application-opened' : 'job-alerts:extension-status', requestId, result }, location.origin);
});
