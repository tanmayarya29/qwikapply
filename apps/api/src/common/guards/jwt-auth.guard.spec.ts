import { describe, it, expect, vi, afterEach } from 'vitest';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { JwtAuthGuard } from './jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

function makeContext(): ExecutionContext {
  return {
    getHandler: () => function handler() {},
    getClass: () => class Ctrl {},
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('allows @Public() handlers without delegating to passport', () => {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(true) };
    const parentSpy = vi
      .spyOn(AuthGuard('jwt').prototype, 'canActivate')
      .mockReturnValue(false as never);
    const guard = new JwtAuthGuard(reflector as unknown as Reflector);

    expect(guard.canActivate(makeContext())).toBe(true);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(IS_PUBLIC_KEY, expect.any(Array));
    expect(parentSpy).not.toHaveBeenCalled();
  });

  it('delegates non-public handlers to the passport guard', () => {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(undefined) };
    const parentSpy = vi
      .spyOn(AuthGuard('jwt').prototype, 'canActivate')
      .mockReturnValue('delegated' as never);
    const guard = new JwtAuthGuard(reflector as unknown as Reflector);
    const ctx = makeContext();

    expect(guard.canActivate(ctx)).toBe('delegated');
    expect(parentSpy).toHaveBeenCalledWith(ctx);
  });
});
