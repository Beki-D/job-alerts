/** Reading text out of an uploaded CV. Plain text and PDF are read; other formats are kept as files only. */

export type TextStatus = 'read' | 'no_text' | 'unsupported' | 'edited';

/** Stored text is cut to this many characters. */
export const MAX_CV_TEXT = 60_000;

/** Only the first pages of a PDF are read. */
const MAX_PDF_PAGES = 20;

/** Allowed extensions (without the dot) and the type each is served as. */
export const CV_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  md: 'text/markdown',
};

/** Lower-case extension of a file name, or '' when it has none. */
export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/** The type a CV file is served as, or null when its extension is not allowed. */
export function mimeTypeFor(fileName: string): string | null {
  return CV_TYPES[extensionOf(fileName)] ?? null;
}

/** Trims, normalises line breaks and caps the length. */
export function cleanText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim().slice(0, MAX_CV_TEXT);
}

interface PdfTextItem {
  str?: string;
}
interface PdfPage {
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
  cleanup(): void;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
interface PdfTask {
  promise: Promise<PdfDocument>;
  destroy(): Promise<void>;
}
interface PdfJs {
  getDocument(options: Record<string, unknown>): PdfTask;
}

/** Reads the text of the first pages of a PDF; throws when the file is not a readable PDF. */
async function readPdf(data: Uint8Array): Promise<string> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs;
  // pdf.js takes ownership of the buffer it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(data), disableFontFace: true, useSystemFonts: false, verbosity: 0, useWorkerFetch: false });
  const parts: string[] = [];
  try {
    const doc = await task.promise;
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      parts.push(content.items.map((i) => i.str ?? '').join(' '));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return parts.join('\n\n');
}

/** Text of a CV file and how it was obtained. Never throws: unreadable files come back as 'no_text'. */
export async function extractCvText(fileName: string, data: Uint8Array): Promise<{ text: string; textStatus: TextStatus }> {
  const ext = extensionOf(fileName);
  if (ext === 'txt' || ext === 'md') {
    const text = cleanText(Buffer.from(data).toString('utf8'));
    return { text, textStatus: text ? 'read' : 'no_text' };
  }
  if (ext === 'pdf') {
    try {
      const text = cleanText((await readPdf(data)).replace(/[ \t]+/g, ' '));
      return { text, textStatus: text ? 'read' : 'no_text' };
    } catch {
      return { text: '', textStatus: 'no_text' };
    }
  }
  return { text: '', textStatus: 'unsupported' };
}
