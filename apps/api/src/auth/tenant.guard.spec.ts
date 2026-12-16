import { ForbiddenException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { TenantGuard } from './tenant.guard';

describe('TenantGuard', () => {
  const guard = new TenantGuard();

  const createContext = (
    user: Record<string, unknown> | undefined,
    headers: Record<string, string> = {},
  ): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user, headers }),
      }),
    }) as unknown as ExecutionContext;

  it('allows request when user organization matches', () => {
    const ctx = createContext(
      { userId: 'u1', organizationId: 'org-1' },
      { 'x-organization-id': 'org-1' },
    );
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects request with missing organization context', () => {
    const ctx = createContext({ userId: 'u1' });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('rejects cross-organization access when header mismatches', () => {
    const ctx = createContext(
      { userId: 'u1', organizationId: 'org-1' },
      { 'x-organization-id': 'org-2' },
    );
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });
});
