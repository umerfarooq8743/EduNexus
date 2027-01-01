'use client';

import { useMemo, type KeyboardEvent } from 'react';
import { canEncodeCode128, code128Bars } from '@school/shared';

/** A Code 128 barcode drawn as SVG bars, sized to fit its box. */
export function Barcode({ value, className }: { value: string; className?: string }) {
  const drawn = useMemo(() => (canEncodeCode128(value) ? code128Bars(value) : null), [value]);
  if (!drawn)
    return (
      <p className="text-xs text-destructive">
        This code can’t be printed as a barcode (use letters, numbers and common symbols).
      </p>
    );
  return (
    <svg
      role="img"
      aria-label={`Barcode ${value}`}
      viewBox={`0 0 ${drawn.width} 40`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={drawn.width} height={40} fill="#fff" />
      {drawn.bars.map((b) => (
        <rect key={b.x} x={b.x} y={0} width={b.w} height={40} fill="#000" />
      ))}
    </svg>
  );
}

export interface LabelItem {
  id: string;
  code: string;
  title: string;
  detail?: string | null;
}

/**
 * A sheet of labels: three across on A4 (63.5 × 38 mm, the common 21-per-sheet size). Each shows the barcode, the code
 * in plain text and the title under it.
 */
export function LabelSheet({ items }: { items: LabelItem[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 print:grid-cols-3 print:gap-0">
      <style>{'@media print { @page { size: A4; margin: 15mm 7mm; } }'}</style>
      {items.map((l) => (
        <div
          key={l.id}
          className="flex h-[38mm] break-inside-avoid flex-col items-center justify-center overflow-hidden rounded border bg-white px-2 py-1 text-black print:rounded-none print:border-dashed"
        >
          <Barcode value={l.code} className="h-[16mm] w-full" />
          <p className="mt-1 font-mono text-sm font-semibold tracking-wider">{l.code}</p>
          <p className="w-full truncate text-center text-xs">{l.title}</p>
          {l.detail && (
            <p className="w-full truncate text-center text-[10px] text-neutral-600">{l.detail}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Barcode scanners type the code and press Enter. Use on an input: Enter runs `onScan` with the trimmed value instead of
 * submitting the surrounding form.
 */
export function onScanKey(onScan: (code: string) => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const code = e.currentTarget.value.trim();
    if (code) onScan(code);
  };
}
