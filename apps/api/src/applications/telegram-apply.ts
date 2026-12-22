const AFRIWORK_BOT = 'afriworkapplicantbot';
const TELEGRAM_HOST = /^(?:www\.)?(?:t\.me|telegram\.me)$/i;
const START_PARAM = /^[\w-]{1,128}$/;

export const TELEGRAM_WEB_ORIGIN = 'https://web.telegram.org';
export const AFRIWORK_APP_ORIGIN = 'https://miniapp.afriworket.com';

/** Translate only sourced Afriwork launch or post links into Telegram's normal client navigation. */
export function afriworkLaunch(value: string): { deepLink: string; exact: boolean } | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !TELEGRAM_HOST.test(url.hostname) || url.username || url.password || url.port) return null;
    const [name, suffix, extra] = url.pathname.split('/').filter(Boolean);
    if (extra || !name) return null;
    const bot = name.toLowerCase();
    const params = new URLSearchParams({ domain: bot });
    if (bot === 'freelance_ethio' && suffix && /^\d+$/.test(suffix)) {
      params.set('post', suffix);
      return { deepLink: `tg://resolve?${params}`, exact: false };
    }
    if (bot !== AFRIWORK_BOT || (suffix && !/^[a-z][\w-]{1,63}$/i.test(suffix))) return null;
    const kinds = ['start', 'startapp'].filter(key => url.searchParams.has(key));
    if (kinds.length > 1) return null;
    const [kind] = kinds;
    const startParam = kind ? url.searchParams.get(kind) : null;
    if (kind && (url.searchParams.getAll(kind).length !== 1 || (startParam && !START_PARAM.test(startParam)))) return null;
    if (suffix && kind === 'start') return null;
    if (suffix) params.set('appname', suffix);
    if (kind && (startParam || kind === 'startapp')) params.set(kind, startParam ?? '');
    return { deepLink: `tg://resolve?${params}`, exact: Boolean(startParam) };
  } catch { return null; }
}
