/**
 * Writes apps/api/openapi.json without starting any server.
 * Run via `npm run openapi` (builds first so the @nestjs/swagger compiler plugin infers DTO schemas).
 * Nest "preview" mode scans controllers/DTOs but instantiates no providers, so no DB/Redis is needed.
 */
import 'reflect-metadata';
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { buildOpenApiDocument } from './common/openapi';

async function main() {
  // Env validation runs at import; give placeholders so the generator needs no real secrets.
  process.env.JWT_SECRET ??= 'openapi-generation-placeholder-secret-000000';
  process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
  const app = await NestFactory.create(AppModule.register('api'), { preview: true, abortOnError: false, logger: false });
  app.setGlobalPrefix('api/v1');
  const doc = buildOpenApiDocument(app);
  const out = process.argv[2] ?? resolve(__dirname, '..', 'openapi.json');
  writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  console.log(`Wrote ${out} (${Object.keys(doc.paths).length} paths)`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
