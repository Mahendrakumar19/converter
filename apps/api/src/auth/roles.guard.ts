import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from './auth.types';

export const ALLOWED_ROLES_KEY = 'allowedRoles';
export const Roles = (...roles: string[]) =>
  SetMetadata(ALLOWED_ROLES_KEY, roles);

/**
 * Enforces role-based authorization on endpoints decorated with @Roles(...).
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ALLOWED_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();
    const roleName = request.user?.roleName;

    if (!roleName || !requiredRoles.includes(roleName)) {
      throw new ForbiddenException({
        errorCode: 'INSUFFICIENT_ROLE_PERMISSIONS',
        message: 'Your role does not permit this operation.',
      });
    }

    return true;
  }
}
