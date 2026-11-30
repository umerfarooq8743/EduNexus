'use client';

import { useMemo, useState } from 'react';
import {
  useFieldArray,
  useForm,
  type FieldValues,
  type Resolver,
  type UseFormReturn,
} from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { WEEKDAYS, WEEKDAY_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Checkbox, Input, Label, NativeSelect, Switch, Textarea } from '@school/ui/form-controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import { applyServerErrors, Field, FormError } from '@/components/form';
import type { EntityConfig, FieldSpec, Row } from './config';

function errorOf(form: UseFormReturn<FieldValues>, name: string): string | undefined {
  const parts = name.split('.');
  let cur: unknown = form.formState.errors;
  for (const p of parts) cur = (cur as Record<string, unknown> | undefined)?.[p];
  return (cur as { message?: string } | undefined)?.message;
}

/** Options for relation dropdowns, fetched within the current campus context. */
function RelationSelect({
  field,
  form,
  id,
  describedBy,
  invalid,
}: {
  field: Extract<FieldSpec, { type: 'relation' }>;
  form: UseFormReturn<FieldValues>;
  id: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  const { campusId } = useSession();
  const { data, isLoading } = useQuery({
    queryKey: ['relation', field.endpoint, field.params, campusId],
    queryFn: () =>
      api.get<Paginated<Row>>(field.endpoint, { pageSize: 100, isActive: true, ...field.params }),
  });
  return (
    <NativeSelect
      id={id}
      aria-describedby={describedBy}
      aria-invalid={invalid}
      disabled={isLoading}
      {...form.register(field.name, { setValueAs: (v: string) => (v === '' ? null : v) })}
    >
      <option value="">{isLoading ? 'Loading…' : (field.emptyLabel ?? 'Select…')}</option>
      {data?.items.map((r) => {
        const campus = (r['campus'] as { name?: string } | undefined)?.name;
        const parent = (r['schoolClass'] as { name?: string } | undefined)?.name;
        return (
          <option key={r.id} value={r.id}>
            {parent ? `${parent} – ` : ''}
            {String(r[field.labelKey])}
            {campus ? ` (${campus})` : ''}
          </option>
        );
      })}
    </NativeSelect>
  );
}

function BandsEditor({ form }: { form: UseFormReturn<FieldValues> }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'bands' });
  const rootError =
    errorOf(form, 'bands') ??
    (form.formState.errors['bands'] as { root?: { message?: string } } | undefined)?.root?.message;
  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-[70px_1fr_1fr_80px_1fr_70px_36px] gap-2 px-1 text-xs font-medium text-muted-foreground md:grid">
        <span>Grade</span>
        <span>Min %</span>
        <span>Max %</span>
        <span>Points</span>
        <span>Remark</span>
        <span>Passing</span>
        <span />
      </div>
      {fields.map((f, i) => (
        <div
          key={f.id}
          className="grid grid-cols-2 gap-2 rounded-lg border p-2 md:grid-cols-[70px_1fr_1fr_80px_1fr_70px_36px] md:border-0 md:p-0"
        >
          <Input
            aria-label={`Grade ${i + 1}`}
            {...form.register(`bands.${i}.grade`)}
            aria-invalid={!!errorOf(form, `bands.${i}.grade`)}
          />
          <Input
            aria-label="Minimum percent"
            type="number"
            step="0.01"
            {...form.register(`bands.${i}.minPercent`, { valueAsNumber: true })}
            aria-invalid={!!errorOf(form, `bands.${i}.minPercent`)}
          />
          <Input
            aria-label="Maximum percent"
            type="number"
            step="0.01"
            {...form.register(`bands.${i}.maxPercent`, { valueAsNumber: true })}
            aria-invalid={!!errorOf(form, `bands.${i}.maxPercent`)}
          />
          <Input
            aria-label="Grade point"
            type="number"
            step="0.01"
            {...form.register(`bands.${i}.gradePoint`, {
              setValueAs: (v: string) => (v === '' ? null : Number(v)),
            })}
          />
          <Input aria-label="Remark" {...form.register(`bands.${i}.remark`)} />
          <div className="flex items-center">
            <Checkbox
              aria-label="Passing grade"
              checked={form.watch(`bands.${i}.isPassing`) as boolean}
              onCheckedChange={(v) =>
                form.setValue(`bands.${i}.isPassing`, v === true, { shouldDirty: true })
              }
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => remove(i)}
            aria-label={`Remove grade ${i + 1}`}
          >
            <Trash2 />
          </Button>
          {(errorOf(form, `bands.${i}.minPercent`) ??
            errorOf(form, `bands.${i}.maxPercent`) ??
            errorOf(form, `bands.${i}.grade`)) && (
            <p className="col-span-full text-xs text-destructive">
              {errorOf(form, `bands.${i}.minPercent`) ??
                errorOf(form, `bands.${i}.maxPercent`) ??
                errorOf(form, `bands.${i}.grade`)}
            </p>
          )}
        </div>
      ))}
      {rootError && <p className="text-xs text-destructive">{rootError}</p>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          append({
            grade: '',
            minPercent: 0,
            maxPercent: 0,
            gradePoint: null,
            remark: '',
            isPassing: true,
          })
        }
      >
        <Plus /> Add band
      </Button>
    </div>
  );
}

function FieldControl({ field, form }: { field: FieldSpec; form: UseFormReturn<FieldValues> }) {
  const { campuses } = useSession();
  const error = errorOf(form, field.name);
  const required = 'required' in field ? field.required : false;

  if (field.type === 'switch') {
    return (
      <div
        className={cn(
          'flex items-start justify-between gap-4 rounded-lg border p-3',
          field.span === 2 && 'sm:col-span-2',
        )}
      >
        <div className="space-y-0.5">
          <Label htmlFor={`f-${field.name}`}>{field.label}</Label>
          {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
        </div>
        <Switch
          id={`f-${field.name}`}
          checked={!!form.watch(field.name)}
          onCheckedChange={(v) => form.setValue(field.name, v, { shouldDirty: true })}
        />
      </div>
    );
  }
  if (field.type === 'bands') {
    return (
      <div className="space-y-2 sm:col-span-2">
        <Label>{field.label}</Label>
        <BandsEditor form={form} />
      </div>
    );
  }
  if (field.type === 'weekdays') {
    const selected = (form.watch(field.name) as string[] | undefined) ?? [];
    return (
      <fieldset className={cn('space-y-2', field.span === 2 && 'sm:col-span-2')}>
        <legend className="mb-2 text-sm font-medium">{field.label}</legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((d) => {
            const on = selected.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  form.setValue(
                    field.name,
                    on ? selected.filter((x) => x !== d) : [...selected, d],
                    { shouldDirty: true, shouldValidate: true },
                  )
                }
                className={cn(
                  'h-8 rounded-md border px-3 text-sm font-medium transition',
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-card hover:bg-accent',
                )}
              >
                {WEEKDAY_LABELS[d].slice(0, 3)}
              </button>
            );
          })}
        </div>
        {error && <p className="text-xs font-medium text-destructive">{error}</p>}
      </fieldset>
    );
  }

  return (
    <Field
      label={field.label}
      error={error}
      hint={'hint' in field ? field.hint : undefined}
      required={required}
      className={cn(field.span === 2 && 'sm:col-span-2')}
    >
      {(p) => {
        switch (field.type) {
          case 'textarea':
            return <Textarea {...p} rows={3} {...form.register(field.name)} />;
          case 'number':
            return (
              <Input
                {...p}
                type="number"
                min={field.min}
                max={field.max}
                step={field.step ?? 1}
                {...form.register(field.name, {
                  setValueAs: (v: string) => (v === '' || v === null ? null : Number(v)),
                })}
              />
            );
          case 'date':
            return <Input {...p} type="date" {...form.register(field.name)} />;
          case 'time':
            return <Input {...p} type="time" {...form.register(field.name)} />;
          case 'color':
            return (
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`${field.label} picker`}
                  className="size-9 cursor-pointer rounded-md border bg-card p-1"
                  {...form.register(field.name)}
                />
                <Input {...p} {...form.register(field.name)} className="font-mono" />
              </div>
            );
          case 'select':
            return (
              <NativeSelect {...p} {...form.register(field.name)}>
                {field.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            );
          case 'relation':
            return (
              <RelationSelect
                field={field}
                form={form}
                id={p.id}
                describedBy={p['aria-describedby']}
                invalid={p['aria-invalid']}
              />
            );
          case 'campus':
            return (
              <NativeSelect
                {...p}
                {...form.register(field.name, { setValueAs: (v: string) => (v === '' ? null : v) })}
              >
                <option value="">{field.allowAll ? 'All campuses' : 'Select campus…'}</option>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            );
          default:
            return (
              <Input
                {...p}
                placeholder={'placeholder' in field ? field.placeholder : undefined}
                {...form.register(field.name)}
              />
            );
        }
      }}
    </Field>
  );
}

function initialValues(
  config: EntityConfig,
  record: Row | null,
  defaultCampus: string | null,
): Record<string, unknown> {
  if (!record) {
    const values = { ...config.defaults };
    if ('campusId' in values && defaultCampus && !values['campusId'])
      values['campusId'] = defaultCampus;
    return values;
  }
  const values: Record<string, unknown> = {};
  for (const f of config.fields) {
    if (f.createOnly) continue;
    const raw = record[f.name];
    if (f.type === 'bands') {
      values[f.name] = ((raw as Record<string, unknown>[]) ?? []).map((b) => ({
        grade: b['grade'],
        minPercent: b['minPercent'],
        maxPercent: b['maxPercent'],
        gradePoint: b['gradePoint'],
        remark: b['remark'] ?? '',
        isPassing: b['isPassing'],
      }));
    } else
      values[f.name] =
        raw ??
        (f.type === 'relation' || f.type === 'campus' ? null : f.type === 'switch' ? false : '');
  }
  return values;
}

export function EntityFormDialog({
  config,
  record,
  open,
  onOpenChange,
}: {
  config: EntityConfig;
  record: Row | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { selectedCampus } = useSession();
  const [formError, setFormError] = useState<string>();
  const isEdit = record !== null;
  const schema = isEdit ? config.updateSchema : config.createSchema;
  const defaults = useMemo(
    () => initialValues(config, record, selectedCampus?.id ?? null),
    [config, record, selectedCampus],
  );

  const form = useForm<FieldValues>({
    // Generic, config-driven form: the schema is selected at runtime per entity.
    resolver: zodResolver(schema as never) as unknown as Resolver<FieldValues>,
    defaultValues: defaults,
    values: open ? defaults : undefined,
    resetOptions: { keepDirtyValues: false },
  });

  const mutation = useMutation({
    mutationFn: (values: FieldValues) =>
      isEdit
        ? api.patch<Row>(`/master-data/${config.key}/${record.id}`, values)
        : api.post<Row>(`/master-data/${config.key}`, values),
    onSuccess: async () => {
      toast.success(
        `${config.singular.charAt(0).toUpperCase()}${config.singular.slice(1)} ${isEdit ? 'updated' : 'created'}`,
      );
      await queryClient.invalidateQueries({ queryKey: ['master-data', config.key] });
      await queryClient.invalidateQueries({ queryKey: ['relation'] });
      onOpenChange(false);
    },
    meta: { silent: true },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      await mutation.mutateAsync(values);
    } catch (e) {
      if (!applyServerErrors(form, e))
        setFormError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  });

  const fields = config.fields.filter((f) => !(isEdit && f.createOnly));
  const width =
    config.dialogWidth === 'xl'
      ? 'max-w-3xl'
      : config.dialogWidth === 'lg'
        ? 'max-w-2xl'
        : 'max-w-xl';

  return (
    <Dialog open={open} onOpenChange={(o) => !form.formState.isSubmitting && onOpenChange(o)}>
      <DialogContent className={width}>
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${config.singular}` : `New ${config.singular}`}</DialogTitle>
          <DialogDescription>{config.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <FormError message={formError} />
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((f) => (
              <FieldControl key={f.name} field={f} form={form} />
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              {isEdit ? 'Save changes' : `Create ${config.singular}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
