import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthUser {
  sub: string;
  email: string;
  role: string;
}

/**
 * Returns the authenticated user (`{ sub, email, role }`), or one field of it
 * when a key is given, e.g. `@CurrentUser('sub') userId: string`.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof AuthUser | undefined, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest();
    const user: AuthUser | undefined = req.user;
    return field ? user?.[field] : user;
  },
);
