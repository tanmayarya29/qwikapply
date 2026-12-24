import { SetMetadata } from '@nestjs/common';

export type UserRole = 'user' | 'admin';

export const ROLES_KEY = 'roles';
/** Restricts a route (or controller) to users having one of the given roles. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
