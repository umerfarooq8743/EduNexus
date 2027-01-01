'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleDot, Circle, X } from 'lucide-react';
import { toast } from 'sonner';
import { APPROVAL_ACTION_LABELS } from '@school/shared';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@school/ui/display';
import { Label, Textarea } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, errorText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/page-header';
import { Money } from '@/features/fees/shared';
import { ApprovalStatusBadge } from '@/features/workflows/shared';
import type { ApprovalDetail } from '@/features/workflows/types';

type Decision = 'approve' | 'reject' | 'cancel';
const COPY: Record<Decision, { title: string; body: string; button: string; note: string; required: boolean; done: string }> = {
  approve: { title: 'Approve this request?', body: 'It moves to the next step, or is approved if this is the last one.', button: 'Approve', note: 'Note (optional)', required: false, done: 'approved' },
  reject: { title: 'Reject this request?', body: 'Rejection is final. The requester sees your reason.', button: 'Reject', note: 'Reason', required: true, done: 'rejected' },
  cancel: { title: 'Cancel your request?', body: 'Approvers will no longer see it. This can’t be undone.', button: 'Cancel request', note: 'Note (optional)', required: false, done: 'cancelled' },
};

function DecisionDialog({ request, decision, onClose }: { request: ApprovalDetail; decision: Decision | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<Decision | null>(null);
  if (decision !== key) {
    setKey(decision);
    setNote('');
  }
  if (!decision) return null;
  const c = COPY[decision];
  const submit = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ status: string }>(`/approvals/${request.id}/${decision}`, { note: note.trim() || null });
      toast.success(decision === 'approve' && res.status === 'PENDING' ? `Request ${request.number} approved · sent to the next step` : `Request ${request.number} ${c.done}`);
      await queryClient.invalidateQueries({ queryKey: ['approvals'] });
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not update the request.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{c.title}</DialogTitle>
          <DialogDescription>{c.body}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="ad-note">{c.note}</Label>
          <Textarea id="ad-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button variant={decision === 'approve' ? 'default' : 'destructive'} onClick={submit} disabled={busy || (c.required && !note.trim())}>
            {busy ? 'Saving…' : c.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STEP_ICON = { APPROVED: Check, CURRENT: CircleDot, REJECTED: X, WAITING: Circle } as const;
const STEP_TONE = { APPROVED: 'text-success', CURRENT: 'text-warning', REJECTED: 'text-destructive', WAITING: 'text-muted-foreground' } as const;
const STEP_TEXT = { APPROVED: 'Approved', CURRENT: 'Waiting', REJECTED: 'Rejected', WAITING: 'Not reached' } as const;

export default function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [decision, setDecision] = useState<Decision | null>(null);
  const q = useQuery({ queryKey: ['approvals', 'detail', id], queryFn: () => api.get<ApprovalDetail>(`/approvals/${id}`) });
  const r = q.data;
  return (
    <div>
      <Link href="/approvals" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Approvals
      </Link>
      {q.isError ? (
        <Alert variant="destructive">{errorText(q.error, 'Could not load this request.')}</Alert>
      ) : !r ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <PageHeader
            title={r.title}
            description={`${r.number} · ${r.type}${r.source ? ` (${r.source.label})` : ''} · ${r.campus.name}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {r.canCancel && (
                  <Button variant="outline" onClick={() => setDecision('cancel')}>
                    Cancel request
                  </Button>
                )}
                {r.canReject && (
                  <Button variant="destructive" onClick={() => setDecision('reject')}>
                    Reject
                  </Button>
                )}
                {r.canApprove && <Button onClick={() => setDecision('approve')}>Approve</Button>}
              </div>
            }
          />
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-3">
                  Request <ApprovalStatusBadge status={r.status} />
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Requested by</dt>
                    <dd className="font-medium">{r.requestedBy.name}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Submitted</dt>
                    <dd>{formatDateTime(r.submittedAt)}</dd>
                  </div>
                  {r.amount !== null && (
                    <div>
                      <dt className="text-muted-foreground">Amount</dt>
                      <dd className="font-medium">
                        <Money value={r.amount} />
                      </dd>
                    </div>
                  )}
                  {r.decidedAt && (
                    <div>
                      <dt className="text-muted-foreground">Decided</dt>
                      <dd>{formatDateTime(r.decidedAt)}</dd>
                    </div>
                  )}
                </dl>
                {r.details && <p className="whitespace-pre-line text-sm">{r.details}</p>}
                {r.status === 'PENDING' && r.waitingFor && !r.canApprove && (
                  <Alert>
                    Waiting for {r.waitingFor.step} ({r.waitingFor.role}).
                  </Alert>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Approval chain</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="space-y-3">
                  {r.steps.map((s, i) => {
                    const Icon = STEP_ICON[s.state];
                    return (
                      <li key={i} className="flex gap-3">
                        <Icon className={cn('mt-0.5 size-4 shrink-0', STEP_TONE[s.state])} aria-hidden />
                        <div className="text-sm">
                          <p className="font-medium">{s.name}</p>
                          <p className="text-muted-foreground">
                            {s.role} · {STEP_TEXT[s.state]}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <p className="mt-4 text-xs text-muted-foreground">Workflow version {r.version}</p>
              </CardContent>
            </Card>
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>History</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {r.history.map((h) => (
                    <li key={h.id} className="py-2 text-sm">
                      <p>
                        <span className="font-medium">{APPROVAL_ACTION_LABELS[h.action]}</span>
                        {h.step && <span className="text-muted-foreground"> at {h.step}</span>} by {h.actor}
                        <span className="text-muted-foreground"> · {formatDateTime(h.at)}</span>
                      </p>
                      {h.note && <p className="mt-0.5 text-muted-foreground">“{h.note}”</p>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
          <DecisionDialog request={r} decision={decision} onClose={() => setDecision(null)} />
        </>
      )}
    </div>
  );
}
