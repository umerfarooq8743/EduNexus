/**
 * Minimal RFC 4180 CSV support for imports: quoted fields, escaped quotes (""),
 * commas and newlines inside quotes, CRLF/LF line endings and a UTF-8 BOM.
 * Excel's "CSV UTF-8" export is the supported format.
 */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      i++;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop fully empty lines (trailing newline, blank separators).
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Normalize a header for matching: lower-case, letters and digits only. */
export function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Guess which column holds each target field, using the field name and aliases.
 * Returns field → column index (or -1 when no column matches).
 */
export function guessMapping<F extends string>(headers: string[], aliases: Record<F, readonly string[]>): Record<F, number> {
  const normalized = headers.map(normalizeHeader);
  const used = new Set<number>();
  const result = {} as Record<F, number>;
  for (const field of Object.keys(aliases) as F[]) {
    const candidates = [field, ...aliases[field]].map(normalizeHeader);
    const idx = normalized.findIndex((h, i) => !used.has(i) && candidates.includes(h));
    result[field] = idx;
    if (idx >= 0) used.add(idx);
  }
  return result;
}

/** Build objects from data rows using a field → column mapping. Empty cells become null. */
export function applyMapping<F extends string>(rows: string[][], mapping: Record<F, number>): Record<F, string | null>[] {
  return rows.map((r) => {
    const out = {} as Record<F, string | null>;
    for (const [field, idx] of Object.entries(mapping) as [F, number][]) {
      const v = idx >= 0 ? (r[idx] ?? '').trim() : '';
      out[field] = v === '' ? null : v;
    }
    return out;
  });
}

/** Serialize rows to CSV, quoting only where needed. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? '' : String(v);
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n');
}
