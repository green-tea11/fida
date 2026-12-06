import path from 'node:path';
import mammoth from 'mammoth';
import { extractText as extractPdfText, getDocumentProxy } from 'unpdf';
import { htmlToText } from '../web/html';
import { normalizeText } from './chunk';
import { ExtractionError } from './extraction-error';
import { assertSafeZip } from './zip-guard';

export { ExtractionError } from './extraction-error';

/** Larger texts are refused: they would not fit the chunk cap and only burn memory and embeddings. */
export const MAX_TEXT_CHARS = 3_000_000;
export const MAX_PDF_PAGES = 1000;

export type DocumentFormat = 'pdf' | 'docx' | 'html' | 'text';

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.log', '.xml', '.yaml', '.yml', '.tsv']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Detects a supported document format from the file name and MIME type; null if unsupported. */
export function detectFormat(name: string, mime: string): DocumentFormat | null {
  const ext = path.extname(name).toLowerCase();
  const type = mime.toLowerCase();
  if (ext === '.pdf' || type === 'application/pdf') return 'pdf';
  if (ext === '.docx' || type === DOCX_MIME) return 'docx';
  if (HTML_EXTENSIONS.has(ext) || type === 'text/html') return 'html';
  if (TEXT_EXTENSIONS.has(ext) || type.startsWith('text/') || type === 'application/json') return 'text';
  return null;
}

async function pdfToText(buffer: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new ExtractionError(`В PDF больше ${MAX_PDF_PAGES} страниц — разделите его на части`);
  }
  const { text } = await extractPdfText(pdf, { mergePages: false });
  return text.join('\n\n');
}

async function docxToText(buffer: Buffer): Promise<string> {
  assertSafeZip(buffer);
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

/** Extracts readable text from a document; throws a Russian message on unsupported input. */
export async function extractDocumentText(buffer: Buffer, name: string, mime: string): Promise<string> {
  const format = detectFormat(name, mime);
  if (!format) throw new ExtractionError('Этот формат не поддерживается. Подходят PDF, DOCX, TXT, MD, CSV, JSON и HTML');
  const raw = await (async () => {
    switch (format) {
      case 'pdf':
        return pdfToText(buffer);
      case 'docx':
        return docxToText(buffer);
      case 'html':
        return htmlToText(buffer.toString('utf8'));
      default:
        return buffer.toString('utf8');
    }
  })();
  if (raw.length > MAX_TEXT_CHARS) {
    throw new ExtractionError('В документе слишком много текста (больше 3 млн символов) — разделите его на части');
  }
  const text = normalizeText(raw);
  if (!text) {
    throw new ExtractionError(
      format === 'pdf'
        ? 'В PDF нет текстового слоя (похоже на скан). Распознавание сканов пока не поддерживается'
        : 'В документе не найден текст',
    );
  }
  return text;
}
