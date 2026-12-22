'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, DOCUMENT_MAX_BYTES, DOCUMENT_TYPES, documentExtension, fileSizeLabel, type DocumentCategory } from '@school/shared';
import { Button } from '@school/ui/button';
import { Input, NativeSelect } from '@school/ui/form-controls';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { CampusField, Field, FormDialog, PersonPicker, useDialogState, useSave, type PickedPerson } from '@/features/operations/kit';
import { api, downloadFile, errorText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';

interface DocumentRow {
  id: string;
  title: string;
  category: DocumentCategory;
  fileName: string;
  size: number;
  createdAt: string;
  campus: { id: string; name: string };
  student: { id: string; firstName: string; lastName: string; admissionNumber: string } | null;
  employee: { id: string; firstName: string; lastName: string; employeeNumber: string } | null;
  uploadedBy: { firstName: string; lastName: string };
  canDownload: boolean;
  canDelete: boolean;
}

type About = 'CAMPUS' | 'STUDENT' | 'EMPLOYEE';
interface Subject {
  studentId?: string;
  employeeId?: string;
}

function UploadDialog({ subject, open, onOpenChange }: { subject: Subject; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { canAny } = useSession();
  const { allowed, preferred } = useCampusesWith('documents:create');
  const fixed = subject.studentId ?? subject.employeeId;
  const [v, set] = useDialogState<{ file: File | null; title: string; category: DocumentCategory; about: About; campusId: string; person: PickedPerson | null }>(open, () => ({
    file: null,
    title: '',
    category: 'OTHER',
    about: subject.studentId ? 'STUDENT' : subject.employeeId ? 'EMPLOYEE' : 'CAMPUS',
    campusId: preferred,
    person: null,
  }));
  const { busy, save } = useSave('documents');
  const problem = !v.file ? null : !documentExtension(v.file.name) ? 'This file type can’t be stored.' : v.file.size > DOCUMENT_MAX_BYTES ? `This file is ${fileSizeLabel(v.file.size)}. The most allowed is ${fileSizeLabel(DOCUMENT_MAX_BYTES)}.` : null;
  const categories = DOCUMENT_CATEGORIES.filter((c) => c !== 'MEDICAL' || (v.about === 'STUDENT' && canAny('student_medical:view')));
  const submit = () => {
    const form = new FormData();
    form.set('title', v.title);
    form.set('category', v.category);
    if (v.about === 'CAMPUS') form.set('campusId', v.campusId || preferred);
    else form.set(v.about === 'STUDENT' ? 'studentId' : 'employeeId', fixed ?? v.person!.id);
    form.set('file', v.file!);
    return save(() => api.post('/documents', form), 'Document uploaded', 'Could not upload the document.');
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Upload a document"
      description={`PDF, JPG, PNG, WEBP, DOCX or XLSX, up to ${fileSizeLabel(DOCUMENT_MAX_BYTES)}.`}
      submitLabel="Upload"
      busy={busy}
      disabled={!v.file || !!problem || !v.title.trim() || (v.about !== 'CAMPUS' && !fixed && !v.person)}
      onSubmit={submit}
    >
      <Field id="dc-file" label="File" wide>
        <Input
          id="dc-file"
          type="file"
          accept={Object.keys(DOCUMENT_TYPES)
            .map((e) => `.${e}`)
            .join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            set({ file, title: v.title || (file?.name.replace(/\.[^.]+$/, '').slice(0, 150) ?? '') });
          }}
        />
        {problem && <p className="text-sm text-destructive">{problem}</p>}
      </Field>
      <Field id="dc-title" label="Title" wide={!!fixed}>
        <Input id="dc-title" value={v.title} maxLength={150} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      {!fixed && (
        <Field id="dc-about" label="About">
          <NativeSelect
            id="dc-about"
            value={v.about}
            onChange={(e) => {
              const about = (['CAMPUS', 'STUDENT', 'EMPLOYEE'] as const).find((a) => a === e.target.value) ?? 'CAMPUS';
              set({ about, person: null, category: v.category === 'MEDICAL' && about !== 'STUDENT' ? 'OTHER' : v.category });
            }}
          >
            <option value="CAMPUS">The campus</option>
            {canAny('students:view') && <option value="STUDENT">A student</option>}
            {canAny('employees:edit') && <option value="EMPLOYEE">An employee</option>}
          </NativeSelect>
        </Field>
      )}
      <Field id="dc-category" label="Category">
        <NativeSelect id="dc-category" value={v.category} onChange={(e) => set({ category: DOCUMENT_CATEGORIES.find((c) => c === e.target.value) ?? 'OTHER' })}>
          {categories.map((c) => (
            <option key={c} value={c}>
              {DOCUMENT_CATEGORY_LABELS[c]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {v.about === 'CAMPUS' && <CampusField campuses={allowed} value={v.campusId || preferred} onChange={(campusId) => set({ campusId })} />}
      {!fixed && v.about !== 'CAMPUS' && (
        <Field id="dc-person" label={v.about === 'STUDENT' ? 'Student' : 'Employee'} wide>
          <PersonPicker key={v.about} id="dc-person" kind={v.about === 'STUDENT' ? 'student' : 'employee'} value={v.person} onChange={(person) => set({ person })} />
        </Field>
      )}
      {v.about === 'CAMPUS' && <p className="text-xs text-muted-foreground sm:col-span-2">Everyone at the campus with access to documents can see this, teachers included.</p>}
    </FormDialog>
  );
}

/** Documents of the campus, or of one student or employee. */
export function DocumentsTable({ studentId, employeeId }: Subject) {
  const { canAny } = useSession();
  const fixed = studentId ?? employeeId;
  const [category, setCategory] = useState('');
  const [about, setAbout] = useState('');
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<DocumentRow | null>(null);
  const { save } = useSave('documents');
  const columns = useMemo<AppColumnDef<DocumentRow>[]>(
    () => [
      {
        id: 'title',
        header: 'Document',
        meta: { sortField: 'title' },
        cell: (c) => (
          <div className="min-w-0">
            <p className="font-medium break-words">{c.row.original.title}</p>
            <p className="max-w-60 truncate text-xs text-muted-foreground">
              {c.row.original.fileName} · {fileSizeLabel(c.row.original.size)}
            </p>
          </div>
        ),
      },
      { id: 'category', header: 'Category', meta: { className: 'hidden sm:table-cell' }, cell: (c) => DOCUMENT_CATEGORY_LABELS[c.row.original.category] },
      ...(fixed
        ? []
        : [
            {
              id: 'about',
              header: 'About',
              cell: (c) => {
                const { student, employee, campus } = c.row.original;
                const person = student ?? employee;
                if (!person) return campus.name;
                return (
                  <Link href={student ? `/students/${student.id}` : `/hr/employees/${person.id}`} className="hover:underline">
                    {person.firstName} {person.lastName}
                  </Link>
                );
              },
            } satisfies AppColumnDef<DocumentRow>,
          ]),
      {
        id: 'uploaded',
        header: 'Uploaded',
        meta: { className: 'hidden md:table-cell', sortField: 'createdAt' },
        cell: (c) => (
          <div>
            <p>{formatDate(c.row.original.createdAt)}</p>
            <p className="text-xs text-muted-foreground">
              {c.row.original.uploadedBy.firstName} {c.row.original.uploadedBy.lastName}
            </p>
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: (c) => {
          const d = c.row.original;
          return (
            <div className="flex justify-end">
              {d.canDownload && (
                <Button size="sm" variant="ghost" aria-label={`Download ${d.title}`} onClick={() => void downloadFile(`/documents/${d.id}/download`, {}, d.fileName).catch((e: unknown) => toast.error(errorText(e, 'Could not download the document.')))}>
                  <Download />
                </Button>
              )}
              {d.canDelete && (
                <Button size="sm" variant="ghost" aria-label={`Delete ${d.title}`} onClick={() => setRemoving(d)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [fixed],
  );
  return (
    <div className="space-y-3">
      {canAny('documents:create') && (
        <div className="flex justify-end">
          <Button variant={fixed ? 'outline' : 'default'} onClick={() => setOpen(true)}>
            <Upload /> Upload
          </Button>
        </div>
      )}
      <DataTable
        endpoint="/documents"
        queryKey={['documents', fixed ?? 'all']}
        columns={columns}
        params={{ studentId, employeeId, category: category || undefined, about: about || undefined }}
        searchPlaceholder={fixed ? 'Title or file name…' : 'Title, file or person…'}
        emptyTitle="No documents"
        toolbar={
          <>
            <NativeSelect aria-label="Document category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-44">
              <option value="">All categories</option>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {DOCUMENT_CATEGORY_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
            {!fixed && (
              <NativeSelect aria-label="About whom" value={about} onChange={(e) => setAbout(e.target.value)} className="w-40">
                <option value="">About anyone</option>
                <option value="CAMPUS">The campus</option>
                <option value="STUDENT">Students</option>
                <option value="EMPLOYEE">Employees</option>
              </NativeSelect>
            )}
          </>
        }
      />
      <UploadDialog subject={{ studentId, employeeId }} open={open} onOpenChange={setOpen} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this document?"
        description={`${removing?.title ?? ''} is deleted for good, with its file.`}
        confirmLabel="Delete document"
        destructive
        onConfirm={() => save(() => api.delete(`/documents/${removing!.id}`), 'Document deleted', 'Could not delete the document.')}
      />
    </div>
  );
}
