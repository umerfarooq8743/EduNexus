import Anthropic from '@anthropic-ai/sdk';
import { BadGatewayException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { RISK_LEVEL_LABELS, type RiskLevel } from '@school/shared';
import { ENV, type Env } from '../../config/env.js';

/** The overview fields the summary may use. Section and subject names only: no students, no ids. */
export interface OverviewForSummary {
  year: { name: string } | null;
  students: number;
  levels: Record<RiskLevel, number>;
  topFactors: { label: string; count: number }[];
  sections: {
    section: { name: string };
    students: number;
    averageScore: number | null;
    passRate: number | null;
    attendance: number | null;
    highRisk: number;
    needsAttention: number;
  }[];
  subjects: { name: string; students: number; averageScore: number; passRate: number }[];
}

/**
 * Builds the only data that leaves the system for an AI summary: counts, averages and rates already shown
 * on the analytics page. Student names, admission numbers and every database id are left out by construction.
 */
export function summaryFacts(o: OverviewForSummary) {
  return {
    academicYear: o.year?.name ?? null,
    studentsAssessed: o.students,
    riskLevels: Object.fromEntries(Object.entries(o.levels).map(([k, v]) => [RISK_LEVEL_LABELS[k as RiskLevel], v])),
    mostCommonRiskFactors: o.topFactors.slice(0, 6),
    sections: o.sections.map((s) => ({
      section: s.section.name,
      students: s.students,
      averageScorePercent: s.averageScore,
      passRatePercent: s.passRate,
      attendancePercent: s.attendance,
      highRiskStudents: s.highRisk,
      needsAttentionStudents: s.needsAttention,
    })),
    subjectsHardestFirst: o.subjects.slice(0, 12).map((s) => ({
      subject: s.name,
      students: s.students,
      averageScorePercent: s.averageScore,
      passRatePercent: s.passRate,
    })),
  };
}

const SYSTEM_PROMPT = `You write short briefings for school leaders from aggregate performance figures.
The figures come from a school management system. Risk levels are produced by a fixed, rules-based score
(attendance, failed or falling results, scores well below the section average, overdue fees), not by you.

Write plain text for a principal: at most 180 words, three short paragraphs or up to five "- " bullet lines,
no headings and no markdown other than those bullets. Say what stands out, where attention is needed first,
and one or two practical next steps. Use only the numbers given and quote them as given; never invent
figures, students, causes or trends. If there is too little data to say much, say so in one sentence.`;

/**
 * Optional adapter that turns aggregate analytics into a short written summary with Claude.
 * Off unless ANTHROPIC_API_KEY is set; it never pretends to work without credentials.
 */
@Injectable()
export class AiSummaryService {
  private readonly logger = new Logger(AiSummaryService.name);
  private readonly client: Anthropic | null;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.client = env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 2 }) : null;
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async summarize(overview: OverviewForSummary): Promise<{ text: string; model: string; generatedAt: string }> {
    if (!this.client) {
      throw new ServiceUnavailableException('AI summaries are turned off. An administrator can enable them by setting ANTHROPIC_API_KEY on the server.');
    }
    const facts = summaryFacts(overview);
    try {
      const response = await this.client.beta.messages.create({
        model: this.env.AI_SUMMARY_MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `Aggregate figures (JSON):\n${JSON.stringify(facts, null, 2)}` }],
      });
      if (response.stop_reason === 'refusal') {
        throw new BadGatewayException('The AI provider declined to summarise these figures. The analytics above are unaffected.');
      }
      const text = response.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : []))
        .join('\n')
        .trim();
      if (!text) throw new BadGatewayException('The AI provider returned an empty summary. Try again in a moment.');
      return { text, model: response.model, generatedAt: new Date().toISOString() };
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        this.logger.error(`AI summary rejected by provider: ${error.status}`);
        throw new ServiceUnavailableException('AI summaries are not available: the server’s AI credentials were rejected.');
      }
      if (error instanceof Anthropic.RateLimitError) {
        throw new ServiceUnavailableException('The AI provider is busy. Try again in a minute.');
      }
      if (error instanceof Anthropic.APIConnectionError) {
        this.logger.error('AI summary: could not reach the provider');
        throw new ServiceUnavailableException('Could not reach the AI provider. Try again later.');
      }
      if (error instanceof Anthropic.APIError) {
        this.logger.error(`AI summary failed: ${error.status ?? 'unknown'} ${error.name}`);
        throw new BadGatewayException('The AI provider could not produce a summary. Try again later.');
      }
      throw error;
    }
  }
}
