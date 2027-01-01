/**
 * Code 128 barcodes (ISO/IEC 15417), for library copy numbers and asset tags.
 *
 * Code set B covers printable ASCII (space to `~`); runs of digits switch to code set C, which packs two digits into one
 * symbol. The set for each part is chosen so the barcode has the fewest symbols. Control characters, DEL and non-ASCII
 * text can't be encoded (labels never need them); `canEncodeCode128` says whether a text can be printed.
 */

/** Bar and space widths (bar first) of the symbols 0–105, then the stop symbol with its final bar. */
const WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;

export const CODE128 = { START_A: 103, START_B: 104, START_C: 105, CODE_B: 100, CODE_C: 99, STOP: 106 } as const;
/** Light space required on each side of the barcode, in modules. */
export const CODE128_QUIET_ZONE = 10;

/** The bar/space widths of a symbol value (0–106). */
export function code128Widths(value: number): string {
  const w = WIDTHS[value];
  if (w === undefined) throw new RangeError(`Code 128 has no symbol ${value}`);
  return w;
}

/** Check symbol: the start value plus each data value times its position, modulo 103. */
export function code128Checksum(values: readonly number[]): number {
  return values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;
}

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const printable = (c: string) => c >= ' ' && c <= '~';

export function canEncodeCode128(text: string): boolean {
  return text.length > 0 && text.length <= 80 && Array.from(text).every(printable);
}

type CodeSet = 'B' | 'C';

/**
 * The symbol values for a text: start, data, check and stop. Uses the fewest symbols, staying in code set B when
 * switching would not save any.
 */
export function code128Values(text: string): number[] {
  if (!canEncodeCode128(text)) throw new RangeError('Code 128 labels can only hold 1–80 printable ASCII characters.');
  const n = text.length;
  const pairAt = (i: number) => isDigit(text[i]) && isDigit(text[i + 1]);
  // cost[i][set]: fewest symbols to encode text[i..] when code set `set` is active at position i.
  const cost: Record<CodeSet, number>[] = Array.from({ length: n + 1 }, () => ({ B: 0, C: 0 }));
  for (let i = n - 1; i >= 0; i--) {
    const inB = 1 + cost[i + 1]!.B;
    const inC = pairAt(i) ? 1 + cost[i + 2]!.C : Infinity;
    cost[i] = { B: Math.min(inB, 1 + inC), C: Math.min(inC, 1 + inB) };
  }
  let set: CodeSet = pairAt(0) && cost[0]!.C < cost[0]!.B ? 'C' : 'B';
  const values: number[] = [set === 'C' ? CODE128.START_C : CODE128.START_B];
  for (let i = 0; i < n; ) {
    const stayB = 1 + cost[i + 1]!.B;
    const stayC = pairAt(i) ? 1 + cost[i + 2]!.C : Infinity;
    if (set === 'B' && stayC + 1 < stayB) {
      values.push(CODE128.CODE_C);
      set = 'C';
    } else if (set === 'C' && !(stayC <= stayB + 1)) {
      values.push(CODE128.CODE_B);
      set = 'B';
    }
    if (set === 'C') {
      values.push(Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      values.push(text.charCodeAt(i) - 32);
      i += 1;
    }
  }
  values.push(code128Checksum(values), CODE128.STOP);
  return values;
}

/** The barcode as modules: `1` for bar, `0` for space, without the quiet zones. */
export function code128Modules(text: string): string {
  return code128Values(text)
    .map((v) =>
      Array.from(code128Widths(v))
        .map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(w)))
        .join(''),
    )
    .join('');
}

export interface BarcodeBars {
  /** Total width in modules, quiet zones included. */
  width: number;
  /** Each bar's left edge and width, in modules. */
  bars: { x: number; w: number }[];
}

/** Bars to draw, with the quiet zones, for rendering in any medium. */
export function code128Bars(text: string): BarcodeBars {
  const modules = code128Modules(text);
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] !== '1') continue;
    const last = bars.at(-1);
    if (last && last.x + last.w === CODE128_QUIET_ZONE + i) last.w++;
    else bars.push({ x: CODE128_QUIET_ZONE + i, w: 1 });
  }
  return { width: modules.length + 2 * CODE128_QUIET_ZONE, bars };
}

/** A standalone SVG image of the barcode (no text), scaled by `moduleWidth`. */
export function code128Svg(text: string, { moduleWidth = 2, height = 60 }: { moduleWidth?: number; height?: number } = {}): string {
  const { width, bars } = code128Bars(text);
  const rects = bars.map((b) => `<rect x="${b.x * moduleWidth}" y="0" width="${b.w * moduleWidth}" height="${height}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * moduleWidth}" height="${height}" viewBox="0 0 ${width * moduleWidth} ${height}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}
