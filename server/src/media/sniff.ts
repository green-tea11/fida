/**
 * Проверка сигнатуры файла до запуска ffmpeg: он понимает и плейлисты (HLS, concat), которые
 * умеют читать локальные файлы и ходить по URL. Расширение берётся из имени и ничего не гарантирует.
 */
const ascii = (data: Buffer, start: number, length: number): string => data.toString('latin1', start, start + length);

const isIsoBmff = (data: Buffer): boolean => data.length >= 12 && ascii(data, 4, 4) === 'ftyp';
const isEbml = (data: Buffer): boolean => data.length >= 4 && data.readUInt32BE(0) === 0x1a45dfa3;
const isRiff = (data: Buffer, form: string): boolean => data.length >= 12 && ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, form.length) === form;

/** MP4, MOV, 3GP (ftyp), WebM/MKV (EBML), AVI. */
export function looksLikeVideo(data: Buffer): boolean {
  return isIsoBmff(data) || isEbml(data) || isRiff(data, 'AVI ');
}

/** Видео-контейнеры плюс WAV, Ogg, MP3 (ID3 или синхрослово), AAC ADTS, FLAC, CAF, AMR. */
export function looksLikeAudio(data: Buffer): boolean {
  if (looksLikeVideo(data) || isRiff(data, 'WAVE')) return true;
  if (data.length < 4) return false;
  const head = ascii(data, 0, 4);
  if (head === 'OggS' || head === 'fLaC' || head === 'caff' || head.startsWith('ID3')) return true;
  if (ascii(data, 0, 5) === '#!AMR') return true;
  return data[0] === 0xff && (data[1]! & 0xe0) === 0xe0; // MPEG/ADTS frame sync: 11 set bits
}

/** Только файлы и stdin: сетевые протоколы внутри плейлиста ffmpeg открывать не должен. */
export const FFMPEG_PROTOCOLS = ['-protocol_whitelist', 'file,pipe'] as const;
