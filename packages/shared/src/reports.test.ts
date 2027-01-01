import { describe, expect, it } from 'vitest';
import { REPORT_DATASETS, REPORT_DATASET_KEYS, csvCell, csvDocument, reportDataset } from './reports.js';

describe('report catalog', () => {
  it('has unique dataset and column keys and real filter options', () => {
    expect(REPORT_DATASETS.map((d) => d.key)).toEqual([...REPORT_DATASET_KEYS]);
    for (const d of REPORT_DATASETS) {
      expect(new Set(d.columns.map((c) => c.key)).size).toBe(d.columns.length);
      for (const f of d.filters) if (f.type === 'select') expect(f.options?.length).toBeGreaterThan(0);
    }
    expect(reportDataset('employees')?.columns.some((c) => /salary/i.test(c.key))).toBe(false);
    expect(reportDataset('nope')).toBeUndefined();
  });
});

describe('csvCell', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    expect(csvCell('Grade 5, A')).toBe('"Grade 5, A"');
    expect(csvCell('He said "hi"')).toBe('"He said ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
  });
});

describe('csvCell edge cases', () => {
  it('neutralises every formula trigger at the start of text only', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) expect(csvCell(`${lead}1`).startsWith(`'`) || csvCell(`${lead}1`).startsWith(`"'`)).toBe(true);
    expect(csvCell('a=1')).toBe('a=1');
    expect(csvCell(' =1')).toBe(' =1');
    expect(csvCell('')).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('leaves numbers and booleans alone', () => {
    expect(csvCell(0)).toBe('0');
    expect(csvCell(1.5)).toBe('1.5');
    expect(csvCell(true)).toBe('true');
  });

  it('quotes embedded line breaks', () => {
    expect(csvCell('a\nb')).toBe('"a\nb"');
    expect(csvCell('a\r\nb')).toBe('"a\r\nb"');
  });
});

describe('csvDocument', () => {
  it('starts with a BOM, joins with CRLF and ends with CRLF', () => {
    expect(csvDocument([['Name', 'Amount'], ['Ali', 5]])).toBe('\uFEFFName,Amount\r\nAli,5\r\n');
  });

  it('escapes every cell, header included', () => {
    expect(csvDocument([['=SUM(A1)'], ['x,y'], [null]])).toBe(`\uFEFF'=SUM(A1)\r\n"x,y"\r\n\r\n`);
  });

  it('handles no rows', () => {
    expect(csvDocument([])).toBe('\uFEFF\r\n');
  });
});
