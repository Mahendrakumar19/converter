export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string;
  organizationId: string;
  organizationName: string;
  roleName: string;
  permissions: string[];
  sessionId?: string;
  isSuperAdmin?: boolean;
  emailVerified?: boolean;
}
