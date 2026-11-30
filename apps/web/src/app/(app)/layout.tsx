import { redirect } from 'next/navigation';
import { AppShell } from '@/components/shell/app-shell';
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

  return (
    <SessionProvider session={session} initialCampusId={campusId}>
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
