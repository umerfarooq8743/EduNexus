import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { SYSTEM_ACCOUNTS, compactLines, journalProblem, type JournalSource, type SystemAccountKey } from '@school/shared';
import { toDateOnly } from '../../common/dates.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import type { Tx } from '../../database/prisma.service.js';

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
    if (rows.length < keys.length) {
      const have = new Set(rows.map((r) => r.systemKey));
      await tx.ledgerAccount.createMany({
        data: SYSTEM_ACCOUNTS.filter((a) => !have.has(a.key)).map((a) => ({ organizationId, code: a.code, name: a.name, type: a.type, systemKey: a.key })),
        skipDuplicates: true,
      });
      rows = await tx.ledgerAccount.findMany({ where: { organizationId, systemKey: { in: keys } }, select: { id: true, systemKey: true } });
      if (rows.length < keys.length) {
        throw new InternalServerErrorException('System ledger accounts could not be created because their codes are already used by other accounts.');
      }
    }
    return Object.fromEntries(rows.map((r) => [r.systemKey!, r.id])) as Record<SystemAccountKey, string>;
  }

  async post(tx: Tx, j: PostJournal) {
    const lines = j.compact === false ? j.lines.filter((l) => l.debit > 0 || l.credit > 0) : compactLines(j.lines);
    const problem = journalProblem(lines);
    if (problem) throw new BadRequestException(problem);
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
