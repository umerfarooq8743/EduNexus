'use client';

import { BookOpen } from 'lucide-react';
import type { LibraryFineStatus } from '@school/shared';
import { Alert, Badge, Card, CardContent } from '@school/ui/display';
import { EmptyState, PageHeader } from '@/components/page-header';
import { Money } from '@/features/fees/shared';
import { formatDate } from '@/lib/format';

export interface MyLoan {
  id: string;
  issuedOn: string;
  dueDate: string;
  renewals: number;
  returnedOn: string | null;
  isLost: boolean;
  fineAmount: number;
  fineStatus: LibraryFineStatus;
  isOverdue: boolean;
  fineToday: number;
  copy: { accessionNumber: string; book: { title: string; author: string } };
}
export interface MyLibrary {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string } | null;
  open: MyLoan[];
  history: MyLoan[];
  finesDue: number;
  rules: {
    studentDays: number;
    studentLimit: number;
    maxRenewals: number;
    finePerDay: number;
  } | null;
}

const FINE_TEXT: Record<LibraryFineStatus, string> = { NONE: '', DUE: 'unpaid', PAID: 'paid', WAIVED: 'waived' };

function LoanRow({ l }: { l: MyLoan }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
      <div>
        <p className="font-medium">{l.copy.book.title}</p>
        <p className="text-xs text-muted-foreground">
          {l.copy.book.author} · {l.copy.accessionNumber} · borrowed {formatDate(l.issuedOn)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-sm">
        {l.returnedOn ? (
          <Badge variant="muted">
            {l.isLost ? 'Lost' : 'Returned'} {formatDate(l.returnedOn)}
          </Badge>
        ) : l.isOverdue ? (
          <Badge variant="destructive">Overdue since {formatDate(l.dueDate)}</Badge>
        ) : (
          <Badge variant="info">Due {formatDate(l.dueDate)}</Badge>
        )}
        {!l.returnedOn && l.fineToday > 0 && (
          <Badge variant="warning">
            Fine so far <Money value={l.fineToday} />
          </Badge>
        )}
        {l.fineStatus !== 'NONE' && (
          <Badge variant={l.fineStatus === 'DUE' ? 'warning' : 'muted'}>
            Fine <Money value={l.fineAmount} /> {FINE_TEXT[l.fineStatus]}
          </Badge>
        )}
      </div>
    </li>
  );
}

/** A student's own library page: books they have, when they are due, past loans and unpaid fines. Read-only. */
export function StudentLibrary({ data }: { data: MyLibrary }) {
  return (
    <>
      <PageHeader
        title="My library"
        description="Books you have borrowed, when they are due, and any fines."
      />
      <div className="space-y-4">
        {data.finesDue > 0 && (
          <Alert variant="warning">
            You have unpaid library fines of <Money value={data.finesDue} />. Please pay them at the
            library.
          </Alert>
        )}
        {data.rules && (
          <p className="text-sm text-muted-foreground">
            You can borrow up to {data.rules.studentLimit}{' '}
            {data.rules.studentLimit === 1 ? 'book' : 'books'} for {data.rules.studentDays} days.
            {data.rules.finePerDay > 0 && (
              <>
                {' '}
                Late books are fined <Money value={data.rules.finePerDay} /> a day.
              </>
            )}
          </p>
        )}
        <Card>
          <CardContent className="p-0">
            <h2 className="border-b px-4 py-3 font-semibold">Books with you</h2>
            {data.open.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No books borrowed"
                description="Books you borrow from the library appear here."
              />
            ) : (
              <ul className="divide-y">
                {data.open.map((l) => (
                  <LoanRow key={l.id} l={l} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        {data.history.length > 0 && (
          <Card>
            <CardContent className="p-0">
              <h2 className="border-b px-4 py-3 font-semibold">Returned</h2>
              <ul className="divide-y">
                {data.history.map((l) => (
                  <LoanRow key={l.id} l={l} />
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
