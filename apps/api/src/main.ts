import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { AppModule } from './app.module.js';
import { configureApp, setupSwagger } from './bootstrap.js';
import { loadEnv } from './config/env.js';

if (existsSync('.env')) process.loadEnvFile('.env');

async function main(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  configureApp(app, env);
  if (env.NODE_ENV !== 'production') setupSwagger(app);
  await app.listen(env.PORT);
  new Logger('Bootstrap').log(`API listening on http://localhost:${env.PORT} (docs: /api/docs)`);
}

void main();
