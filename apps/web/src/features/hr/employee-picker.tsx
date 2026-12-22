'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@school/ui/button';
import { Input, Label } from '@school/ui/form-controls';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { personName } from './shared';
import type { EmployeeRow } from './types';

/** Find an active employee by name or number. */
export function EmployeePicker({ id, value, onChange, placeholder = 'Name or employee number' }: { id: string; value: EmployeeRow | null; onChange: (e: EmployeeRow | null) => void; placeholder?: string }) {
  const [search, setSearch] = useState('');
  const term = useDebounced(search, 300);
  const results = useQuery({
    queryKey: ['hr', 'employee-picker', term],
    queryFn: () =>
      api.get<{ items: EmployeeRow[] }>('/employees', {
        search: term,
        status: 'ACTIVE',
        pageSize: 8,
      }),
    enabled: term.trim().length >= 2 && !value,
  });
  return (
    <div className="grid gap-1.5 sm:col-span-2">
      <Label htmlFor={value ? undefined : id}>Employee</Label>
      {value ? (
        <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
          <span>
            {personName(value)} <span className="text-muted-foreground">· {value.employeeNumber}</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            Change
          </Button>
        </div>
      ) : (
        <>
          <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={placeholder} autoComplete="off" />
          {(results.data?.items ?? []).length > 0 && (
            <ul className="max-h-40 overflow-y-auto rounded-md border text-sm" role="listbox" aria-label="Matching employees">
              {results.data!.items.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="w-full px-3 py-2 text-left hover:bg-accent"
                    onClick={() => {
                      onChange(e);
                      setSearch('');
                    }}
                  >
                    {personName(e)} <span className="text-muted-foreground">· {e.employeeNumber}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
