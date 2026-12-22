import { describe, expect, it } from 'vitest';
import { cleanText, extractCvText, MAX_CV_TEXT, mimeTypeFor } from './cv-text';

/** A small valid one-page PDF whose page shows the given line. */
function tinyPdf(line: string): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 18 Tf 20 100 Td (${line}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('cv text', () => {
  it('maps extensions to types, case-insensitively', () => {
    expect(mimeTypeFor('My CV.PDF')).toBe('application/pdf');
    expect(mimeTypeFor('a.md')).toBe('text/markdown');
    expect(mimeTypeFor('a.exe')).toBeNull();
    expect(mimeTypeFor('noext')).toBeNull();
  });

  it('reads txt and md as UTF-8, and flags an empty one', async () => {
    expect(await extractCvText('cv.txt', Buffer.from('Ünï Dev\r\nline two\n'))).toEqual({ text: 'Ünï Dev\nline two', textStatus: 'read' });
    expect((await extractCvText('cv.md', Buffer.from('# Me'))).textStatus).toBe('read');
    expect((await extractCvText('cv.txt', Buffer.from('  \n '))).textStatus).toBe('no_text');
  });

  it('caps the text length', async () => {
    const r = await extractCvText('cv.txt', Buffer.from('a'.repeat(MAX_CV_TEXT + 500)));
    expect(r.text).toHaveLength(MAX_CV_TEXT);
    expect(cleanText('x'.repeat(MAX_CV_TEXT + 1))).toHaveLength(MAX_CV_TEXT);
  });

  it('reads the text of a PDF', async () => {
    const r = await extractCvText('cv.pdf', tinyPdf('Hello CV'));
    expect(r.textStatus).toBe('read');
    expect(r.text).toContain('Hello CV');
  });

  it('gives no_text for a PDF without text and for an invalid one, without throwing', async () => {
    expect(await extractCvText('cv.pdf', tinyPdf(''))).toEqual({ text: '', textStatus: 'no_text' });
    expect(await extractCvText('cv.pdf', Buffer.from('not a pdf at all'))).toEqual({ text: '', textStatus: 'no_text' });
  });

  it('marks other formats as unsupported', async () => {
    expect(await extractCvText('cv.docx', Buffer.from('PK'))).toEqual({ text: '', textStatus: 'unsupported' });
  });
});
