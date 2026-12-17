import { describe, expect, it } from 'vitest';
import { REPORT_DATASETS, REPORT_DATASET_KEYS, csvCell, reportDataset } from './reports.js';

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
