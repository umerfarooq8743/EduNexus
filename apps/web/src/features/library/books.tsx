'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Barcode, Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { LIBRARY_COPY_STATUS_LABELS, type LibraryCopyStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Skeleton } from '@school/ui/display';
import { Checkbox, Input, Label, NativeSelect, Switch } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DataTable, type AppColumnDef } from '@/components/data-table';
import { useCampusesWith } from '@/features/admissions/dialogs';
import { useMoney } from '@/features/fees/shared';
import { CampusField, Field, FormDialog, numOrNull, orNull, useDialogState, useSave } from '@/features/operations/kit';
import { ApiError, api, errorText } from '@/lib/api';
import { booksTemplate, readBooksCsv, type BooksImportResult } from '@/lib/books-import';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { LibraryBook, LibraryBookDetail, LibraryBookRow } from './types';

function BookDialog({ book, open, onOpenChange }: { book: LibraryBook | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('library:create');
  const [v, set] = useDialogState(open, () => ({
    campusId: preferred,
    title: book?.title ?? '',
    author: book?.author ?? '',
    isbn: book?.isbn ?? '',
    publisher: book?.publisher ?? '',
    category: book?.category ?? '',
    shelf: book?.shelf ?? '',
    price: book?.price == null ? '' : String(book.price),
    copies: '1',
    isActive: book?.isActive ?? true,
  }));
  const { busy, save } = useSave('library');
  const submit = () => {
    const body = { title: v.title, author: v.author, isbn: orNull(v.isbn), publisher: orNull(v.publisher), category: orNull(v.category), shelf: orNull(v.shelf), price: numOrNull(v.price) };
    return book
      ? save(() => api.put(`/library/books/${book.id}`, { ...body, isActive: v.isActive }), 'Book updated')
      : save(() => api.post('/library/books', { ...body, campusId: v.campusId || preferred, copies: Number(v.copies) }), 'Book added');
  };
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={book ? 'Edit book' : 'Add a book'} description={book ? undefined : 'Each copy gets its own number, which you use to issue and return it.'} busy={busy} disabled={!v.title.trim() || !v.author.trim()} onSubmit={submit}>
      {!book && <CampusField campuses={allowed} value={v.campusId || preferred} onChange={(campusId) => set({ campusId })} />}
      <Field id="bk-title" label="Title" wide>
        <Input id="bk-title" value={v.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field id="bk-author" label="Author">
        <Input id="bk-author" value={v.author} onChange={(e) => set({ author: e.target.value })} />
      </Field>
      <Field id="bk-isbn" label="ISBN (optional)">
        <Input id="bk-isbn" value={v.isbn} onChange={(e) => set({ isbn: e.target.value })} />
      </Field>
      <Field id="bk-publisher" label="Publisher (optional)">
        <Input id="bk-publisher" value={v.publisher} onChange={(e) => set({ publisher: e.target.value })} />
      </Field>
      <Field id="bk-category" label="Category (optional)">
        <Input id="bk-category" value={v.category} onChange={(e) => set({ category: e.target.value })} />
      </Field>
      <Field id="bk-shelf" label="Shelf (optional)">
        <Input id="bk-shelf" value={v.shelf} onChange={(e) => set({ shelf: e.target.value })} />
      </Field>
      <Field id="bk-price" label="Price (optional)">
        <Input id="bk-price" type="number" min="0" step="0.01" value={v.price} onChange={(e) => set({ price: e.target.value })} />
      </Field>
      {book ? (
        <div className="flex items-center gap-2">
          <Switch id="bk-active" checked={v.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <Label htmlFor="bk-active">Can be lent</Label>
        </div>
      ) : (
        <Field id="bk-copies" label="Copies">
          <Input id="bk-copies" type="number" min="0" max="200" value={v.copies} onChange={(e) => set({ copies: e.target.value })} />
        </Field>
      )}
    </FormDialog>
  );
}

function CopiesDialog({ bookId, open, onOpenChange }: { bookId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, set] = useDialogState(open, () => ({ count: '1', accessionNumber: '' }));
  const { busy, save } = useSave('library');
  const own = v.accessionNumber.trim() !== '';
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add copies"
      description="Numbers are created for you. If a copy already has a label, enter its number instead."
      busy={busy}
      disabled={!own && !(Number(v.count) > 0)}
      onSubmit={() => save(() => api.post(`/library/books/${bookId}/copies`, own ? { accessionNumber: v.accessionNumber } : { count: Number(v.count) }), 'Copies added')}
    >
      <Field id="cp-count" label="How many">
        <Input id="cp-count" type="number" min="1" max="200" value={own ? '1' : v.count} disabled={own} onChange={(e) => set({ count: e.target.value })} />
      </Field>
      <Field id="cp-number" label="Existing number (optional)">
        <Input id="cp-number" value={v.accessionNumber} onChange={(e) => set({ accessionNumber: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

const COPY_VARIANT: Record<LibraryCopyStatus, 'success' | 'info' | 'destructive' | 'muted'> = { AVAILABLE: 'success', ON_LOAN: 'info', LOST: 'destructive', WITHDRAWN: 'muted' };

function BookPanel({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit: (b: LibraryBook) => void }) {
  const { canAny } = useSession();
  const money = useMoney();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { busy, save } = useSave('library');
  const q = useQuery({ queryKey: ['library', 'book', id], queryFn: () => api.get<LibraryBookDetail>(`/library/books/${id}`), enabled: id !== null });
  const b = q.data;
  return (
    <>
      <Dialog open={id !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{b?.title ?? 'Book'}</DialogTitle>
            <DialogDescription>{b ? [b.author, b.publisher, b.isbn, b.shelf ? `Shelf ${b.shelf}` : null, b.price == null ? null : money(b.price), b.campus.name].filter(Boolean).join(' · ') : 'Loading…'}</DialogDescription>
          </DialogHeader>
          {q.isLoading && <Skeleton className="h-40" />}
          {b && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {canAny('library:create') && (
                  <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                    <Plus /> Add copies
                  </Button>
                )}
                {canAny('library:edit') && (
                  <Button size="sm" variant="outline" onClick={() => onEdit(b)}>
                    <Pencil /> Edit
                  </Button>
                )}
                {canAny('library:delete') && (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
                    <Trash2 /> Delete
                  </Button>
                )}
                {b.copies.length > 0 && (
                  <Button size="sm" variant="outline" asChild>
                    <Link href={picked.size ? `/library/labels?copies=${[...picked].join(',')}` : `/library/labels?books=${b.id}`}>
                      <Barcode /> {picked.size ? `Print ${picked.size} ${picked.size === 1 ? 'label' : 'labels'}` : 'Print all labels'}
                    </Link>
                  </Button>
                )}
              </div>
              {b.copies.length === 0 && <p className="text-sm text-muted-foreground">No copies yet.</p>}
              <ul className="divide-y rounded-md border text-sm">
                {b.copies.map((c) => {
                  const who = c.loan?.student ?? c.loan?.employee;
                  return (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <Checkbox
                        aria-label={`Label for ${c.accessionNumber}`}
                        checked={picked.has(c.id)}
                        onCheckedChange={(on) => {
                          const next = new Set(picked);
                          if (on === true) next.add(c.id);
                          else next.delete(c.id);
                          setPicked(next);
                        }}
                      />
                      <div className="mr-auto">
                        <p className="font-medium">{c.accessionNumber}</p>
                        {c.loan && who && (
                          <p className="text-xs text-muted-foreground">
                            {who.firstName} {who.lastName} · due {formatDate(c.loan.dueDate)}
                          </p>
                        )}
                        {c.note && <p className="text-xs text-muted-foreground">{c.note}</p>}
                      </div>
                      {canAny('library:edit') && c.status !== 'ON_LOAN' ? (
                        <NativeSelect
                          aria-label={`Status of ${c.accessionNumber}`}
                          className="w-36"
                          value={c.status}
                          disabled={busy}
                          onChange={(e) => void save(() => api.patch(`/library/copies/${c.id}`, { status: e.target.value, note: c.note }), 'Copy updated')}
                        >
                          {(['AVAILABLE', 'LOST', 'WITHDRAWN'] as const).map((s) => (
                            <option key={s} value={s}>
                              {LIBRARY_COPY_STATUS_LABELS[s]}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <Badge variant={COPY_VARIANT[c.status]}>{LIBRARY_COPY_STATUS_LABELS[c.status]}</Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {b && <CopiesDialog bookId={b.id} open={adding} onOpenChange={setAdding} />}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Delete this book?"
        description="The book and its copies are removed. A book that has been lent before can’t be deleted."
        confirmLabel="Delete book"
        destructive
        onConfirm={async () => {
          if (await save(() => api.delete(`/library/books/${id}`), 'Book deleted', 'Could not delete the book.')) onClose();
        }}
      />
    </>
  );
}

interface ImportCheck {
  books: number;
  copies: number;
  skipped: number[];
}

/** Reads a CSV file, has the server check every row, and saves only when all of them are fine. */
function ImportBooksDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { allowed, preferred } = useCampusesWith('library:create');
  const { busy, save } = useSave('library');
  const [v, set] = useDialogState(open, () => ({ campusId: preferred, file: null as BooksImportResult | null, check: null as ImportCheck | null, errors: [] as string[], checking: false }));
  const inspect = async (campusId: string, file: BooksImportResult | null) => {
    set({ campusId, file, check: null, errors: file?.errors ?? [], checking: false });
    if (!file || file.errors.length) return;
    set({ checking: true });
    try {
      set({ check: await api.post<ImportCheck>('/library/books/import', { campusId, rows: file.books, dryRun: true }) });
    } catch (e) {
      const issues = e instanceof ApiError ? e.issues : [];
      set({ errors: issues.length ? issues.map((i) => `Row ${file.lines[Number(i.path.split('.')[1])] ?? '?'}: ${i.message}`) : [errorText(e, 'The file could not be checked.')] });
    } finally {
      set({ checking: false });
    }
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob(['\ufeff', booksTemplate()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'library-books-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Import books from CSV"
      description="One row per title. Give the number of copies to have them numbered, or the numbers already written on the books. Titles already in the catalogue are skipped."
      submitLabel={v.check?.books ? `Import ${v.check.books} ${v.check.books === 1 ? 'book' : 'books'}` : 'Import'}
      busy={busy}
      disabled={!v.check?.books || v.checking}
      onSubmit={() => save(() => api.post('/library/books/import', { campusId: v.campusId, rows: v.file!.books }), 'Books imported', 'Could not import the books.')}
    >
      <CampusField campuses={allowed} value={v.campusId} onChange={(campusId) => void inspect(campusId, v.file)} />
      <Field id="ib-file" label="CSV file" wide>
        <Input id="ib-file" type="file" accept=".csv,text/csv" onChange={async (e) => void inspect(v.campusId, e.target.files?.[0] ? readBooksCsv(await e.target.files[0].text()) : null)} />
      </Field>
      <div className="space-y-3 sm:col-span-2">
        <Button type="button" variant="link" className="h-auto p-0" onClick={template}>
          <Download /> Download the template
        </Button>
        {v.checking && <Skeleton className="h-12" />}
        {v.errors.length > 0 && (
          <Alert variant="destructive">
            <div className="space-y-1">
              <p className="font-medium">{v.errors.length === 1 ? '1 problem' : `${v.errors.length} problems`}. Fix the file and choose it again; nothing was imported.</p>
              <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-4 text-sm">
                {v.errors.slice(0, 50).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          </Alert>
        )}
        {v.check && (
          <Alert variant="info">
            <span>
              {v.check.books} new {v.check.books === 1 ? 'book' : 'books'} with {v.check.copies} {v.check.copies === 1 ? 'copy' : 'copies'}.{v.check.skipped.length > 0 && ` ${v.check.skipped.length} already in the catalogue will be skipped.`}
            </span>
          </Alert>
        )}
      </div>
    </FormDialog>
  );
}

export function BooksTab() {
  const { canAny } = useSession();
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryBook | null>(null);
  const [importing, setImporting] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const columns = useMemo<AppColumnDef<LibraryBookRow>[]>(
    () => [
      {
        id: 'pick',
        header: '',
        cell: (c) => (
          // Clicking the box must not open the book.
          <div onClick={(e) => e.stopPropagation()}>
            <Checkbox
              aria-label={`Labels for ${c.row.original.title}`}
              checked={chosen.has(c.row.original.id)}
              onCheckedChange={(on) =>
                setChosen((old) => {
                  const next = new Set(old);
                  if (on === true) next.add(c.row.original.id);
                  else next.delete(c.row.original.id);
                  return next;
                })
              }
            />
          </div>
        ),
      },
      {
        id: 'title',
        header: 'Book',
        meta: { sortField: 'title' },
        cell: (c) => (
          <div>
            <p className="font-medium">{c.row.original.title}</p>
            <p className="text-xs text-muted-foreground">{c.row.original.author}</p>
            {!c.row.original.isActive && <Badge variant="muted">Inactive</Badge>}
          </div>
        ),
      },
      { id: 'category', header: 'Category', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.category ?? '—' },
      { id: 'shelf', header: 'Shelf', meta: { className: 'hidden md:table-cell' }, cell: (c) => c.row.original.shelf ?? '—' },
      {
        id: 'available',
        header: 'Available',
        meta: { className: 'text-right' },
        cell: (c) => (
          <span className="tabular-nums">
            {c.row.original.availableCount} of {c.row.original.copyCount}
          </span>
        ),
      },
    ],
    [chosen],
  );
  return (
    <div className="space-y-3">
      {(canAny('library:create') || chosen.size > 0) && (
        <div className="flex flex-wrap justify-end gap-2">
          {chosen.size > 0 && (
            <Button variant="outline" asChild>
              <Link href={`/library/labels?books=${[...chosen].join(',')}`}>
                <Barcode /> Print labels for {chosen.size} {chosen.size === 1 ? 'book' : 'books'}
              </Link>
            </Button>
          )}
          {canAny('library:create') && (
            <>
              <Button variant="outline" onClick={() => setImporting(true)}>
            <Upload /> Import books
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus /> Add book
          </Button>
            </>
          )}
        </div>
      )}
      <DataTable
        endpoint="/library/books"
        queryKey={['library', 'books']}
        columns={columns}
        params={{ available: available ? 'true' : undefined }}
        searchPlaceholder="Title, author, ISBN or copy number…"
        emptyTitle="No books"
        emptyDescription="Add books to start lending them."
        onRowClick={(b) => setViewing(b.id)}
        toolbar={
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={available} onCheckedChange={setAvailable} aria-label="Only available books" /> Only available
          </label>
        }
      />
      <BookPanel
        id={viewing}
        onClose={() => setViewing(null)}
        onEdit={(b) => {
          setEditing(b);
          setOpen(true);
        }}
      />
      <BookDialog book={editing} open={open} onOpenChange={setOpen} />
      <ImportBooksDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}
