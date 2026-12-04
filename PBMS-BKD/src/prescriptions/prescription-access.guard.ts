import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { hasPermission, PERMISSIONS, type AuthenticatedUser } from 'src/auth/permissions';

/**
 * The prescription database (PBPD) is open to employees with "prescription
 * database access" ticked on their profile, plus anyone whose role has the
 * prescription module (reviewers in PBMS) and full-access roles.
 */
@Injectable()
export class PrescriptionAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as unknown as (AuthenticatedUser & { hasPrescriptionAccess?: boolean }) | undefined;
    if (!user) throw new UnauthorizedException('Please sign in');
    if (user.hasPrescriptionAccess || hasPermission(user, PERMISSIONS.PRESCRIPTIONS)) return true;
    throw new ForbiddenException("You don't have access to the prescription database");
  }
}
