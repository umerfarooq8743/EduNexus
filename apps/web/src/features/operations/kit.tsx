'use client';

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from '@school/shared';
import { Button } from '@school/ui/button';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { todayLocal } from '@/features/fees/shared';
import { api, errorText } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';

/** Runs a save, reports the outcome and refreshes the given query groups. Returns whether it worked. */
export function useSave(...groups: string[]) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (work: () => Promise<unknown>, done: string, failed = 'Could not save.'): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      await Promise.all(groups.map((g) => queryClient.invalidateQueries({ queryKey: [g] })));
      return true;
    } catch (e) {
      toast.error(errorText(e, failed));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, save };
}

/** State that starts fresh each time a dialog opens (or its subject changes). */
export function useDialogState<T>(open: unknown, init: () => T) {
  const [v, setV] = useState(init);
  const [key, setKey] = useState<unknown>(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(init());
  }
  return [v, (patch: Partial<T>) => setV((old) => ({ ...old, ...patch }))] as const;
}

export function Field({ id, label, wide, children }: { id: string; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`grid content-start gap-1.5 ${wide ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel = 'Save',
  destructive,
  busy,
  disabled,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  submitLabel?: string;
  destructive?: boolean;
  busy: boolean;
  disabled?: boolean;
  onSubmit: () => Promise<boolean>;
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !disabled) void onSubmit().then((ok) => ok && onOpenChange(false));
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">{children}</div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} loading={busy} disabled={disabled}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface PickedPerson {
  id: string;
  firstName: string;
  lastName: string;
  number: string;
}

/** Find a student or an employee by name or number. */
export function PersonPicker({ id, kind, value, onChange, campusId }: { id: string; kind: 'student' | 'employee'; value: PickedPerson | null; onChange: (p: PickedPerson | null) => void; campusId?: string }) {
  const [search, setSearch] = useState('');
  const term = useDebounced(search, 300).trim();
  const results = useQuery({
    queryKey: ['person-picker', kind, campusId, term],
    queryFn: async (): Promise<PickedPerson[]> => {
      const path = kind === 'student' ? '/students' : '/employees';
      const res = await api.get<{ items: { id: string; firstName: string; lastName: string; admissionNumber?: string; employeeNumber?: string }[] }>(path, { search: term, status: 'ACTIVE', campusId, pageSize: 8 });
      return res.items.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, number: p.admissionNumber ?? p.employeeNumber ?? '' }));
    },
    enabled: term.length >= 2 && !value,
  });
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
        <span>
          {value.firstName} {value.lastName} <span className="text-muted-foreground">· {value.number}</span>
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
          Change
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={kind === 'student' ? 'Name or admission number' : 'Name or employee number'} autoComplete="off" />
      {results.data?.length === 0 && <p className="text-xs text-muted-foreground">No match found.</p>}
      {(results.data ?? []).length > 0 && (
        <ul className="max-h-40 overflow-y-auto rounded-md border text-sm" role="listbox" aria-label={kind === 'student' ? 'Matching students' : 'Matching employees'}>
          {results.data!.map((p) => (
            <li key={p.id}>
              <button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left hover:bg-accent" onClick={() => onChange(p)}>
                {p.firstName} {p.lastName} <span className="text-muted-foreground">· {p.number}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface PaymentValue {
  paidOn: string;
  method: PaymentMethod;
  reference: string;
}
export const newPayment = (): PaymentValue => ({ paidOn: todayLocal(), method: 'CASH', reference: '' });
export const paymentReady = (p: PaymentValue) => p.paidOn !== '' && (p.method === 'CASH' || p.reference.trim() !== '');

export function PaymentFields({ value, onChange }: { value: PaymentValue; onChange: (patch: Partial<PaymentValue>) => void }) {
  return (
    <>
      <Field id="pay-on" label="Paid on">
        <Input id="pay-on" type="date" value={value.paidOn} max={todayLocal()} onChange={(e) => onChange({ paidOn: e.target.value })} />
      </Field>
      <Field id="pay-how" label="Method">
        <NativeSelect id="pay-how" value={value.method} onChange={(e) => onChange({ method: e.target.value as PaymentMethod })}>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_METHOD_LABELS[m]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="pay-reference" label={`Reference${value.method === 'CASH' ? ' (optional)' : ''}`} wide>
        <Input id="pay-reference" value={value.reference} onChange={(e) => onChange({ reference: e.target.value })} />
      </Field>
    </>
  );
}

/** Campus selector; hidden when there is only one choice. */
export function CampusField({ campuses, value, onChange }: { campuses: { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  if (campuses.length <= 1) return null;
  return (
    <Field id="f-campus" label="Campus" wide>
      <NativeSelect id="f-campus" value={value} onChange={(e) => onChange(e.target.value)}>
        {campuses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}

/** Empty text → null, for optional fields. */
export const orNull = (s: string) => s.trim() || null;
/** Empty text → null, otherwise a number. */
export const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
