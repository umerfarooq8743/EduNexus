export const DOCUMENT_CATEGORIES = ['IDENTITY', 'ACADEMIC', 'MEDICAL', 'CONTRACT', 'POLICY', 'OTHER'] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = { IDENTITY: 'Identity', ACADEMIC: 'Academic record', MEDICAL: 'Medical', CONTRACT: 'Contract', POLICY: 'Policy or notice', OTHER: 'Other' };

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** File types that can be stored, by extension. */
export const DOCUMENT_TYPES = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;
export type DocumentExtension = keyof typeof DOCUMENT_TYPES;

export function documentExtension(fileName: string): DocumentExtension | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  return ext && Object.hasOwn(DOCUMENT_TYPES, ext) ? (ext as DocumentExtension) : null;
}

/** 1536 → "1.5 KB" */
export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, 'KB'] : [bytes / 1024 / 1024, 'MB'];
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${unit}`;
}
