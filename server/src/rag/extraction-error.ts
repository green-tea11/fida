/** A document problem the user can act on: its Russian message is safe to store and show. */
export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

/** Shown for anything else (parser crashes etc.); details go to the log only. */
export const GENERIC_DOCUMENT_ERROR = 'Не удалось прочитать документ. Проверьте, что файл не повреждён.';

export function userFacingDocumentError(error: unknown): string {
  return error instanceof ExtractionError ? error.message : GENERIC_DOCUMENT_ERROR;
}
