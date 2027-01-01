import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';
import { RequestContext } from './request-context.js';

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string;
  issues?: unknown;
  /** Machine-readable reason the UI acts on, e.g. TWO_STEP_SETUP_REQUIRED. */
  code?: string;
  requestId?: string;
}

const FIELD_LABELS: Record<string, string> = {
  code: 'code',
  email: 'email address',
  name: 'name',
  slug: 'slug',
  organization_id: 'organization',
  campus_id: 'campus',
};

const UNIQUE_FIELDS = ['code', 'email', 'name', 'slug', 'grade'] as const;

/** Extract user-facing field names from the unique-constraint details of a P2002 error. */
export function describeTarget(meta: Record<string, unknown> | undefined): string {
  const cause = (
    meta?.['driverAdapterError'] as
      { cause?: { constraint?: { fields?: string[]; index?: string } } } | undefined
  )?.cause?.constraint;
  const raw = (meta?.['target'] as string[] | string | undefined) ?? cause?.fields;
  let fields = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((f) => f.replace(/"/g, ''));
  if (fields.length === 0 && cause?.index) {
    // Index names look like "<table>_<col>_<col>_key"; match known business fields.
    const index = cause.index.replace(/_key$/, '');
    fields = UNIQUE_FIELDS.filter((f) => index.endsWith(`_${f}`) || index.includes(`_${f}_`));
  }
  fields = fields.filter(
    (f) =>
      ![
        'organization_id',
        'organizationId',
        'campus_id',
        'campusId',
        'class_id',
        'classId',
      ].includes(f),
  );
  if (fields.length === 0) return 'details';
  return fields.map((f) => FIELD_LABELS[f] ?? f.replace(/_/g, ' ')).join(' and ');
}

/**
 * Converts every error into a consistent JSON shape. Internal details (SQL, stack traces)
 * are logged server-side and never sent to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(exception);
    body.requestId = RequestContext.get()?.requestId;
    if (body.statusCode >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    res.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown): ErrorBody {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response === 'object' && response !== null) {
        const r = response as Record<string, unknown>;
        const message = Array.isArray(r['message'])
          ? (r['message'] as string[]).join(', ')
          : typeof r['message'] === 'string'
            ? r['message']
            : exception.message;
        return {
          statusCode: status,
          error: typeof r['error'] === 'string' ? r['error'] : (HttpStatus[status] ?? 'Error'),
          message,
          ...(r['issues'] ? { issues: r['issues'] } : {}),
          ...(typeof r['code'] === 'string' && /^[A-Z_]{1,40}$/.test(r['code']) ? { code: r['code'] } : {}),
        };
      }
      return {
        statusCode: status,
        error: HttpStatus[status] ?? 'Error',
        message: String(response),
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          return {
            statusCode: 409,
            error: 'Conflict',
            message: `A record with the same ${describeTarget(exception.meta)} already exists.`,
          };
        case 'P2003':
        case 'P2014':
          return {
            statusCode: 409,
            error: 'Conflict',
            message:
              'This record is linked to other records. Deactivate it instead, or remove the linked records first.',
          };
        case 'P2025':
          return {
            statusCode: 404,
            error: 'Not Found',
            message: 'The requested record was not found.',
          };
        default:
          break;
      }
    }

    return {
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Something went wrong. Please try again or contact support.',
    };
  }
}
