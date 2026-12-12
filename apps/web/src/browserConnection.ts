type LaunchMode = 'approval' | 'preparing' | 'tab';
type BrowserReply = { connected?: boolean; opened?: boolean; mode?: LaunchMode; error?: string };

/** Requests only reach the extension bridge in the current local dashboard. */
function browserRequest(type: string, responseType: string, timeoutMs: number, data: { code?: string } = {}): Promise<BrowserReply | undefined> {
  return new Promise(resolve => {
    const requestId = crypto.randomUUID();
    const listener = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window || event.data?.type !== responseType
        || event.data.requestId !== requestId) return;
      cleanup();
      resolve(event.data.result);
    };
    const timeout = window.setTimeout(() => {
      cleanup();
      resolve(undefined);
    }, timeoutMs);
    const cleanup = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('message', listener);
    };
    window.addEventListener('message', listener);
    window.postMessage({ type, requestId, ...data }, window.location.origin);
  });
}

export async function isQuickApplyConnected(): Promise<boolean> {
  const reply = await browserRequest('job-alerts:check-extension', 'job-alerts:extension-status', 1500);
  return reply?.connected === true;
}

export async function openApplicationInBrowser(code: string): Promise<LaunchMode> {
  const reply = await browserRequest('job-alerts:open-application', 'job-alerts:application-opened', 13000, { code });
  if (!reply) throw new Error('Quick Apply did not respond. Reload the extension and refresh Job Alerts.');
  if (reply.opened !== true) throw new Error(reply.error ?? 'The extension could not open this application. Try again.');
  return reply.mode ?? 'preparing';
}
