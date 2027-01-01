'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@school/ui/button';
import { Alert, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@school/ui/display';
import { Checkbox, Label } from '@school/ui/form-controls';
import { api, errorText } from '@/lib/api';

interface Policy {
  available: boolean;
  roles: { id: string; name: string; systemKey: string | null; required: boolean; holders: number; holdersWithoutTwoStep: number }[];
}

/** Organization administrators choose the roles whose holders must use two-step sign-in. */
export function TwoStepPolicyCard() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['organization', 'two-step'], queryFn: () => api.get<Policy>('/organization/two-step') });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) setChosen(new Set(q.data.roles.filter((r) => r.required).map((r) => r.id)));
  }, [q.data]);
  const dirty = !!q.data && q.data.roles.some((r) => r.required !== chosen.has(r.id));

  // Needs organization:configure organization-wide; campus-level holders get 403 and see nothing.
  if (q.isError) return null;

  const save = async () => {
    setBusy(true);
    try {
      queryClient.setQueryData(['organization', 'two-step'], await api.put<Policy>('/organization/two-step', { roleIds: [...chosen] }));
      toast.success('Two-step sign-in rule saved');
    } catch (e) {
      toast.error(errorText(e, 'Could not save the rule.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="xl:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4" aria-hidden /> Required two-step sign-in
        </CardTitle>
        <CardDescription>
          People with these roles must turn on two-step sign-in. Until they do, they can only set it up or sign out, and they can&apos;t turn it off.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!q.data ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {!q.data.available && <Alert variant="info" className="mb-4">Two-step sign-in isn&apos;t set up on this server (MFA_ENCRYPTION_KEY), so it can&apos;t be required yet.</Alert>}
            <ul className="grid gap-2 sm:grid-cols-2" aria-label="Roles">
              {q.data.roles.map((r) => (
                <li key={r.id} className="flex items-start gap-3 rounded-lg border p-3">
                  <Checkbox
                    id={`two-step-${r.id}`}
                    checked={chosen.has(r.id)}
                    disabled={!q.data.available && !chosen.has(r.id)}
                    onCheckedChange={(v) =>
                      setChosen((s) => {
                        const next = new Set(s);
                        if (v === true) next.add(r.id);
                        else next.delete(r.id);
                        return next;
                      })
                    }
                  />
                  <div className="grid gap-0.5">
                    <Label htmlFor={`two-step-${r.id}`}>{r.name}</Label>
                    <p className="text-xs text-muted-foreground">
                      {r.holders} {r.holders === 1 ? 'person' : 'people'}
                      {r.holders > 0 && `, ${r.holdersWithoutTwoStep} without two-step sign-in`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button onClick={() => void save()} loading={busy} disabled={!dirty}>
          <Save /> Save rule
        </Button>
      </CardFooter>
    </Card>
  );
}
