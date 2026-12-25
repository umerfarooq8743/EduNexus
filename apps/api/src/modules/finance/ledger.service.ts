import { BadRequestException, ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { SYSTEM_ACCOUNTS, compactLines, journalProblem, type JournalSource, type SystemAccountKey } from '@school/shared';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import type { Tx } from '../../database/prisma.service.js';

/** First key of the advisory lock that keeps postings and closing apart. */
export const LEDGER_LOCK = 7301;

export interface PostLine {
  accountId: string;
  debit: number;
  credit: number;
  note?: string | null;
}

export interface PostJournal {
  organizationId: string;
  campusId: string | null;
  entryDate: string;
  source: JournalSource;
  sourceId?: string | null;
  memo: string;
  userId: string;
  lines: PostLine[];
  reversalOfId?: string | null;
  /** Merge lines per account and side (automatic postings). Manual journals keep their lines as entered. */
  compact?: boolean;
}

/**
 * Double-entry posting. Every financial event (voucher issued, payment, reversal, cancellation) goes
 * through `post`, which refuses unbalanced entries; the database re-checks the balance at commit and
 * rejects any later UPDATE or DELETE of posted lines.
 */
@Injectable()
export class LedgerService {
  /** The organization's system accounts by key, created on first use (idempotent, race-safe). */
  async systemAccounts(tx: Tx, organizationId: string): Promise<Record<SystemAccountKey, string>> {
    const keys = SYSTEM_ACCOUNTS.map((a) => a.key);
    let rows = await tx.ledgerAccount.findMany({ where: { organizationId, systemKey: { in: keys } }, select: { id: true, systemKey: true } });
    // The organization may already use a system code for its own account; the next free code is taken instead.
    for (let attempt = 0; rows.length < keys.length; attempt++) {
      if (attempt === 5) throw new InternalServerErrorException('System ledger accounts could not be created.');
      const have = new Set(rows.map((r) => r.systemKey));
      const used = new Set((await tx.ledgerAccount.findMany({ where: { organizationId }, select: { code: true } })).map((a) => a.code));
      const data = SYSTEM_ACCOUNTS.filter((a) => !have.has(a.key)).map((a) => {
        let code = Number(a.code);
        while (used.has(String(code))) code++;
        used.add(String(code));
        return { organizationId, code: String(code), name: a.name, type: a.type, systemKey: a.key };
      });
      await tx.ledgerAccount.createMany({ data, skipDuplicates: true });
      rows = await tx.ledgerAccount.findMany({ where: { organizationId, systemKey: { in: keys } }, select: { id: true, systemKey: true } });
    }
    return Object.fromEntries(rows.map((r) => [r.systemKey!, r.id])) as Record<SystemAccountKey, string>;
  }

  /** The last date of the closed books, or null. */
  async closedThrough(tx: Tx, organizationId: string): Promise<string | null> {
    const last = await tx.bookClosing.findFirst({ where: { organizationId, reopenedAt: null }, orderBy: { throughDate: 'desc' }, select: { throughDate: true } });
    return last && fromDateOnly(last.throughDate);
  }

  async post(tx: Tx, j: PostJournal) {
    const lines = j.compact === false ? j.lines.filter((l) => l.debit > 0 || l.credit > 0) : compactLines(j.lines);
    const problem = journalProblem(lines);
    if (problem) throw new BadRequestException(problem);
    // Shared with every other posting; closing the books waits for all of them and then holds it alone.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${LEDGER_LOCK}::int, hashtext(${j.organizationId}))`;
    if (j.source !== 'YEAR_CLOSE') {
      const closed = await this.closedThrough(tx, j.organizationId);
      if (closed && j.entryDate <= closed) throw new ConflictException(`The books are closed through ${closed}, so nothing can be posted on ${j.entryDate}. Use a later date.`);
    }
    const number = await nextSequenceNumber(tx, j.organizationId, 'JV', Number(j.entryDate.slice(0, 4)));
    return tx.journalEntry.create({
      data: {
        organizationId: j.organizationId,
        campusId: j.campusId,
        number,
        entryDate: toDateOnly(j.entryDate),
        source: j.source,
        sourceId: j.sourceId ?? null,
        memo: j.memo.slice(0, 300),
        createdById: j.userId,
        reversalOfId: j.reversalOfId ?? null,
        lines: {
          create: lines.map((l, i) => ({
            accountId: l.accountId,
            position: i + 1,
            debit: l.debit,
            credit: l.credit,
            note: 'note' in l ? ((l as PostLine).note ?? null) : null,
          })),
        },
      },
      select: { id: true, number: true },
    });
  }
}
