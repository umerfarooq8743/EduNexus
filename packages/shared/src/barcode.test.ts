import { describe, expect, it } from 'vitest';
import { CODE128, CODE128_QUIET_ZONE, canEncodeCode128, code128Bars, code128Checksum, code128Modules, code128Svg, code128Values, code128Widths } from './barcode.js';

/** Independent decoder: modules → symbol values → text, checking the check symbol. */
function decode(modules: string): string {
  const patterns = new Map<string, number>();
  for (let v = 0; v <= 105; v++) {
    const bits = Array.from(code128Widths(v))
      .map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(w)))
      .join('');
    patterns.set(bits, v);
  }
  expect(modules.endsWith('1100011101011')).toBe(true); // stop symbol with its final bar
  const body = modules.slice(0, -13);
  expect(body.length % 11).toBe(0);
  const values = Array.from({ length: body.length / 11 }, (_, i) => {
    const v = patterns.get(body.slice(i * 11, i * 11 + 11));
    expect(v).toBeDefined();
    return v!;
  });
  const check = values.pop()!;
  expect(code128Checksum(values)).toBe(check);
  let set = values[0] === CODE128.START_C ? 'C' : values[0] === CODE128.START_B ? 'B' : 'A';
  let out = '';
  for (const v of values.slice(1)) {
    if (set !== 'C' && v === CODE128.CODE_C) set = 'C';
    else if (set === 'C' && v === CODE128.CODE_B) set = 'B';
    else out += set === 'C' ? String(v).padStart(2, '0') : String.fromCharCode(v + 32);
  }
  return out;
}

describe('Code 128', () => {
  it('has 106 symbols of 11 modules (3 bars, 3 spaces) and a 13-module stop', () => {
    const seen = new Set<string>();
    for (let v = 0; v <= 105; v++) {
      const w = code128Widths(v);
      expect(w).toHaveLength(6);
      expect(Array.from(w).reduce((s, d) => s + Number(d), 0)).toBe(11);
      // Bars have an even total width, spaces an odd one (the code's built-in parity).
      expect(Number(w[0]) + Number(w[2]) + Number(w[4])).toSatisfy((n: number) => n % 2 === 0);
      seen.add(w);
    }
    expect(seen.size).toBe(106);
    expect(code128Widths(CODE128.STOP)).toBe('2331112');
    expect(() => code128Widths(107)).toThrow(RangeError);
  });

  it('matches the published check-digit example (PJJ123C in code set A → 54)', () => {
    // Start A 103, P 48, J 42, J 42, 1 17, 2 18, 3 19, C 35: 103 + 48 + 84 + 126 + 68 + 90 + 114 + 245 = 878, 878 mod 103 = 54.
    expect(code128Checksum([103, 48, 42, 42, 17, 18, 19, 35])).toBe(54);
  });

  it('encodes text in code set B with the check symbol', () => {
    // Same data with start B (104): 879 mod 103 = 55.
    expect(code128Values('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
    // "A": 104 + 33 = 137, mod 103 = 34 ("B"). Start B 211214, A 111323, B 131123, stop 2331112.
    expect(code128Modules('A')).toBe('11010010000' + '10100011000' + '10001011000' + '1100011101011');
  });

  it('packs even runs of digits into code set C', () => {
    // 105 + 12·1 + 34·2 + 56·3 = 353, mod 103 = 44.
    expect(code128Values('123456')).toEqual([105, 12, 34, 56, 44, 106]);
    // A long digit run inside text switches to C and back to B.
    const v = code128Values('AST-20260001X');
    expect(v.slice(0, 5)).toEqual([104, 33, 51, 52, 13]);
    expect(v).toContain(CODE128.CODE_C);
    expect(v.length).toBeLessThan(1 + 13 + 2);
  });

  it('never uses more symbols than plain code set B', () => {
    for (const s of ['1', '12', '123', '1234', 'LB-2026-00012', 'X1234567', '00', 'A1B2C3', '9999999999999']) {
      expect(code128Values(s).length).toBeLessThanOrEqual(s.length + 3);
    }
    expect(code128Values('1')).toEqual([104, 17, (104 + 17) % 103, 106]);
  });

  it('decodes back to the same text', () => {
    const samples = ['LB-2026-00012', 'AST-2026-0001', 'OLD-17', 'a b~c', '0', '00', '000', '12345678901234567890', 'X/Y_Z-9', ' leading space'];
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const len = 1 + Math.floor(rnd() * 20);
      samples.push(Array.from({ length: len }, () => (rnd() < 0.6 ? String(Math.floor(rnd() * 10)) : String.fromCharCode(32 + Math.floor(rnd() * 95)))).join(''));
    }
    for (const s of samples) expect(decode(code128Modules(s))).toBe(s);
  });

  it('refuses text that a label cannot hold', () => {
    expect(canEncodeCode128('LB-2026-00001')).toBe(true);
    for (const bad of ['', 'naïve', 'tab\there', 'x'.repeat(81), '\u007f']) {
      expect(canEncodeCode128(bad)).toBe(false);
      expect(() => code128Values(bad)).toThrow(RangeError);
    }
  });

  it('draws bars with quiet zones, and an SVG image', () => {
    const modules = code128Modules('A');
    const { width, bars } = code128Bars('A');
    expect(width).toBe(modules.length + 2 * CODE128_QUIET_ZONE);
    expect(bars[0]).toEqual({ x: CODE128_QUIET_ZONE, w: 2 });
    expect(bars.reduce((s, b) => s + b.w, 0)).toBe(Array.from(modules).filter((m) => m === '1').length);
    const svg = code128Svg('A', { moduleWidth: 1, height: 40 });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="66" height="40"/);
    expect(svg.match(/<rect x=/g)).toHaveLength(bars.length);
  });
});
