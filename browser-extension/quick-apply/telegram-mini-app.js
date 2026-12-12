export const TELEGRAM_ORIGIN = 'https://web.telegram.org';
export const AFRIWORK_ORIGIN = 'https://miniapp.afriworket.com';

/** Probe Telegram's visible window and address only a visible, supported Mini App frame. */
export function probeTelegram({ origin, challenge }) {
  if (location.origin !== 'https://web.telegram.org' || window !== window.top) return 'closed';
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible'
    && !element.closest('[hidden],[aria-hidden="true"],[inert]');
  const frames = [...document.querySelectorAll('iframe[src]')].filter(frame => {
    if (!visible(frame)) return false;
    const rect = frame.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 100 || rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight) return false;
    try { return new URL(frame.getAttribute('src'), location.href).origin === origin; } catch { return false; }
  });
  if (frames.length === 1) {
    frames[0].contentWindow?.postMessage({ type: 'job-alerts:afriwork-inspect', challenge }, origin);
    return 'found';
  }
  if (frames.length > 1) return 'ambiguous';
  const login = [...document.querySelectorAll('#auth-pages, .Auth, .auth-pages, .auth-form, [autocomplete="one-time-code"]')].some(visible)
    || [...document.querySelectorAll('h1,h2')].some(heading => visible(heading) && /^(?:log in to telegram|sign in to telegram|log in by qr code|your phone number)$/i.test(heading.textContent.trim()));
  return login ? 'login' : 'waiting';
}
