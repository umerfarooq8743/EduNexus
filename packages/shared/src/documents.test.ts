import { describe, expect, it } from 'vitest';
import { documentExtension, fileSizeLabel } from './documents.js';

describe('documents', () => {
  it('accepts only known extensions, whatever their case', () => {
    expect(['Form B.PDF', 'photo.jpeg', 'a.tar.gz', 'page.html', 'noext', 'x.constructor'].map(documentExtension)).toEqual(['pdf', 'jpeg', null, null, null, null]);
  });
  it('labels sizes', () => {
    expect([512, 1536, 20 * 1024, 2.5 * 1024 * 1024].map(fileSizeLabel)).toEqual(['512 B', '1.5 KB', '20 KB', '2.5 MB']);
  });
});
