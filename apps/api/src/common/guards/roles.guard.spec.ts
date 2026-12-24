import { describe, it, expect, vi } from 'vitest';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';

function setup(meta: { isPublic?: boolean; roles?: string[] }, user?: { role: string }) {
  const reflector = {
    getAllAndOverride: vi.fn((key: string) => (key === IS_PUBLIC_KEY ? meta.isPublic : key === ROLES_KEY ? meta.roles : undefined)),
  };
  const ctx = {
    getHandler: () => function handler() {},
    getClass: () => class Ctrl {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  return { guard: new RolesGuard(reflector as unknown as Reflector), ctx };
}

describe('RolesGuard', () => {
  it('allows when no roles are required', () => {
    const { guard, ctx } = setup({}, { role: 'user' });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows when the required roles list is empty', () => {
    const { guard, ctx } = setup({ roles: [] }, { role: 'user' });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows public routes regardless of roles', () => {
    const { guard, ctx } = setup({ isPublic: true, roles: ['admin'] });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('forbids a non-admin on an admin route', () => {
    const { guard, ctx } = setup({ roles: ['admin'] }, { role: 'user' });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('forbids when there is no user', () => {
    const { guard, ctx } = setup({ roles: ['admin'] });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('allows an admin on an admin route', () => {
    const { guard, ctx } = setup({ roles: ['admin'] }, { role: 'admin' });
    expect(guard.canActivate(ctx)).toBe(true);
  });
});
