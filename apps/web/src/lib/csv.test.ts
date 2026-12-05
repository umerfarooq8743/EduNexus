import { describe, expect, it } from 'vitest';
import { applyMapping, guessMapping, normalizeHeader, parseCsv, toCsv } from './csv';

describe('parseCsv', () => {
  it('parses simple rows with CRLF and a BOM', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('handles quoted commas, escaped quotes and embedded newlines', () => {
    expect(parseCsv('name,note\n"Khan, Ali","He said ""hi""\nthen left"\n')).toEqual([
      ['name', 'note'],
      ['Khan, Ali', 'He said "hi"\nthen left'],
    ]);
  });

  it('keeps empty cells and drops blank lines', () => {
    expect(parseCsv('a,b,c\n1,,3\n\n,,\n4,5,')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
      ['4', '5', ''],
    ]);
  });
});

describe('mapping', () => {
  it('normalizes headers', () => {
    expect(normalizeHeader(' Guardian Phone # ')).toBe('guardianphone');
  });

  it('guesses columns by name or alias without reusing a column', () => {
    const mapping = guessMapping(['First Name', 'Surname', 'Class', 'Father Phone'], {
      firstName: ['first name'],
      lastName: ['surname', 'last name'],
      className: ['class', 'grade'],
      guardianPhone: ['father phone', 'guardian phone'],
      email: ['email'],
    });
    expect(mapping).toEqual({ firstName: 0, lastName: 1, className: 2, guardianPhone: 3, email: -1 });
  });

  it('applies a mapping, trimming values and turning blanks into null', () => {
    expect(applyMapping([[' Ali ', '', 'x']], { firstName: 0, lastName: 1, email: -1 })).toEqual([{ firstName: 'Ali', lastName: null, email: null }]);
  });
});

describe('toCsv', () => {
  it('quotes only where needed and round-trips through parseCsv', () => {
    const rows = [
      ['a', 'b,c', 'say "x"'],
      [1, null, 'line\nbreak'],
    ];
    const csv = toCsv(rows);
    expect(csv).toBe('a,"b,c","say ""x"""\r\n1,,"line\nbreak"');
    expect(parseCsv(csv)).toEqual([
      ['a', 'b,c', 'say "x"'],
      ['1', '', 'line\nbreak'],
    ]);
  });
});
