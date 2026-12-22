import { describe, expect, it } from 'vitest';
import { booksTemplate, readBooksCsv } from './books-import';

describe('readBooksCsv', () => {
  it('reads its own template', () => {
    const r = readBooksCsv(booksTemplate());
    expect(r.errors).toEqual([]);
    expect(r.books[0]).toMatchObject({ title: 'General Science 8', price: 450, copies: 3, copyNumbers: [] });
    expect(r.books[1]).toMatchObject({ copies: null, copyNumbers: ['OLD-101', 'OLD-102'] });
  });
  it('reports every bad row with its line', () => {
    const r = readBooksCsv('Book Name,Writer,Price,Qty,Accession No,ISBN\nA,,1,1,,\nB,X,ten,1,,\nC,X,"1,200",1.5,,\nD,X,5,2,N1,\nE,X,,,,9.78E+12\nF,X,"1,200",2,N1|N2,');
    expect(r.errors.map((e) => e.slice(0, 5))).toEqual(['Row 2', 'Row 3', 'Row 4', 'Row 5', 'Row 6']);
    expect(r.books).toHaveLength(1);
    expect(r).toMatchObject({ lines: [7], books: [{ price: 1200, copyNumbers: ['N1', 'N2'] }] });
  });
  it('needs a title and an author column', () => {
    expect(readBooksCsv('Price\n5').errors).toHaveLength(2);
    expect(readBooksCsv('').errors).toEqual(['The file is empty.']);
  });
});
