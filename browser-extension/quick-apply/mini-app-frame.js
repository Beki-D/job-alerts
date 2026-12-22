// Telegram launches this document. The only return value is a browser frame identity supplied by Chrome.
if (window !== window.top && document.referrer.startsWith('https://web.telegram.org/')) {
  void chrome.runtime.sendMessage({ action: 'afriwork-opened' }).catch(() => {});
}

window.addEventListener('message', event => {
  if (window === window.top || event.source !== window.parent || event.origin !== 'https://web.telegram.org'
    || event.data?.type !== 'job-alerts:afriwork-inspect' || typeof event.data.challenge !== 'string'
    || !/^[\w-]{36}$/.test(event.data.challenge)) return;
  void chrome.runtime.sendMessage({ action: 'afriwork-document', challenge: event.data.challenge }).catch(() => {});
});
