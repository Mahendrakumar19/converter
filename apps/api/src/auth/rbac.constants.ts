import { Prisma } from '@prisma/client';

export const ENTERPRISE_PERMISSIONS = [
  { code: 'projects:create', resource: 'projects', action: 'create' },
  { code: 'projects:read', resource: 'projects', action: 'read' },
  { code: 'projects:manage', resource: 'projects', action: 'manage' },
  { code: 'videos:upload', resource: 'videos', action: 'upload' },
  { code: 'videos:read', resource: 'videos', action: 'read' },
  { code: 'videos:delete', resource: 'videos', action: 'delete' },
  { code: 'transcriptions:create', resource: 'transcriptions', action: 'create' },
  { code: 'transcriptions:read', resource: 'transcriptions', action: 'read' },
  { code: 'translations:create', resource: 'translations', action: 'create' },
  { code: 'translations:read', resource: 'translations', action: 'read' },
  { code: 'translations:edit', resource: 'translations', action: 'edit' },
  { code: 'translations:review', resource: 'translations', action: 'review' },
  { code: 'translations:approve', resource: 'translations', action: 'approve' },
  { code: 'glossary:read', resource: 'glossary', action: 'read' },
  { code: 'glossary:manage', resource: 'glossary', action: 'manage' },
  { code: 'org:read', resource: 'org', action: 'read' },
  { code: 'org:manage', resource: 'org', action: 'manage' },
  { code: 'org:members:manage', resource: 'org_members', action: 'manage' },
  { code: 'org:roles:manage', resource: 'org_roles', action: 'manage' },
  { code: 'org:retention:manage', resource: 'org_retention', action: 'manage' },
  { code: 'org:sso:manage', resource: 'org_sso', action: 'manage' },
  { code: 'usage:read', resource: 'usage', action: 'read' },
  { code: 'audit:read', resource: 'audit', action: 'read' },
  { code: 'metrics:read', resource: 'metrics', action: 'read' },
] as const;

export const ENTERPRISE_ROLE_MATRIX: Record<
  string,
  { description: string; permissionCodes: string[] }
> = {
  ORGANIZATION_OWNER: {
    description: 'Organization owner with complete administrative and billing control',
    permissionCodes: ENTERPRISE_PERMISSIONS.map((p) => p.code),
  },
  ORGANIZATION_ADMIN: {
    description:
      'Organization administrator managing users, projects, glossary, and security',
    permissionCodes: ENTERPRISE_PERMISSIONS.map((p) => p.code),
  },
  PROJECT_MANAGER: {
    description:
      'Manages projects, media uploads, localization pipelines, and project members',
    permissionCodes: [
      'projects:create',
      'projects:read',
      'projects:manage',
      'videos:upload',
      'videos:read',
      'videos:delete',
      'transcriptions:create',
      'transcriptions:read',
      'translations:create',
      'translations:read',
      'translations:edit',
      'translations:review',
      'glossary:read',
      'glossary:manage',
      'org:read',
      'usage:read',
    ],
  },
  TRANSLATOR: {
    description: 'Creates and edits translations and glossary terms',
    permissionCodes: [
      'projects:read',
      'videos:read',
      'transcriptions:read',
      'translations:create',
      'translations:read',
      'translations:edit',
      'glossary:read',
      'glossary:manage',
      'org:read',
    ],
  },
  REVIEWER: {
    description:
      'Reviews, comments, approves, or rejects localized segments and translations',
    permissionCodes: [
      'projects:read',
      'videos:read',
      'transcriptions:read',
      'translations:read',
      'translations:edit',
      'translations:review',
      'translations:approve',
      'glossary:read',
      'org:read',
    ],
  },
  MEMBER: {
    description:
      'Standard workspace member able to upload media and trigger localization jobs',
    permissionCodes: [
      'projects:create',
      'projects:read',
      'videos:upload',
      'videos:read',
      'transcriptions:create',
      'transcriptions:read',
      'translations:create',
      'translations:read',
      'glossary:read',
      'org:read',
    ],
  },
  VIEWER: {
    description:
      'Read-only observer across projects, transcripts, translations, and glossary',
    permissionCodes: [
      'projects:read',
      'videos:read',
      'transcriptions:read',
      'translations:read',
      'glossary:read',
      'org:read',
    ],
  },
};

export async function provisionOrganizationRolesTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<{ rolesByName: Map<string, string>; allPermissionCodes: string[] }> {
  const existingPerms = await tx.permission.findMany();
  const permByCode = new Map(existingPerms.map((p) => [p.code, p.id]));

  for (const perm of ENTERPRISE_PERMISSIONS) {
    if (!permByCode.has(perm.code)) {
      const created = await tx.permission.upsert({
        where: { code: perm.code },
        update: { resource: perm.resource, action: perm.action },
        create: { code: perm.code, resource: perm.resource, action: perm.action },
      });
      permByCode.set(perm.code, created.id);
    }
  }

  const rolesByName = new Map<string, string>();
  for (const [roleName, def] of Object.entries(ENTERPRISE_ROLE_MATRIX)) {
    let role = await tx.role.findFirst({
      where: { organizationId, name: roleName },
    });
    if (!role) {
      role = await tx.role.create({
        data: {
          organizationId,
          name: roleName,
          description: def.description,
          isSystem: true,
        },
      });
    }
    rolesByName.set(roleName, role.id);

    const rolePermRows = def.permissionCodes
      .map((code) => permByCode.get(code))
      .filter((id): id is string => Boolean(id))
      .map((permissionId) => ({ roleId: role!.id, permissionId }));

    if (rolePermRows.length > 0) {
      await tx.rolePermission.createMany({
        data: rolePermRows,
        skipDuplicates: true,
      });
    }
  }

  return {
    rolesByName,
    allPermissionCodes: ENTERPRISE_PERMISSIONS.map((p) => p.code),
  };
}
