'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ATTENDANCE_STATUSES, ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from '@school/shared';
import { Button } from '@school/ui/button';
import { Label, NativeSelect, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { api } from '@/lib/api';
import type { RegisterStudent } from './types';

/** Ask for a past mark (daily or period) to be changed; an approver decides. */
export function CorrectionRequestDialog({
  student,
  onOpenChange,
}: {
  student: RegisterStudent | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AttendanceStatus>('PRESENT');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (student?.attendance) {
      setStatus(student.attendance.status === 'PRESENT' ? 'LEAVE' : 'PRESENT');
      setReason('');
    }
  }, [student]);
  const submit = useMutation({
    mutationFn: () => api.post('/attendance/corrections', { attendanceId: student!.attendance!.id, requestedStatus: status, reason }),
    onSuccess: async () => {
      toast.success('Correction requested', { description: 'An approver will review it.' });
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={student !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Request a correction</DialogTitle>
          <DialogDescription>
            {student?.firstName} {student?.lastName} is marked{' '}
            {student?.attendance ? ATTENDANCE_STATUS_LABELS[student.attendance.status].toLowerCase() : ''}. Past attendance changes need approval.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="cr-status">Correct status</Label>
            <NativeSelect id="cr-status" value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)}>
              {ATTENDANCE_STATUSES.filter((s) => s !== student?.attendance?.status).map((s) => (
                <option key={s} value={s}>
                  {ATTENDANCE_STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cr-reason">Reason</Label>
            <Textarea id="cr-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guardian submitted a leave note" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => submit.mutate()} loading={submit.isPending} disabled={reason.trim().length === 0}>
            Submit request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
