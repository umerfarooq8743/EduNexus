'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Medal, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { CO_SCHOLASTIC_MAX_GRADES, coScholasticScaleProblem, DEFAULT_CO_SCHOLASTIC_GRADES } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@school/ui/display';
import { Input, Label, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState, PageHeader } from '@/components/page-header';
import type { CoScholasticArea, CoScholasticGradeOption } from '@/features/assessment/types';

function AreaDialog({ area, onClose }: { area: CoScholasticArea | 'new'; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = area !== 'new';
  const [name, setName] = useState(editing ? area.name : '');
  const [description, setDescription] = useState(editing ? (area.description ?? '') : '');
  const [sortOrder, setSortOrder] = useState(String(editing ? area.sortOrder : 0));
  const [isActive, setIsActive] = useState(editing ? area.isActive : true);
  const [grades, setGrades] = useState<CoScholasticGradeOption[]>(editing ? area.grades : DEFAULT_CO_SCHOLASTIC_GRADES.map((g) => ({ ...g })));
  const [busy, setBusy] = useState(false);
  const problem = coScholasticScaleProblem(grades);
  const setGrade = (i: number, patch: Partial<CoScholasticGradeOption>) => setGrades((g) => g.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    setBusy(true);
    try {
      const body = { name, description: description || null, sortOrder: Number(sortOrder) || 0, isActive, grades };
      if (editing) await api.put(`/co-scholastic/areas/${area.id}`, body);
      else await api.post('/co-scholastic/areas', body);
      toast.success(editing ? 'Area updated' : 'Area added');
      await queryClient.invalidateQueries({ queryKey: ['co-scholastic'] });
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'The area could not be saved.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${area.name}` : 'Add a co-scholastic area'}</DialogTitle>
          <DialogDescription>Areas such as conduct or sports are graded on their own scale and never count towards the percentage.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <div className="grid gap-1.5">
              <Label htmlFor="ca-name">Name</Label>
              <Input id="ca-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Conduct" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ca-order">Order</Label>
              <Input id="ca-order" type="number" min={0} max={999} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ca-desc">Description</Label>
            <Textarea id="ca-desc" rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Grade scale (best first)</Label>
            {grades.map((g, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label={`Grade ${i + 1} code`} value={g.grade} maxLength={10} className="w-20" onChange={(e) => setGrade(i, { grade: e.target.value })} />
                <Input aria-label={`Grade ${i + 1} meaning`} value={g.descriptor} maxLength={80} onChange={(e) => setGrade(i, { descriptor: e.target.value })} />
                <Button variant="ghost" size="icon" aria-label="Remove grade" disabled={grades.length <= 2} onClick={() => setGrades((x) => x.filter((_, j) => j !== i))}>
                  <X />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" disabled={grades.length >= CO_SCHOLASTIC_MAX_GRADES} onClick={() => setGrades((x) => [...x, { grade: '', descriptor: '' }])}>
              <Plus /> Add grade
            </Button>
            {problem && <p className="text-sm text-destructive">{problem}</p>}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Active (inactive areas are not graded or reported)
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!name.trim() || !!problem}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function CoScholasticAreasPage() {
  const { canAny } = useSession();
  const queryClient = useQueryClient();
  const canConfigure = canAny('exams:configure');
  const [editing, setEditing] = useState<CoScholasticArea | 'new' | null>(null);
  const [removing, setRemoving] = useState<CoScholasticArea | null>(null);
  const areas = useQuery({ queryKey: ['co-scholastic', 'areas'], queryFn: () => api.get<CoScholasticArea[]>('/co-scholastic/areas', { includeInactive: true }) });
  return (
    <>
      <PageHeader
        title="Co-scholastic areas"
        description="Conduct, sports, art and other areas graded on their own scale. Teachers enter the grades with each term result; they appear on report cards but never in the percentage, grade or position."
        actions={
          canConfigure && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> Add area
            </Button>
          )
        }
      />
      {areas.isLoading && <Skeleton className="h-64" />}
      {areas.error && <Alert variant="destructive">{areas.error.message}</Alert>}
      {areas.data && areas.data.length === 0 && <EmptyState icon={Medal} title="No co-scholastic areas" description="Add an area such as Conduct to start grading it with term results." />}
      {areas.data && areas.data.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Area</TableHead>
                  <TableHead>Grades</TableHead>
                  <TableHead>Status</TableHead>
                  {canConfigure && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {areas.data.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <p className="font-medium">{a.name}</p>
                      {a.description && <p className="text-xs text-muted-foreground">{a.description}</p>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {a.grades.map((g) => (
                        <span key={g.grade} className="mr-3 inline-block">
                          <strong>{g.grade}</strong> {g.descriptor}
                        </span>
                      ))}
                    </TableCell>
                    <TableCell>
                      <Badge variant={a.isActive ? 'success' : 'muted'}>{a.isActive ? 'Active' : 'Inactive'}</Badge>
                      {a.inUse && <Badge variant="outline" className="ml-1">Graded</Badge>}
                    </TableCell>
                    {canConfigure && (
                      <TableCell className="whitespace-nowrap text-right">
                        <Button variant="ghost" size="icon" aria-label={`Edit ${a.name}`} onClick={() => setEditing(a)}>
                          <Pencil />
                        </Button>
                        {!a.inUse && (
                          <Button variant="ghost" size="icon" aria-label={`Delete ${a.name}`} onClick={() => setRemoving(a)}>
                            <Trash2 />
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {editing && <AreaDialog area={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Delete ${removing?.name ?? ''}?`}
        description="No grades have been given in this area yet."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          try {
            await api.delete(`/co-scholastic/areas/${removing!.id}`);
            toast.success('Area deleted');
            await queryClient.invalidateQueries({ queryKey: ['co-scholastic'] });
          } catch (e) {
            toast.error(errorText(e, 'The area could not be deleted.'));
          }
          setRemoving(null);
        }}
      />
    </>
  );
}
