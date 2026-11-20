import { describe, expect, it } from 'vitest';
import { mainText } from './detail-page';

describe('mainText', () => {
  it('keeps the article text and drops navigation, scripts and footers', () => {
    const html = '<html><head><script>x()</script></head><body><nav>Home Jobs</nav><article><h1>Backend Developer</h1><p>Build APIs.</p></article><footer>© Site</footer></body></html>';
    expect(mainText(html)).toBe('Backend Developer\nBuild APIs.');
  });
});
