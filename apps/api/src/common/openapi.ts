import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from '../modules/prisma/prisma.service';

export const DOCS_PATH = 'docs'; // served at /api/v1/docs and /api/v1/docs-json

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('QwikApply API')
    .setDescription('Generated from the controllers and DTOs. Authenticate with a Bearer access token.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}

/** Outside production anyone can read the docs; in production only an admin Bearer token can. */
export function docsGuard(app: INestApplication, env: NodeJS.ProcessEnv = process.env) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (env.NODE_ENV !== 'production') return next();
    try {
      const header = req.headers.authorization ?? '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      const payload = token ? await app.get(JwtService).verifyAsync<{ sub: string }>(token) : null;
      const user = payload
        ? await app.get(PrismaService).user.findUnique({ where: { id: payload.sub }, select: { role: true, suspendedAt: true } })
        : null;
      if (user?.role === 'admin' && !user.suspendedAt) return next();
    } catch {
      // fall through to 404
    }
    res.status(404).json({ statusCode: 404, message: 'Not Found' });
  };
}

/** Mounts /api/v1/docs (UI) and /api/v1/docs-json (spec). Call after setGlobalPrefix. */
export function setupDocs(app: INestApplication, env: NodeJS.ProcessEnv = process.env) {
  const guard = docsGuard(app, env);
  app.use(`/api/v1/${DOCS_PATH}`, guard);
  app.use(`/api/v1/${DOCS_PATH}-json`, guard);
  SwaggerModule.setup(DOCS_PATH, app, buildOpenApiDocument(app), {
    useGlobalPrefix: true,
    jsonDocumentUrl: `${DOCS_PATH}-json`,
  });
}
