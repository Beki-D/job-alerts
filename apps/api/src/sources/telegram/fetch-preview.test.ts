import { describe, expect, it } from 'vitest';
import { HostThrottle } from './fetch-preview';

describe('HostThrottle', () => {
  it('spaces requests to one host and not across hosts', async () => {
    let clock = 0;
    const slept: number[] = [];
    const t = new HostThrottle(3_000, async (ms) => { slept.push(ms); clock += ms; }, () => clock);
    await t.wait('t.me');
    await t.wait('t.me');
    await t.wait('other.test');
    await t.wait('t.me');
    expect(slept).toEqual([3_000, 3_000]);
  });
});
