import { Injectable } from '@nestjs/common';
import type { ReportCardsQuery } from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import type { Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { examCardToPdf, renderReportCards, termCardToPdf } from './report-card-pdf.js';
import { ResultsService } from './results.service.js';
import { TermResultsService } from './term-results.service.js';

const slug = (s: string) => s.replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'report-card';

/**
 * Report cards as PDF files. The cards come from the same service calls as the report-card API, so the
 * permission, record scope (teachers: their sections; students: themselves) and live-publication rules are the same.
 * Every download is audited as an export.
 */
@Injectable()
export class ReportCardPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly results: ResultsService,
    private readonly terms: TermResultsService,
    private readonly audit: AuditService,
  ) {}

  async exam(viewer: Viewer, examId: string, q: ReportCardsQuery) {
    const cards = await this.results.reportCards(viewer, examId, q);
    const first = cards[0]!;
    const exam = await this.prisma.exam.findUniqueOrThrow({ where: { id: examId }, select: { campusId: true } });
    return this.finish({
      data: await renderReportCards(cards.map(examCardToPdf), `Report cards — ${first.exam.name}`),
      what: first.exam.name,
      cards,
      entity: { type: 'Exam', id: examId, campusId: exam.campusId },
    });
  }

  async term(viewer: Viewer, termResultId: string, q: ReportCardsQuery) {
    const cards = await this.terms.reportCards(viewer, termResultId, q);
    const first = cards[0]!;
    const term = await this.prisma.termResult.findUniqueOrThrow({ where: { id: termResultId }, select: { campusId: true } });
    return this.finish({
      data: await renderReportCards(cards.map(termCardToPdf), `Report cards — ${first.term.name}`),
      what: first.term.name,
      cards,
      entity: { type: 'TermResult', id: termResultId, campusId: term.campusId },
    });
  }

  private async finish(
    { data, what, cards, entity }: { data: Buffer; what: string; cards: { student: { firstName: string; lastName: string; admissionNumber: string; className: string; sectionName: string } }[]; entity: { type: string; id: string; campusId: string } },
  ) {
    const one = cards.length === 1 ? cards[0]!.student : null;
    const { className, sectionName } = cards[0]!.student;
    const filename = one ? `report-card-${slug(what)}-${slug(one.admissionNumber)}.pdf` : `report-cards-${slug(what)}-${slug(`${className}-${sectionName}`)}.pdf`;
    await this.audit.record({
      action: 'EXPORT',
      module: 'report_cards',
      entityType: entity.type,
      entityId: entity.id,
      campusId: entity.campusId,
      summary: one
        ? `Downloaded the ${what} report card of ${one.firstName} ${one.lastName} (${one.admissionNumber}) as PDF`
        : `Downloaded ${cards.length} ${what} report cards of ${className} ${sectionName} as PDF`,
    });
    return { filename, data };
  }
}
