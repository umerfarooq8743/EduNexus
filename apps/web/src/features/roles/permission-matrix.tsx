'use client';

import { useMemo } from 'react';
import {
  PERMISSION_ACTIONS,
  PERMISSION_ACTION_LABELS,
  PERMISSION_GROUPS,
  PERMISSION_MODULES,
  type PermissionKey,
} from '@school/shared';
import { Checkbox } from '@school/ui/form-controls';
import { Badge } from '@school/ui/display';
import { cn } from '@school/ui/lib/utils';

const MODULES = PERMISSION_MODULES.filter((m) => !('platform' in m && m.platform));

/**
 * Visual module × action matrix. Unsupported combinations are not rendered as checkboxes,
 * so the matrix can only express permissions that exist in the catalog.
 */
export function PermissionMatrix({
  value,
  onChange,
  readOnly,
}: {
  value: ReadonlySet<PermissionKey>;
  onChange?: (next: Set<PermissionKey>) => void;
  readOnly?: boolean;
}) {
  const actions = useMemo(
    () =>
      PERMISSION_ACTIONS.filter((a) =>
        MODULES.some((m) => (m.actions as readonly string[]).includes(a)),
      ),
    [],
  );

  const toggle = (keys: PermissionKey[], on: boolean) => {
    if (readOnly || !onChange) return;
    const next = new Set(value);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    onChange(next);
  };

  const state = (keys: PermissionKey[]): boolean | 'indeterminate' => {
    const held = keys.filter((k) => value.has(k)).length;
    return held === 0 ? false : held === keys.length ? true : 'indeterminate';
  };

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
          <tr>
            <th
              scope="col"
              className="w-64 px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground"
            >
              Module
            </th>
            {actions.map((a) => (
              <th
                key={a}
                scope="col"
                className="px-1 py-2.5 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              >
                {PERMISSION_ACTION_LABELS[a]}
              </th>
            ))}
          </tr>
        </thead>
        {PERMISSION_GROUPS.filter((g) => g !== 'Platform').map((group) => {
          const modules = MODULES.filter((m) => m.group === group);
          if (!modules.length) return null;
          const groupKeys = modules.flatMap((m) =>
            m.actions.map((a) => `${m.key}:${a}` as PermissionKey),
          );
          return (
            <tbody key={group} className="border-t">
              <tr className="bg-muted/25">
                <th scope="rowgroup" colSpan={actions.length + 1} className="px-4 py-2 text-left">
                  <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                    <Checkbox
                      checked={state(groupKeys)}
                      disabled={readOnly}
                      onCheckedChange={(v) => toggle(groupKeys, v === true)}
                      aria-label={`All ${group} permissions`}
                    />
                    {group}
                  </label>
                </th>
              </tr>
              {modules.map((m) => {
                const keys = m.actions.map((a) => `${m.key}:${a}` as PermissionKey);
                return (
                  <tr key={m.key} className="border-t transition-colors hover:bg-muted/20">
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <label className="flex items-start gap-2">
                        <Checkbox
                          className="mt-0.5"
                          checked={state(keys)}
                          disabled={readOnly}
                          onCheckedChange={(v) => toggle(keys, v === true)}
                          aria-label={`All ${m.label} permissions`}
                        />
                        <span>
                          <span className="flex items-center gap-1.5 font-medium">
                            {m.label}
                            {'sensitive' in m && m.sensitive && (
                              <Badge variant="warning">Sensitive</Badge>
                            )}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {m.description}
                          </span>
                        </span>
                      </label>
                    </th>
                    {actions.map((a) => {
                      const key = `${m.key}:${a}` as PermissionKey;
                      const supported = (m.actions as readonly string[]).includes(a);
                      return (
                        <td
                          key={a}
                          className={cn('px-1 py-2 text-center', !supported && 'bg-muted/20')}
                        >
                          {supported ? (
                            <Checkbox
                              checked={value.has(key)}
                              disabled={readOnly}
                              onCheckedChange={(v) => toggle([key], v === true)}
                              aria-label={`${PERMISSION_ACTION_LABELS[a]} ${m.label}`}
                            />
                          ) : (
                            <span aria-hidden className="text-muted-foreground/30">
                              ·
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
