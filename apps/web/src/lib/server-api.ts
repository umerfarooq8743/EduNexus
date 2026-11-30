import 'server-only';
import { cookies } from 'next/headers';
import { ALL_CAMPUSES, CAMPUS_HEADER } from '@school/shared';
import { CAMPUS_COOKIE } from './api';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

/** Server-side GET to the API, forwarding the user's cookies. Returns null on 401. */
export async function serverGet<T>(path: string): Promise<{ status: number; data: T | null }> {
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join('; ');
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    headers: {
      cookie: cookieHeader,
      accept: 'application/json',
      [CAMPUS_HEADER]: jar.get(CAMPUS_COOKIE)?.value ?? ALL_CAMPUSES,
    },
    cache: 'no-store',
  });
  if (!res.ok) return { status: res.status, data: null };
  return { status: res.status, data: (await res.json()) as T };
}

export async function getCampusCookie(): Promise<string> {
  return (await cookies()).get(CAMPUS_COOKIE)?.value ?? ALL_CAMPUSES;
}
