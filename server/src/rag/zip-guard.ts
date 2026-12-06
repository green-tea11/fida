import { inflateRawSync } from 'node:zlib';
import { ExtractionError } from './extraction-error';

export const ZIP_LIMITS = {
  /** Sum of uncompressed sizes of all entries. */
  maxTotalBytes: 50 * 1024 * 1024,
  /** Uncompressed total ÷ archive size. Real DOCX files stay far below 20:1. */
  maxRatio: 100,
  maxEntries: 5000,
};

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

interface Entry {
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const broken = (): ExtractionError => new ExtractionError('Файл повреждён или это не документ Word (DOCX)');
const bomb = (): ExtractionError =>
  new ExtractionError('Архив документа подозрительно сильно сжат или слишком велик после распаковки — такой файл не обрабатывается');

function findEndOfDirectory(zip: Buffer): number {
  const stop = Math.max(0, zip.length - EOCD_MIN - MAX_COMMENT);
  for (let offset = zip.length - EOCD_MIN; offset >= stop; offset -= 1) {
    if (zip.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  throw broken();
}

/**
 * Reads every central-directory record between the directory start and the end record.
 * The declared count is only cross-checked, never trusted: JSZip (inside mammoth) walks all
 * consecutive records whatever the count says, so a record this check skipped would be unpacked
 * unchecked. The directory must also end exactly at the end record (no prepended or hidden bytes,
 * which JSZip would silently compensate for).
 */
function readEntries(zip: Buffer): Entry[] {
  const end = findEndOfDirectory(zip);
  const count = zip.readUInt16LE(end + 10);
  const directorySize = zip.readUInt32LE(end + 12);
  const directoryOffset = zip.readUInt32LE(end + 16);
  // ZIP64: never needed for a DOCX
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw bomb();
  if (count > ZIP_LIMITS.maxEntries) throw bomb();
  if (directoryOffset + directorySize !== end) throw broken();
  const entries: Entry[] = [];
  let offset = directoryOffset;
  while (offset < end) {
    if (offset + 46 > end || zip.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw broken();
    if (entries.length >= ZIP_LIMITS.maxEntries) throw bomb();
    entries.push({
      method: zip.readUInt16LE(offset + 10),
      compressedSize: zip.readUInt32LE(offset + 20),
      size: zip.readUInt32LE(offset + 24),
      localOffset: zip.readUInt32LE(offset + 42),
    });
    offset += 46 + zip.readUInt16LE(offset + 28) + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  if (offset !== end || entries.length !== count) throw broken();
  return entries;
}

/** Inflates one entry with a hard output cap, so a lying size field cannot blow up memory. */
function verifyEntry(zip: Buffer, entry: Entry): void {
  const local = entry.localOffset;
  if (local + 30 > zip.length || zip.readUInt32LE(local) !== LOCAL_SIGNATURE) throw broken();
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw broken();
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) throw bomb();
    return;
  }
  if (entry.method !== 8) throw broken();
  let inflated: Buffer;
  try {
    inflated = inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) });
  } catch (error) {
    throw error instanceof RangeError ? bomb() : broken();
  }
  if (inflated.length !== entry.size) throw bomb();
}

/**
 * Checks a ZIP container (DOCX) before a library unpacks it: reads the central directory,
 * rejects archives whose total uncompressed size or compression ratio is too high, then inflates
 * every entry with an output cap to make sure no entry is larger than it claims.
 */
export function assertSafeZip(zip: Buffer): void {
  if (zip.length < EOCD_MIN) throw broken();
  const entries = readEntries(zip);
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (total > ZIP_LIMITS.maxTotalBytes || total > zip.length * ZIP_LIMITS.maxRatio) throw bomb();
  for (const entry of entries) verifyEntry(zip, entry);
}
