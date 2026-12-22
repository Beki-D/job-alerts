/** How to apply when a post gives no link: the e-mail addresses and Telegram usernames it names. */
export interface ApplyContacts {
  emails: string[];
  telegram: string[];
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const MENTION = /(?:^|[^\w@/.])@([A-Za-z][A-Za-z0-9_]{4,31})\b/g;
const TME = /\bt\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\b(?!\/\d)/g;

/**
 * Contacts in the posts' text, without the channels' own usernames (`exclude`), bots that are the
 * channel's sharing tools, or addresses cut off mid-way. At most three of each, in order of appearance.
 */
export function applyContacts(texts: string[], exclude: string[] = []): ApplyContacts {
  const skip = new Set(exclude.map((h) => h.toLowerCase()));
  const emails = new Set<string>();
  const telegram = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(EMAIL)) emails.add(m[0].replace(/\.$/, '').toLowerCase());
    const withoutEmails = text.replace(EMAIL, ' ');
    for (const re of [MENTION, TME]) {
      for (const m of withoutEmails.matchAll(re)) {
        const name = m[1]!;
        if (!skip.has(name.toLowerCase()) && !/^(joinchat|share|addstickers|proxy|s|c)$/i.test(name)) telegram.add(name);
      }
    }
  }
  return { emails: [...emails].slice(0, 3), telegram: [...telegram].slice(0, 3) };
}
