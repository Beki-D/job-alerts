import { describe, expect, it } from 'vitest';
import { applyContacts } from './contacts';

describe('applyContacts', () => {
  it('finds e-mail addresses and Telegram usernames, not the channel itself', () => {
    const text = 'Send your CV to HR@Sample.com.et or @sample_hr.\nJoin us: @freelance_ethio https://t.me/freelance_ethio/123';
    expect(applyContacts([text], ['freelance_ethio'])).toEqual({ emails: ['hr@sample.com.et'], telegram: ['sample_hr'] });
  });

  it('does not read the part after @ in an e-mail as a username', () => {
    expect(applyContacts(['jobs@samplecompany.com']).telegram).toEqual([]);
  });

  it('reads t.me profile links but not post links', () => {
    expect(applyContacts(['Apply: t.me/sample_recruiter and see t.me/otherchan/55'])).toEqual({ emails: [], telegram: ['sample_recruiter'] });
  });

  it('keeps at most three of each', () => {
    const text = 'a1@x.com a2@x.com a3@x.com a4@x.com';
    expect(applyContacts([text]).emails).toHaveLength(3);
  });
});
