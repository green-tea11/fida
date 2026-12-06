import { describe, expect, it } from 'vitest';
import { chunkText, normalizeText } from '../../src/rag/chunk';
import { detectFormat, extractDocumentText } from '../../src/rag/extract';
import { reciprocalRankFusion, RRF_K } from '../../src/rag/fusion';
import { blobToVector, cosine, normalize, topK, vectorToBlob } from '../../src/rag/vector';
import { buildFtsQuery } from '../../src/util/fts';

/** A one-page PDF with the text «Hello PDF world», assembled with correct xref offsets. */
function tinyPdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length 44 >>\nstream\nBT /F1 18 Tf 20 80 Td (Hello PDF world) Tj ET\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

describe('chunkText', () => {
  it('normalizes whitespace, BOM and line endings', () => {
    expect(normalizeText('﻿  a \t b\r\n\r\n\r\n\r\nc  ')).toBe('a b\n\nc');
  });

  it('keeps short text as one chunk and returns nothing for empty text', () => {
    expect(chunkText('Короткий текст.')).toEqual(['Короткий текст.']);
    expect(chunkText('   ')).toEqual([]);
  });

  it('splits long text into overlapping chunks within the size limit', () => {
    const sentence = 'Это предложение про аренду помещения и оплату. ';
    const text = Array.from({ length: 6 }, (_, p) => `Абзац ${p + 1}. ${sentence.repeat(8)}`).join('\n\n');
    const chunks = chunkText(text, { size: 400, overlap: 80 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(400);
    const first = chunks[0]!;
    const second = chunks[1]!;
    const shared = first.slice(-40).split(' ').slice(1).join(' ');
    expect(second.includes(shared.slice(0, 15))).toBe(true);
  });

  it('hard-splits text without sentence breaks at word boundaries', () => {
    const words = Array.from({ length: 300 }, (_, i) => `слово${i}`).join(' ');
    const chunks = chunkText(words, { size: 200, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(200);
      expect(chunk.startsWith('слово')).toBe(true);
    }
  });
});

describe('vectors and fusion', () => {
  it('round-trips float32 vectors through blobs', () => {
    const vector = Float32Array.from([0.5, -1.25, 3]);
    expect(Array.from(blobToVector(vectorToBlob(vector)))).toEqual([0.5, -1.25, 3]);
  });

  it('computes cosine similarity and normalization', () => {
    expect(cosine(Float32Array.from([1, 0]), Float32Array.from([1, 0]))).toBeCloseTo(1);
    expect(cosine(Float32Array.from([1, 0]), Float32Array.from([0, 1]))).toBeCloseTo(0);
    expect(cosine(Float32Array.from([1]), Float32Array.from([1, 2]))).toBe(0);
    expect(cosine(Float32Array.from([0, 0]), Float32Array.from([1, 2]))).toBe(0);
    const unit = normalize(Float32Array.from([3, 4]));
    expect(unit[0]).toBeCloseTo(0.6);
    expect(Array.from(normalize(Float32Array.from([0, 0])))).toEqual([0, 0]);
  });

  it('ranks candidates by cosine with topK', () => {
    const query = Float32Array.from([1, 0]);
    const ranked = topK(query, [
      { id: 1, vector: Float32Array.from([0, 1]) },
      { id: 2, vector: Float32Array.from([1, 0.1]) },
      { id: 3, vector: Float32Array.from([1, 1]) },
    ], 2);
    expect(ranked.map((item) => item.id)).toEqual([2, 3]);
  });

  it('fuses rankings with reciprocal rank fusion', () => {
    const fused = reciprocalRankFusion([[1, 2, 3], [3, 1, 4]]);
    expect(fused[0]!.id).toBe(1);
    expect(fused.map((entry) => entry.id).sort()).toEqual([1, 2, 3, 4]);
    expect(fused[0]!.score).toBeCloseTo(1 / (RRF_K + 1) + 1 / (RRF_K + 2));
    expect(reciprocalRankFusion([])).toEqual([]);
  });
});

describe('buildFtsQuery', () => {
  it('builds prefix queries with crude stemming and drops noise', () => {
    expect(buildFtsQuery('Договоры аренды и оплата')).toBe('"договор"* OR "аренд"* OR "оплат"*');
    expect(buildFtsQuery('!!! ?')).toBeNull();
    expect(buildFtsQuery('ИП 47')).toBe('"ип" OR "47"');
    expect(buildFtsQuery('план плана')).toBe('"план"*');
  });
});

describe('document extraction', () => {
  it('detects supported formats', () => {
    expect(detectFormat('a.pdf', '')).toBe('pdf');
    expect(detectFormat('a.docx', '')).toBe('docx');
    expect(detectFormat('a.htm', '')).toBe('html');
    expect(detectFormat('data', 'application/json')).toBe('text');
    expect(detectFormat('a.exe', 'application/octet-stream')).toBeNull();
  });

  it('extracts text from plain text, HTML and PDF', async () => {
    expect(await extractDocumentText(Buffer.from('Привет,\r\nмир'), 'a.txt', 'text/plain')).toBe('Привет,\nмир');
    const html = '<html><head><title>T</title><script>x()</script></head><body><p>Абзац&nbsp;один</p><p>Два</p></body></html>';
    expect(await extractDocumentText(Buffer.from(html), 'a.html', 'text/html')).toBe('T Абзац один\n\nДва');
    expect(await extractDocumentText(tinyPdf(), 'a.pdf', 'application/pdf')).toContain('Hello PDF world');
  });

  it('rejects unsupported or empty documents with Russian messages', async () => {
    await expect(extractDocumentText(Buffer.from('x'), 'a.exe', 'application/octet-stream')).rejects.toThrow(/формат/);
    await expect(extractDocumentText(Buffer.from('   '), 'a.txt', 'text/plain')).rejects.toThrow(/текст/i);
  });
});
