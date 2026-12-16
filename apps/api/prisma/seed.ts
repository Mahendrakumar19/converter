import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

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
];

export const ENTERPRISE_ROLE_MATRIX: Record<
  string,
  { description: string; permissionCodes: string[] }
> = {
  ORGANIZATION_OWNER: {
    description: 'Organization owner with complete administrative and billing control',
    permissionCodes: ENTERPRISE_PERMISSIONS.map((p) => p.code),
  },
  ORGANIZATION_ADMIN: {
    description: 'Organization administrator managing users, projects, glossary, and security',
    permissionCodes: ENTERPRISE_PERMISSIONS.map((p) => p.code),
  },
  PROJECT_MANAGER: {
    description: 'Manages projects, media uploads, localization pipelines, and project members',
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
    description: 'Reviews, comments, approves, or rejects localized segments and translations',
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
    description: 'Standard workspace member able to upload media and trigger localization jobs',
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
    description: 'Read-only observer across projects, transcripts, translations, and glossary',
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

export async function provisionOrganizationRoles(orgId: string) {
  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  const createdRoles = new Map<string, string>();
  for (const [roleName, def] of Object.entries(ENTERPRISE_ROLE_MATRIX)) {
    let role = await prisma.role.findFirst({
      where: { organizationId: orgId, name: roleName },
    });
    if (!role) {
      role = await prisma.role.create({
        data: {
          organizationId: orgId,
          name: roleName,
          description: def.description,
          isSystem: true,
        },
      });
    }
    createdRoles.set(roleName, role.id);

    for (const code of def.permissionCodes) {
      const permissionId = permByCode.get(code);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  // Keep legacy "Organization Admin" role synchronized with full permissions for existing org members
  const legacyAdmin = await prisma.role.findFirst({
    where: { organizationId: orgId, name: 'Organization Admin' },
  });
  if (legacyAdmin) {
    createdRoles.set('Organization Admin', legacyAdmin.id);
    for (const perm of allPerms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: legacyAdmin.id, permissionId: perm.id } },
        update: {},
        create: { roleId: legacyAdmin.id, permissionId: perm.id },
      });
    }
  }

  return createdRoles;
}

async function main() {
  const defaultLanguages = [
    { code: 'en', name: 'English', nativeName: 'English', isRtl: false },
    { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', isRtl: false },
    { code: 'es', name: 'Spanish', nativeName: 'Español', isRtl: false },
    { code: 'fr', name: 'French', nativeName: 'Français', isRtl: false },
    { code: 'de', name: 'German', nativeName: 'Deutsch', isRtl: false },
    { code: 'ja', name: 'Japanese', nativeName: '日本語', isRtl: false },
    { code: 'ko', name: 'Korean', nativeName: '한국어', isRtl: false },
    { code: 'ar', name: 'Arabic', nativeName: 'العربية', isRtl: true },
    { code: 'pt', name: 'Portuguese', nativeName: 'Português', isRtl: false },
    { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文', isRtl: false },
  ];

  for (const lang of defaultLanguages) {
    await prisma.language.upsert({
      where: { code: lang.code },
      update: {},
      create: lang,
    });
  }

  for (const perm of ENTERPRISE_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: { resource: perm.resource, action: perm.action },
      create: perm,
    });
  }

  // Provision enterprise roles across ALL existing organizations safely
  const existingOrgs = await prisma.organization.findMany();
  for (const existingOrg of existingOrgs) {
    await provisionOrganizationRoles(existingOrg.id);
  }

  const org = await prisma.organization.upsert({
    where: { slug: 'enterprise-demo' },
    update: {},
    create: {
      name: 'Enterprise Media Studio',
      slug: 'enterprise-demo',
      planTier: 'enterprise',
    },
  });

  const orgRoles = await provisionOrganizationRoles(org.id);
  const ownerRoleId =
    orgRoles.get('Organization Admin') ?? orgRoles.get('ORGANIZATION_OWNER')!;

  const defaultPassword =
    process.env.SEED_ADMIN_PASSWORD ?? 'AdminDevPassword123!';
  const passwordHash = await bcrypt.hash(defaultPassword, 10);

  const adminUser = await prisma.user.upsert({
    where: { email: 'admin@enterprise-demo.local' },
    update: {},
    create: {
      email: 'admin@enterprise-demo.local',
      fullName: 'Studio Admin',
      passwordHash,
      isSuperAdmin: true,
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.organizationMember.upsert({
    where: {
      organizationId_userId: {
        organizationId: org.id,
        userId: adminUser.id,
      },
    },
    update: {},
    create: {
      organizationId: org.id,
      userId: adminUser.id,
      roleId: ownerRoleId,
    },
  });

  const existingProject = await prisma.project.findFirst({
    where: { organizationId: org.id, name: 'Default Localization Project' },
  });

  if (!existingProject) {
    await prisma.project.create({
      data: {
        organizationId: org.id,
        createdBy: adminUser.id,
        name: 'Default Localization Project',
        description: 'Initial workspace for media ingestion, transcription, and translation',
        defaultSourceLanguage: 'en',
      },
    });
  }

  // Sample glossary seed entries for demo organization (idempotent check)
  const demoGlossary = [
    {
      sourceTerm: 'PostgreSQL',
      preferredTerm: 'PostgreSQL',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      doNotTranslate: true,
      caseSensitive: true,
      category: 'Database',
      context: 'Keep database product name verbatim in Hindi speech/subtitles',
    },
    {
      sourceTerm: 'Cloud Computing',
      preferredTerm: 'क्लाउड कंप्यूटिंग',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      doNotTranslate: false,
      caseSensitive: false,
      category: 'Cloud',
      context: 'Standard Hindi transliteration for Cloud Computing',
    },
  ];

  for (const item of demoGlossary) {
    const existing = await prisma.glossaryEntry.findFirst({
      where: {
        organizationId: org.id,
        projectId: null,
        sourceLanguage: item.sourceLanguage,
        targetLanguage: item.targetLanguage,
        sourceTerm: { equals: item.sourceTerm, mode: 'insensitive' },
      },
    });
    if (!existing) {
      await prisma.glossaryEntry.create({
        data: {
          organizationId: org.id,
          createdBy: adminUser.id,
          ...item,
        },
      });
    }
  }
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error('Seed failed:', error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
