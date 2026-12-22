import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { xlsx } from './xlsx.js';

/** Read the archive back through its own directory, as a spreadsheet program would. */
function unzip(b: Buffer): Record<string, string> {
  const end = b.length - 22;
  expect(b.readUInt32LE(end)).toBe(0x06054b50);
  let at = b.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    expect(b.readUInt32LE(at)).toBe(0x02014b50);
    const [size, nameLength, local] = [b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)];
    const name = b.subarray(at + 46, at + 46 + nameLength).toString();
    expect(b.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + b.readUInt16LE(local + 26);
    out[name] = inflateRawSync(b.subarray(start, start + size)).toString();
    at += 46 + nameLength;
  }
  return out;
}

describe('xlsx', () => {
  it('writes numbers as numbers and text as text', () => {
    const files = unzip(xlsx('Fees: 5/A', [{ label: 'Name', type: 'text' }, { label: 'Paid', type: 'money' }], [['=1+1 <b> & "Ali" \u0001نام', 12.5], [null, 0]]));
    expect(files['xl/workbook.xml']).toContain('name="Fees  5 A"');
    const sheet = files['xl/worksheets/sheet1.xml']!;
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt; &amp; &quot;Ali&quot; نام</t>');
    expect(sheet).toContain('<c r="B2" s="2"><v>12.5</v></c>');
    expect(sheet).toContain('<c r="B3" s="2"><v>0</v></c>');
    expect(sheet).not.toContain('r="A3"');
    expect(sheet).not.toContain('<f>');
  });
  it('names columns past Z', () => {
    const columns = Array.from({ length: 28 }, (_, i) => ({ label: `C${i}`, type: 'text' as const }));
    expect(unzip(xlsx('x', columns, []))['xl/worksheets/sheet1.xml']).toMatch(/r="Z1".*r="AA1".*r="AB1"/);
  });
});
