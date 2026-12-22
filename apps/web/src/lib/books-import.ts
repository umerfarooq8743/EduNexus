import { guessMapping, parseCsv, toCsv } from './csv';

export interface ImportedBook {
  title: string;
  author: string;
  isbn: string | null;
  publisher: string | null;
  category: string | null;
  shelf: string | null;
  price: number | null;
  copies: number | null;
  copyNumbers: string[];
}
export interface BooksImportResult {
  books: ImportedBook[];
  /** Line in the file for each book, to report what the server refuses. */
  lines: number[];
  errors: string[];
}

const COLUMNS = {
  title: ['book', 'book title', 'name', 'book name'],
  author: ['authors', 'writer', 'author name'],
  isbn: ['isbn no', 'isbn number'],
  publisher: ['published by'],
  category: ['subject', 'genre'],
  shelf: ['rack', 'location', 'shelf no'],
  price: ['cost', 'rate'],
  copies: ['quantity', 'qty', 'no of copies', 'number of copies'],
  copyNumbers: ['accession no', 'accession number', 'accession numbers', 'copy number', 'existing numbers'],
} as const;

/** Read books from CSV text. Any problem is reported with its line, and nothing is sent until the file is clean. */
export function readBooksCsv(text: string): BooksImportResult {
  const [headers, ...rows] = parseCsv(text);
  const out: BooksImportResult = { books: [], lines: [], errors: [] };
  if (!headers) return { ...out, errors: ['The file is empty.'] };
  const col = guessMapping(headers, COLUMNS);
  if (col.title < 0) out.errors.push('There is no “Title” column.');
  if (col.author < 0) out.errors.push('There is no “Author” column.');
  if (out.errors.length) return out;
  if (!rows.length) return { ...out, errors: ['The file has no books.'] };
  if (rows.length > 2000) return { ...out, errors: ['Import at most 2,000 books at a time. Split the file.'] };
  rows.forEach((row, i) => {
    const cell = (index: number) => (index >= 0 ? (row[index] ?? '').trim() : '');
    const at = `Row ${i + 2}`;
    const title = cell(col.title);
    const author = cell(col.author);
    if (!title || !author) return void out.errors.push(`${at}: the ${title ? 'author' : 'title'} is missing.`);
    const price = cell(col.price).replace(/,/g, '');
    if (price && !/^\d+(\.\d{1,2})?$/.test(price)) return void out.errors.push(`${at}: “${price}” isn’t a price.`);
    const copies = cell(col.copies);
    if (copies && !(/^\d+$/.test(copies) && Number(copies) <= 200)) return void out.errors.push(`${at}: copies must be a whole number up to 200.`);
    const copyNumbers = cell(col.copyNumbers)
      .split(/[;,|]/)
      .map((n) => n.trim())
      .filter(Boolean);
    if (copies && copyNumbers.length && Number(copies) !== copyNumbers.length) return void out.errors.push(`${at}: ${copies} copies but ${copyNumbers.length} copy numbers.`);
    const isbn = cell(col.isbn);
    // Excel turns a long number into 9.78E+12 and loses its last digits.
    if (/e\+/i.test(isbn)) return void out.errors.push(`${at}: Excel shortened the ISBN (${isbn}). Format that column as text or leave it empty.`);
    out.books.push({ title, author, isbn: isbn || null, publisher: cell(col.publisher) || null, category: cell(col.category) || null, shelf: cell(col.shelf) || null, price: price ? Number(price) : null, copies: copies ? Number(copies) : null, copyNumbers });
    out.lines.push(i + 2);
  });
  return out;
}

export const booksTemplate = () =>
  toCsv([
    ['Title', 'Author', 'ISBN', 'Publisher', 'Category', 'Shelf', 'Price', 'Copies', 'Copy numbers'],
    ['General Science 8', 'A. Khan', '', 'City Press', 'Science', 'B-2', 450, 3, ''],
    ['World Atlas', 'S. Malik', '', '', 'Reference', 'R-1', 1200, '', 'OLD-101; OLD-102'],
  ]);
