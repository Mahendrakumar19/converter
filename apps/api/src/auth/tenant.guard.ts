import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthenticatedUser } from './auth.types';

/**
 * Ensures every protected tenant request has a resolved organizationId
 * and rejects mismatched X-Organization-Id headers to enforce strict isolation.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      headers: Record<string, string | string[] | undefined>;
    }>();

    const user = request.user;
    if (!user?.organizationId) {
      throw new ForbiddenException({
        errorCode: 'TENANT_CONTEXT_MISSING',
        message: 'Authenticated user has no active organization context.',
      });
    }

    const headerOrgId = request.headers['x-organization-id'];
    if (
      typeof headerOrgId === 'string' &&
      headerOrgId.trim().length > 0 &&
      headerOrgId.trim() !== user.organizationId
    ) {
      throw new ForbiddenException({
        errorCode: 'CROSS_TENANT_ACCESS_DENIED',
        message: 'Cross-organization access is forbidden.',
      });
    }

    return true;
  }
}
