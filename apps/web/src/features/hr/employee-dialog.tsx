'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABELS, GENDERS, GENDER_LABELS, type EmploymentType, type Gender } from '@school/shared';
import { Button } from '@school/ui/button';
import { Input, Label, NativeSelect } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { todayLocal } from '@/features/fees/shared';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { personName, useEmployeeOptions } from './shared';
import type { EmployeeDetail } from './types';

interface FormState {
  campusId: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  dateOfBirth: string;
  nationalId: string;
  email: string;
  phone: string;
  address: string;
  qualification: string;
  departmentId: string;
  designationId: string;
  employmentType: EmploymentType;
  joinDate: string;
  userId: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
}

const blank = (campusId: string): FormState => ({
  campusId,
  firstName: '',
  lastName: '',
  gender: 'FEMALE',
  dateOfBirth: '',
  nationalId: '',
  email: '',
  phone: '',
  address: '',
  qualification: '',
  departmentId: '',
  designationId: '',
  employmentType: 'PERMANENT',
  joinDate: todayLocal(),
  userId: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
});

const fromEmployee = (e: EmployeeDetail): FormState => ({
  campusId: e.campusId,
  firstName: e.firstName,
  lastName: e.lastName,
  gender: e.gender,
  dateOfBirth: e.dateOfBirth ?? '',
  nationalId: e.nationalId ?? '',
  email: e.email ?? '',
  phone: e.phone ?? '',
  address: e.address ?? '',
  qualification: e.qualification ?? '',
  departmentId: e.departmentId ?? '',
  designationId: e.designationId ?? '',
  employmentType: e.employmentType,
  joinDate: e.joinDate,
  userId: e.userId ?? '',
  emergencyContactName: e.emergencyContactName ?? '',
  emergencyContactPhone: e.emergencyContactPhone ?? '',
});

/** Add or edit an employee. */
export function EmployeeDialog({ open, onOpenChange, employee, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; employee?: EmployeeDetail; onSaved?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const options = useEmployeeOptions(open);
  const { allowed, preferred } = useCampusesWith(employee ? 'employees:edit' : 'employees:create');
  const [v, setV] = useState<FormState>(() => (employee ? fromEmployee(employee) : blank(preferred)));
  const [key, setKey] = useState(false);
  const [busy, setBusy] = useState(false);
  if (open !== key) {
    setKey(open);
    if (open) setV(employee ? fromEmployee(employee) : blank(preferred));
  }
  const set = (patch: Partial<FormState>) => setV((s) => ({ ...s, ...patch }));
  const linkable = [...(options.data?.users ?? []), ...(employee?.user ? [employee.user] : [])];

  const save = async () => {
    setBusy(true);
    try {
      const body = {
        ...v,
        dateOfBirth: v.dateOfBirth || null,
        departmentId: v.departmentId || null,
        designationId: v.designationId || null,
        userId: v.userId || null,
      };
      const res = employee ? await api.patch<{ id: string }>(`/employees/${employee.id}`, body) : await api.post<{ id: string; employeeNumber: string }>('/employees', body);
      toast.success(employee ? 'Employee updated' : `Employee added · ${(res as { employeeNumber?: string }).employeeNumber ?? ''}`);
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      onOpenChange(false);
      onSaved?.(res.id);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the employee.'));
    } finally {
      setBusy(false);
    }
  };

  const field = (id: keyof FormState, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`emp-${id}`}>{label}</Label>
      <Input id={`emp-${id}`} value={v[id]} onChange={(e) => set({ [id]: e.target.value })} {...props} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{employee ? `Edit ${personName(employee)}` : 'Add an employee'}</DialogTitle>
          <DialogDescription>Teaching and non-teaching staff. Salaries are added separately by payroll staff.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('firstName', 'First name')}
          {field('lastName', 'Last name')}
          <div className="grid gap-1.5">
            <Label htmlFor="emp-gender">Gender</Label>
            <NativeSelect id="emp-gender" value={v.gender} onChange={(e) => set({ gender: e.target.value as Gender })}>
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {GENDER_LABELS[g]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {field('dateOfBirth', 'Date of birth (optional)', { type: 'date' })}
          {allowed.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="emp-campus">Campus</Label>
              <NativeSelect id="emp-campus" value={v.campusId} onChange={(e) => set({ campusId: e.target.value })}>
                {allowed.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {field('joinDate', 'Joining date', { type: 'date' })}
          <div className="grid gap-1.5">
            <Label htmlFor="emp-designation">Designation</Label>
            <NativeSelect
              id="emp-designation"
              value={v.designationId}
              onChange={(e) => {
                const d = options.data?.designations.find((x) => x.id === e.target.value);
                set({ designationId: e.target.value, ...(d?.departmentId && !v.departmentId ? { departmentId: d.departmentId } : {}) });
              }}
            >
              <option value="">Not set</option>
              {(options.data?.designations ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="emp-department">Department</Label>
            <NativeSelect id="emp-department" value={v.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
              <option value="">Not set</option>
              {(options.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="emp-type">Employment type</Label>
            <NativeSelect id="emp-type" value={v.employmentType} onChange={(e) => set({ employmentType: e.target.value as EmploymentType })}>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
          {field('qualification', 'Qualification (optional)')}
          {field('email', 'Email (optional)', { type: 'email' })}
          {field('phone', 'Phone (optional)')}
          {field('nationalId', 'National ID (optional)')}
          {field('address', 'Address (optional)')}
          {field('emergencyContactName', 'Emergency contact (optional)')}
          {field('emergencyContactPhone', 'Emergency phone (optional)')}
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="emp-user">Sign-in account (optional)</Label>
            <NativeSelect id="emp-user" value={v.userId} onChange={(e) => set({ userId: e.target.value })}>
              <option value="">No account</option>
              {linkable.map((u) => (
                <option key={u.id} value={u.id}>
                  {personName(u)} · {u.email}
                </option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">Linking an account lets the employee apply for leave and see their payslips.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!v.firstName.trim() || !v.lastName.trim() || !v.joinDate || !v.campusId}>
            {employee ? 'Save changes' : 'Add employee'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
