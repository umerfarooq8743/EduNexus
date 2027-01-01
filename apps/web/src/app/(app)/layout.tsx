import { redirect } from 'next/navigation';
import { AppShell } from '@/components/shell/app-shell';
import { TWO_STEP_SETUP_PATH } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { getCampusCookie, serverGet } from '@/lib/server-api';
import type { SessionData } from '@/lib/types';

/** Loads the session server-side; signed-out users never see the shell. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ data: session }, campusId] = await Promise.all([
    serverGet<SessionData>('/auth/me'),
    getCampusCookie(),
  ]);
  if (!session) redirect('/login');
  // A role requires two-step sign-in: the API answers only the set-up steps until it's on.
  if (session.twoStepSetupRequired) redirect(TWO_STEP_SETUP_PATH);

  return (
    <SessionProvider session={session} initialCampusId={campusId}>
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
