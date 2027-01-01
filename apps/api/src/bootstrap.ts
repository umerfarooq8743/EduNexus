import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { CAMPUS_HEADER, CSRF_HEADER } from '@school/shared';
import type { Env } from './config/env.js';
import { RequestContext } from './common/request-context.js';

/** Shared HTTP setup for the real server and integration tests. */
export function configureApp(app: INestApplication, env: Env): void {
  const express = app as NestExpressApplication;
  express.set('trust proxy', 1);
  express.disable('x-powered-by');
  // Payment webhooks are verified against the exact bytes the provider signed, so keep them for that route.
  express.useBodyParser('json', {
    limit: '1mb',
    verify: (req: IncomingMessage & { rawBody?: Buffer; originalUrl?: string }, _res: ServerResponse, buf: Buffer) => {
      if ((req.originalUrl ?? req.url ?? '').startsWith('/api/v1/payment-gateway/webhooks/')) req.rawBody = Buffer.from(buf);
    },
  } as Parameters<typeof express.useBodyParser<'json'>>[1]);

  app.use(helmet());
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', requestId);
    RequestContext.run(
      { requestId, ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null },
      () => next(),
    );
  });

  app.enableCors({
    origin: env.WEB_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
    allowedHeaders: [
      'content-type',
      CSRF_HEADER,
      CAMPUS_HEADER,
      'x-organization-id',
      'x-request-id',
    ],
  });
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.enableShutdownHooks();
}

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('EduNexus API')
    .setDescription(
      'EduNexus — enterprise multi-campus school ERP. Authenticate with POST /api/v1/auth/login (session cookie). ' +
        'Mutating requests must echo the erp_csrf cookie in the x-csrf-token header. ' +
        'Select a campus context with the x-campus-id header ("all" for every accessible campus).',
    )
    .setVersion('0.1.0')
    .addCookieAuth('erp_session')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);
}
