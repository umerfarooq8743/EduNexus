'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, LogOut, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { renderSVG } from 'uqr';
import { Button } from '@school/ui/button';
import { Input } from '@school/ui/form-controls';
import { Field, FormError } from '@/components/form';
import { inGroups } from '@/features/account/two-step';
import { api, ApiError } from '@/lib/api';

interface MfaStatus {
  available: boolean;
  enabledAt: string | null;
  required: boolean;
  requiredBy: string[];
}

/**
 * Required two-step sign-in. The API lets this session reach only these steps (and sign-out) until it's on:
 * password → scan and confirm a code → save the recovery codes → into the app.
 */
export default function TwoStepSetupPage() {
  const router = useRouter();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const qr = useMemo(() => (secret ? `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(secret.uri, { border: 2 }))}` : ''), [secret]);

  useEffect(() => {
    api.get<MfaStatus>('/auth/mfa').then(
      (s) => {
        // Nothing to do here unless a role requires it and it's still off.
        if (!s.required || s.enabledAt) router.replace('/dashboard');
        else setStatus(s);
      },
      (e: unknown) => router.replace(e instanceof ApiError && e.status === 401 ? '/login' : '/dashboard'),
    );
  }, [router]);

  const run = async (step: () => Promise<void>) => {
    setError(undefined);
    setBusy(true);
    try {
      await step();
    } catch (e) {
      setError(e instanceof ApiError ? (e.issues[0]?.message ?? e.message) : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = () => run(async () => {
    await api.post('/auth/logout');
    router.replace('/login');
  });

  if (!status) return <p className="text-sm text-muted-foreground" role="status">Loading…</p>;

  if (codes) {
    const text = codes.map((c) => inGroups(c)).join('\n');
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 className="text-2xl font-semibold tracking-tight">Save your recovery codes</h2>
          <p className="text-sm text-muted-foreground">If you lose your phone, each code signs you in once. They are not shown again.</p>
        </div>
        <pre className="rounded-md border bg-muted p-4 text-center font-mono text-sm leading-6">{text}</pre>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() =>
              void navigator.clipboard.writeText(text).then(
                () => toast.success('Codes copied'),
                () => toast.error('Could not copy. Write the codes down instead.'),
              )
            }
          >
            <Copy /> Copy codes
          </Button>
          <Button
            className="flex-1"
            onClick={() => {
              router.replace('/dashboard');
              router.refresh();
            }}
          >
            I have saved them
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="mb-6 flex size-11 items-center justify-center rounded-xl bg-primary/10">
          <ShieldCheck className="size-5 text-primary" aria-hidden />
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">Turn on two-step sign-in</h2>
        <p className="text-sm text-muted-foreground">
          Your organization requires it for {status.requiredBy.join(', ')}. After your password, you will also enter a code from an
          authenticator app on your phone, such as Google Authenticator.
        </p>
      </div>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!secret) {
            void run(async () => setSecret(await api.post<{ secret: string; uri: string }>('/auth/mfa/setup', { password })));
          } else {
            void run(async () => setCodes((await api.post<{ recoveryCodes: string[] }>('/auth/mfa/enable', { code: code.trim() })).recoveryCodes));
          }
        }}
      >
        <FormError message={error} />
        {secret ? (
          <>
            <div className="space-y-3 text-center">
              {/* A white background keeps the code readable for phones in dark mode. */}
              <img src={qr} alt="QR code for your authenticator app" className="mx-auto size-48 rounded-md bg-white" />
              <p className="text-xs text-muted-foreground">
                Can’t scan it? Enter this key: <span className="font-mono break-all select-all">{inGroups(secret.secret)}</span>
              </p>
            </div>
            <Field label="Code from the app" required>
              {(p) => <Input {...p} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" autoFocus />}
            </Field>
          </>
        ) : (
          <Field label="Your password" hint="Confirm it's you before setting up the app." required>
            {(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
          </Field>
        )}
        <Button type="submit" className="w-full" size="lg" loading={busy} disabled={secret ? code.trim().length < 6 : !password}>
          {secret ? 'Turn on' : 'Continue'}
        </Button>
      </form>
      <Button variant="ghost" className="w-full" onClick={() => void signOut()} disabled={busy}>
        <LogOut /> Sign out
      </Button>
    </div>
  );
}
