'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { renderSVG } from 'uqr';
import { Button } from '@school/ui/button';
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@school/ui/display';
import { Input } from '@school/ui/form-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@school/ui/overlays';
import { Field, FormDialog, useDialogState, useSave } from '@/features/operations/kit';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface MfaStatus {
  available: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
  /** The organization requires it for one of the user's roles; it can't be turned off. */
  required: boolean;
  requiredBy: string[];
}

export const inGroups = (s: string) => s.replace(/(.{4})(?=.)/g, '$1 ');

function CodeInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" />;
}

/** Password → scan and confirm → recovery codes (shown once). */
function SetupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, set] = useDialogState<{ password: string; code: string; secret: { secret: string; uri: string } | null; codes: string[] | null }>(open, () => ({ password: '', code: '', secret: null, codes: null }));
  const { busy, save } = useSave('account');
  const qr = useMemo(() => (v.secret ? `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(v.secret.uri, { border: 2 }))}` : ''), [v.secret]);
  if (v.codes) {
    const text = v.codes.map((c) => inGroups(c)).join('\n');
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save your recovery codes</DialogTitle>
            <DialogDescription>If you lose your phone, each code signs you in once. They are not shown again.</DialogDescription>
          </DialogHeader>
          <pre className="rounded-md border bg-muted p-4 text-center font-mono text-sm leading-6">{text}</pre>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => toast.success('Codes copied'),
                  () => toast.error('Could not copy. Write the codes down instead.'),
                )
              }
            >
              <Copy /> Copy codes
            </Button>
            <Button onClick={() => onOpenChange(false)}>I have saved them</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Turn on two-step sign-in"
      description={v.secret ? 'Scan this with an authenticator app, such as Google Authenticator, then enter the code it shows.' : 'Confirm your password first.'}
      submitLabel={v.secret ? 'Turn on' : 'Continue'}
      busy={busy}
      disabled={v.secret ? v.code.trim().length < 6 : !v.password}
      onSubmit={async () => {
        if (!v.secret) {
          await save(async () => set({ secret: await api.post<{ secret: string; uri: string }>('/auth/mfa/setup', { password: v.password }) }), 'Password confirmed', 'Could not start the setup.');
        } else {
          await save(async () => set({ codes: (await api.post<{ recoveryCodes: string[] }>('/auth/mfa/enable', { code: v.code })).recoveryCodes }), 'Two-step sign-in is on', 'Could not turn it on.');
        }
        return false; // the dialog moves on by itself
      }}
    >
      {v.secret ? (
        <>
          <div className="space-y-3 text-center sm:col-span-2">
            {/* A white background keeps the code readable for phones in dark mode. */}
            <img src={qr} alt="QR code for your authenticator app" className="mx-auto size-48 rounded-md bg-white" />
            <p className="text-xs text-muted-foreground">
              Can’t scan it? Enter this key: <span className="font-mono break-all select-all">{inGroups(v.secret.secret)}</span>
            </p>
          </div>
          <Field id="mfa-code" label="Code from the app" wide>
            <CodeInput id="mfa-code" value={v.code} onChange={(code) => set({ code })} />
          </Field>
        </>
      ) : (
        <Field id="mfa-password" label="Your password" wide>
          <Input id="mfa-password" type="password" autoComplete="current-password" value={v.password} onChange={(e) => set({ password: e.target.value })} />
        </Field>
      )}
    </FormDialog>
  );
}

function DisableDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, set] = useDialogState(open, () => ({ password: '', code: '' }));
  const { busy, save } = useSave('account');
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Turn off two-step sign-in?"
      description="Your password alone will be enough to sign in."
      submitLabel="Turn off"
      destructive
      busy={busy}
      disabled={!v.password || v.code.trim().length < 6}
      onSubmit={() => save(() => api.post('/auth/mfa/disable', v), 'Two-step sign-in is off', 'Could not turn it off.')}
    >
      <Field id="mfa-off-password" label="Your password">
        <Input id="mfa-off-password" type="password" autoComplete="current-password" value={v.password} onChange={(e) => set({ password: e.target.value })} />
      </Field>
      <Field id="mfa-off-code" label="App or recovery code">
        <CodeInput id="mfa-off-code" value={v.code} onChange={(code) => set({ code })} />
      </Field>
    </FormDialog>
  );
}

export function TwoStepCard() {
  const [open, setOpen] = useState<'on' | 'off' | null>(null);
  const q = useQuery({ queryKey: ['account', 'mfa'], queryFn: () => api.get<MfaStatus>('/auth/mfa') });
  const on = !!q.data?.enabledAt;
  return (
    <Card className="xl:col-span-2">
      <CardHeader className="flex-row items-center justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            Two-step sign-in {q.data && <Badge variant={on ? 'success' : 'muted'}>{on ? 'On' : 'Off'}</Badge>}
          </CardTitle>
          <CardDescription>After your password, enter a code from your phone. A stolen password is then not enough.</CardDescription>
        </div>
        {q.data && (on || q.data.available) && !(on && q.data.required) && (
          <Button variant="outline" size="sm" onClick={() => setOpen(on ? 'off' : 'on')}>
            <ShieldCheck /> {on ? 'Turn off' : 'Turn on'}
          </Button>
        )}
      </CardHeader>
      {q.data && (on || !q.data.available) && (
        <CardContent>
          {on ? (
            <p className="text-sm text-muted-foreground">
              On since {formatDate(q.data.enabledAt)}. {q.data.recoveryCodesLeft} recovery codes left.
              {q.data.required
                ? ` Your organization requires it for ${q.data.requiredBy.join(', ')}, so it can't be turned off.`
                : q.data.recoveryCodesLeft <= 3 && ' Turn it off and on again to get new ones.'}
            </p>
          ) : (
            <Alert variant="info">Not available yet. Your administrator has to set it up on the server first.</Alert>
          )}
        </CardContent>
      )}
      <SetupDialog open={open === 'on'} onOpenChange={(o) => setOpen(o ? 'on' : null)} />
      <DisableDialog open={open === 'off'} onOpenChange={(o) => setOpen(o ? 'off' : null)} />
    </Card>
  );
}
