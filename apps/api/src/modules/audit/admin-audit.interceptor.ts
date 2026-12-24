import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { AuditAction, AuditService } from './audit.service';

interface WatchedRoute {
  method: string;
  path: RegExp;
  action: string;
}

/**
 * Admin mutations audited without touching the owning controllers. Add a row to watch another route.
 * Runs after the guards, so `req.user` is the authenticated admin.
 */
export const WATCHED_ADMIN_ROUTES: WatchedRoute[] = [
  { method: 'PUT', path: /\/ai\/routing\/?$/, action: AuditAction.AdminRoutingChanged },
  { method: 'POST', path: /\/companies(\/bulk-delete|\/[^/]+\/ats\/detect)?\/?$/, action: AuditAction.AdminCompaniesChanged },
  { method: 'PATCH', path: /\/companies\/[^/]+\/?$/, action: AuditAction.AdminCompaniesChanged },
  { method: 'PUT', path: /\/companies\/[^/]+\/ats\/?$/, action: AuditAction.AdminCompaniesChanged },
  { method: 'DELETE', path: /\/companies\/[^/]+\/?$/, action: AuditAction.AdminCompaniesChanged },
  { method: 'POST', path: /\/scraper\/(enrich\/[^/]+|run-all|scrape-url)\/?$/, action: AuditAction.AdminJobSyncStarted },
  { method: 'POST', path: /\/discovery\/sync\/?$/, action: AuditAction.AdminJobSyncStarted },
];

@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
    const watched = WATCHED_ADMIN_ROUTES.find((w) => w.method === req.method && w.path.test(path));
    if (!watched) return next.handle();

    return next.handle().pipe(
      tap(() => {
        const adminId: string | undefined = req.user?.sub;
        void this.audit.record({
          userId: null,
          actor: adminId ? `admin:${adminId}` : 'admin:unknown',
          action: watched.action,
          target: path,
          meta: { body: req.body },
          ip: req.ip,
        });
      }),
    );
  }
}
