'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, FileUp, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { STUDENT_IMPORT_FIELDS, type StudentImportRow } from '@school/validation';
import { Button } from '@school/ui/button';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@school/ui/display';
import { Label, NativeSelect } from '@school/ui/form-controls';
import { api } from '@/lib/api';
import { applyMapping, guessMapping, parseCsv, toCsv } from '@/lib/csv';
import { formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { useCampusesWith } from '@/features/admissions/dialogs';

type Field = keyof StudentImportRow;
type DateFormat = 'YMD' | 'DMY' | 'MDY';

const FIELD_INFO: Record<Field, { label: string; required?: boolean; aliases: readonly string[] }> = {
  firstName: { label: 'First name', required: true, aliases: ['first name', 'student first name', 'given name'] },
  lastName: { label: 'Last name', required: true, aliases: ['last name', 'surname', 'family name'] },
  gender: { label: 'Gender', required: true, aliases: ['sex'] },
  dateOfBirth: { label: 'Date of birth', required: true, aliases: ['dob', 'birth date', 'date of birth'] },
  className: { label: 'Class', required: true, aliases: ['class', 'grade', 'class name'] },
  sectionName: { label: 'Section', required: true, aliases: ['section', 'section name'] },
  admissionNumber: { label: 'Admission number', aliases: ['admission no', 'admission number', 'adm no', 'gr no'] },
  admissionDate: { label: 'Admission date', aliases: ['admission date', 'date of admission'] },
  rollNumber: { label: 'Roll number', aliases: ['roll no', 'roll number', 'roll'] },
  guardianFirstName: { label: 'Guardian first name', required: true, aliases: ['guardian first name', 'father first name', 'parent first name'] },
  guardianLastName: { label: 'Guardian last name', required: true, aliases: ['guardian last name', 'father last name', 'parent last name'] },
  guardianPhone: { label: 'Guardian phone', required: true, aliases: ['guardian phone', 'father phone', 'parent phone', 'mobile', 'contact'] },
  guardianEmail: { label: 'Guardian email', aliases: ['guardian email', 'parent email', 'father email'] },
  guardianRelationship: { label: 'Guardian relationship', required: true, aliases: ['relationship', 'relation', 'guardian relation'] },
  email: { label: 'Student email', aliases: ['student email', 'email'] },
  phone: { label: 'Student phone', aliases: ['student phone', 'phone'] },
  city: { label: 'City', aliases: ['city', 'town'] },
};
const ALIASES = Object.fromEntries(STUDENT_IMPORT_FIELDS.map((f) => [f, FIELD_INFO[f].aliases])) as Record<Field, readonly string[]>;
const DATE_FIELDS: Field[] = ['dateOfBirth', 'admissionDate'];
const GENDER_SHORT: Record<string, string> = { M: 'MALE', F: 'FEMALE', BOY: 'MALE', GIRL: 'FEMALE' };

/** Convert the chosen spreadsheet date format to ISO; leaves unparseable values for the server to reject. */
function toIsoDate(v: string, format: DateFormat): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/);
  if (!m) return v;
  const [a, b, c] = [m[1]!, m[2]!, m[3]!];
  const [y, mo, d] = format === 'YMD' ? [a, b, c] : format === 'DMY' ? [c, b, a] : [c, a, b];
  if (y.length !== 4) return v;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

interface ImportResult {
  totalRows: number;
  validRows: number;
  failedRows: number;
  errors: { row: number; field: string | null; message: string }[];
  preview: (StudentImportRow & { row: number })[];
  dryRun: boolean;
  imported: number;
  jobId: string | null;
}
interface ImportJob {
  id: string;
  fileName: string;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  status: string;
  createdAt: string;
  createdBy: { firstName: string; lastName: string } | null;
}

export default function StudentImportPage() {
  const router = useRouter();
  const { canAny } = useSession();
  const queryClient = useQueryClient();
  const { allowed, preferred } = useCampusesWith('students:import');
  const [campusId, setCampusId] = useState(preferred);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<Field, number> | null>(null);
  const [dateFormat, setDateFormat] = useState<DateFormat>('DMY');
  const [result, setResult] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const history = useQuery({
    queryKey: ['students', 'imports'],
    queryFn: () => api.get<ImportJob[]>('/students/imports'),
    enabled: canAny('students:import'),
  });

  const rows = useMemo(() => {
    if (!mapping) return [];
    return applyMapping(data, mapping).map((r) => {
      const out: Record<string, string | null> = { ...r };
      for (const f of DATE_FIELDS) if (out[f]) out[f] = toIsoDate(out[f], dateFormat);
      if (out.gender) out.gender = GENDER_SHORT[out.gender.toUpperCase()] ?? out.gender;
      return out;
    });
  }, [data, mapping, dateFormat]);
  const missingRequired = mapping ? STUDENT_IMPORT_FIELDS.filter((f) => FIELD_INFO[f].required && mapping[f] < 0) : [];

  const run = useMutation({
    mutationFn: (dryRun: boolean) => api.post<ImportResult>('/students/import', { campusId: campusId || preferred, fileName, rows, dryRun }),
    onSuccess: async (r) => {
      setResult(r);
      if (!r.dryRun) {
        await queryClient.invalidateQueries({ queryKey: ['students'] });
        await queryClient.invalidateQueries({ queryKey: ['academics', 'options'] });
        if (r.imported > 0) toast.success(`${r.imported} students imported`);
        else toast.error('Nothing was imported. Fix the errors and try again.');
      }
    },
    onError: (e) => toast.error(e.message),
  });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) {
      toast.error('Save the spreadsheet as "CSV UTF-8" and upload the .csv file.');
      return;
    }
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) {
      toast.error('The file needs a header row and at least one student.');
      return;
    }
    const [head, ...body] = parsed;
    setFileName(file.name);
    setHeaders(head!);
    setData(body);
    setMapping(guessMapping(head!, ALIASES));
    setResult(null);
  };

  const downloadTemplate = () => {
    const csv = toCsv([
      STUDENT_IMPORT_FIELDS.map((f) => FIELD_INFO[f].label),
      ['Ayesha', 'Khan', 'Female', '14/03/2016', 'Grade 4', 'A', '', '', '', 'Imran', 'Khan', '+92 300 1234567', '', 'Father', '', '', 'Karachi'],
    ]);
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'student-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!canAny('students:import')) {
    return (
      <>
        <PageHeader title="Import students" />
        <Alert variant="destructive">You do not have permission to import students.</Alert>
      </>
    );
  }

  const committed = result && !result.dryRun && result.imported > 0;

  return (
    <>
      <PageHeader
        title="Import students"
        description="Bulk-admit students from a CSV file. Every row is validated first; the import saves all rows or none."
        actions={
          <>
            <Button variant="ghost" asChild>
              <Link href="/students">
                <ArrowLeft /> Students
              </Link>
            </Button>
            <Button variant="outline" onClick={downloadTemplate}>
              <Download /> Template
            </Button>
          </>
        }
      />
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Choose the file</CardTitle>
            <CardDescription>
              CSV only. In Excel use <strong>File → Save As → CSV UTF-8</strong>. Up to 2,000 rows. Classes and sections are matched by name or code at the chosen campus.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            {allowed.length > 1 && (
              <div className="grid gap-1.5">
                <Label htmlFor="imp-campus">Campus</Label>
                <NativeSelect id="imp-campus" value={campusId} onChange={(e) => (setCampusId(e.target.value), setResult(null))} className="w-56">
                  {allowed.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => (void onFile(e.target.files?.[0]), (e.target.value = ''))} />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <FileUp /> {fileName ? 'Choose another file' : 'Choose CSV file'}
            </Button>
            {fileName && (
              <p className="pb-2 text-sm text-muted-foreground">
                {fileName} · {data.length} rows
              </p>
            )}
          </CardContent>
        </Card>

        {mapping && !committed && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">2. Match the columns</CardTitle>
              <CardDescription>Columns were matched by their headers. Check them before validating.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {STUDENT_IMPORT_FIELDS.map((f) => (
                  <div key={f} className="grid gap-1.5">
                    <Label htmlFor={`map-${f}`}>
                      {FIELD_INFO[f].label}
                      {FIELD_INFO[f].required && <span className="text-destructive"> *</span>}
                    </Label>
                    <NativeSelect
                      id={`map-${f}`}
                      value={mapping[f]}
                      onChange={(e) => (setMapping({ ...mapping, [f]: Number(e.target.value) }), setResult(null))}
                      aria-invalid={FIELD_INFO[f].required && mapping[f] < 0}
                    >
                      <option value={-1}>— Not in file —</option>
                      {headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `Column ${i + 1}`}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ))}
                <div className="grid gap-1.5">
                  <Label htmlFor="imp-datefmt">Date format in file</Label>
                  <NativeSelect id="imp-datefmt" value={dateFormat} onChange={(e) => (setDateFormat(e.target.value as DateFormat), setResult(null))}>
                    <option value="DMY">DD/MM/YYYY</option>
                    <option value="MDY">MM/DD/YYYY</option>
                    <option value="YMD">YYYY-MM-DD</option>
                  </NativeSelect>
                </div>
              </div>
              {missingRequired.length > 0 && <Alert variant="destructive">Match the required columns: {missingRequired.map((f) => FIELD_INFO[f].label).join(', ')}.</Alert>}
              <div className="flex justify-end">
                <Button onClick={() => run.mutate(true)} loading={run.isPending && run.variables === true} disabled={missingRequired.length > 0}>
                  <ShieldCheck /> Validate {data.length} rows
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {result && (
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  {committed ? (
                    <>
                      <CheckCircle2 className="size-5 text-teal-600" /> {result.imported} students imported
                    </>
                  ) : result.failedRows === 0 ? (
                    <>
                      <CheckCircle2 className="size-5 text-teal-600" /> 3. All {result.validRows} rows are valid
                    </>
                  ) : (
                    <>
                      <XCircle className="size-5 text-destructive" /> 3. {result.failedRows} of {result.totalRows} rows need fixing
                    </>
                  )}
                </CardTitle>
                <CardDescription>
                  {committed
                    ? 'Admission numbers were generated where the file had none. Guardians with the same name and phone were linked.'
                    : result.failedRows === 0
                      ? 'Nothing is saved yet. Import to create the students.'
                      : 'Fix these rows in the file and upload it again. Nothing has been saved.'}
                </CardDescription>
              </div>
              {committed ? (
                <Button onClick={() => router.push('/students')}>View students</Button>
              ) : (
                result.failedRows === 0 && (
                  <Button onClick={() => run.mutate(false)} loading={run.isPending && run.variables === false}>
                    <Upload /> Import {result.validRows} students
                  </Button>
                )
              )}
            </CardHeader>
            <CardContent className="p-0">
              {result.errors.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">Row</TableHead>
                      <TableHead className="w-48">Column</TableHead>
                      <TableHead>Problem</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.errors.slice(0, 200).map((e, i) => (
                      <TableRow key={i}>
                        <TableCell className="tabular-nums">
                          {e.row} <span className="text-xs text-muted-foreground">(line {e.row + 1})</span>
                        </TableCell>
                        <TableCell>{e.field ? (FIELD_INFO[e.field as Field]?.label ?? e.field) : '—'}</TableCell>
                        <TableCell>{e.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                !committed && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">Row</TableHead>
                        <TableHead>Student</TableHead>
                        <TableHead>Class</TableHead>
                        <TableHead className="hidden md:table-cell">Guardian</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.preview.map((p) => (
                        <TableRow key={p.row}>
                          <TableCell className="tabular-nums">{p.row}</TableCell>
                          <TableCell>
                            {p.firstName} {p.lastName}
                          </TableCell>
                          <TableCell>
                            {p.className} – {p.sectionName}
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            {p.guardianFirstName} {p.guardianLastName} · {p.guardianPhone}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )
              )}
              {result.errors.length > 200 && <p className="p-3 text-sm text-muted-foreground">Showing the first 200 of {result.errors.length} problems.</p>}
              {!result.errors.length && result.validRows > result.preview.length && !committed && (
                <p className="p-3 text-sm text-muted-foreground">Previewing the first {result.preview.length} rows.</p>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Import history</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead className="text-right">Imported</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data?.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                      No imports yet.
                    </TableCell>
                  </TableRow>
                )}
                {history.data?.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell className="font-medium">{j.fileName}</TableCell>
                    <TableCell className="text-right tabular-nums">{j.totalRows}</TableCell>
                    <TableCell className="text-right tabular-nums">{j.importedRows}</TableCell>
                    <TableCell>
                      <Badge variant={j.status === 'COMPLETED' ? 'success' : j.status === 'FAILED' ? 'destructive' : 'muted'}>
                        {j.status === 'COMPLETED' ? 'Completed' : j.status === 'FAILED' ? `Failed · ${j.failedRows} rows` : 'Processing'}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {j.createdBy ? `${j.createdBy.firstName} ${j.createdBy.lastName}` : '—'} · {formatRelative(j.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
