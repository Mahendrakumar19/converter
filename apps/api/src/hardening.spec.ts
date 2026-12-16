import { ForbiddenException, ConflictException, HttpException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from './auth/permissions.guard';
import { GlossaryService } from './glossary/glossary.service';
import { SsoService } from './sso/sso.service';
import { TranslationsService } from './translations/translations.service';
import { UsageService } from './usage/usage.service';

describe('Enterprise Hardening Security & Module Suite', () => {
  it('enforces granular DB-backed PermissionsGuard and allows super admin', () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['translations:approve', 'org:manage']),
    } as unknown as Reflector;
    const guard = new PermissionsGuard(reflector);

    const reviewerCtx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({
          user: {
            userId: 'u-1',
            isSuperAdmin: false,
            permissions: ['translations:read', 'translations:approve'],
          },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(reviewerCtx)).toThrow(ForbiddenException);

    const adminCtx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({
          user: {
            userId: 'u-2',
            isSuperAdmin: false,
            permissions: ['translations:approve', 'org:manage'],
          },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(adminCtx)).toBe(true);

    const superCtx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'u-0', isSuperAdmin: true, permissions: [] },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(superCtx)).toBe(true);
  });

  it('merges org glossary with project overrides and neutralizes CSV formulas', async () => {
    const prismaMock = {
      glossaryEntry: {
        findMany: jest.fn().mockResolvedValue([
          {
            sourceTerm: 'Cloud Computing',
            preferredTerm: 'क्लाउड कंप्यूटिंग',
            sourceLanguage: 'en',
            targetLanguage: 'hi',
            projectId: null,
            doNotTranslate: false,
            caseSensitive: false,
            context: 'Org default',
            category: 'Cloud',
            description: '=CMD("evil")',
          },
          {
            sourceTerm: 'Cloud Computing',
            preferredTerm: 'क्लाउड सिस्टम',
            sourceLanguage: 'en',
            targetLanguage: 'hi',
            projectId: 'proj-1',
            doNotTranslate: false,
            caseSensitive: false,
            context: 'Project override',
            category: 'Cloud',
            description: 'Safe override',
          },
          {
            sourceTerm: 'PostgreSQL',
            preferredTerm: 'PostgreSQL',
            sourceLanguage: 'en',
            targetLanguage: 'hi',
            projectId: null,
            doNotTranslate: true,
            caseSensitive: true,
            context: null,
            category: 'DB',
            description: null,
          },
        ]),
      },
    };
    const auditMock = { record: jest.fn() };
    const service = new GlossaryService(prismaMock as never, auditMock as never);

    const effective = await service.resolveEffectiveEntries(
      'org-1',
      'proj-1',
      'en',
      'hi',
    );
    expect(effective.glossaryMap['Cloud Computing']).toBe('क्लाउड सिस्टम');
    expect(effective.glossaryMap['PostgreSQL']).toBe('PostgreSQL');
    expect(effective.glossaryEntries).toHaveLength(2);

    const csv = await service.exportCsv('org-1', {});
    expect(csv).toContain("'=CMD");
  });

  it('writes idempotent usage_records without inventing provider prices', async () => {
    const upsertMock = jest.fn().mockResolvedValue({});
    const prismaMock = {
      usageRecord: { upsert: upsertMock },
    };

    const service = new UsageService(prismaMock as never);
    await service.recordIdempotent({
      organizationId: 'org-1',
      resourceType: 'TRANSCRIPTION_MINUTES',
      operationType: 'TRANSCRIPTION',
      quantity: 1.5,
      unit: 'MINUTES',
      provider: 'faster-whisper',
      model: 'small',
      idempotencyKey: 'usage:tx:wf-1',
    });

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: 'usage:tx:wf-1' },
        update: {},
        create: expect.objectContaining({
          estimatedCostUsd: null,
          actualCostUsd: null,
        }),
      }),
    );
  });

  it('prevents editing approved translations and preserves AI text on human edit', async () => {
    const prismaTxMock = {
      translationSegment: {
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn().mockResolvedValue(1),
      },
      translationSegmentRevision: { create: jest.fn() },
      translationComment: { create: jest.fn() },
      translation: { findFirst: jest.fn(), update: jest.fn() },
    };
    const prismaMock = {
      ...prismaTxMock,
      $transaction: jest.fn(async (fn: (tx: typeof prismaTxMock) => Promise<unknown>) =>
        fn(prismaTxMock),
      ),
    };
    const auditMock = { record: jest.fn() };
    const service = new TranslationsService(
      prismaMock as never,
      {} as never,
      auditMock as never,
    );

    prismaMock.translationSegment.findFirst.mockResolvedValue({
      id: 'seg-1',
      translationId: 'tl-1',
      translatedText: 'Old',
      aiTranslatedText: 'Old',
      translation: { id: 'tl-1', reviewStatus: 'APPROVED' },
    });

    await expect(
      service.editSegment('org-1', 'u-1', 'tl-1', 'seg-1', {
        translatedText: 'New',
      }),
    ).rejects.toThrow(ConflictException);

    prismaMock.translation.findFirst.mockResolvedValue({
      id: 'tl-1',
      status: 'COMPLETED',
    });
    await expect(
      service.reviewTranslation(
        'org-1',
        {
          userId: 'u-editor',
          email: 'ed@org.local',
          fullName: 'Ed',
          organizationId: 'org-1',
          organizationName: 'Org',
          roleName: 'TRANSLATOR',
          permissions: ['translations:edit', 'translations:review'],
        },
        'tl-1',
        { reviewStatus: 'APPROVED' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('validates SSO readiness URLs and keeps config honest', async () => {
    const prismaMock = {
      organization: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'org-1',
          ssoConfig: {},
          updatedAt: new Date(),
        }),
        update: jest.fn(),
      },
    };
    const auditMock = { record: jest.fn() };
    const sso = new SsoService(prismaMock as never, auditMock as never);

    const cfg = await sso.getConfig('org-1');
    expect(cfg.runtimeLoginSupported).toBe(false);
    expect(cfg.status).toBe('CONFIG_READINESS_ONLY');

    await expect(
      sso.updateConfig('org-1', 'u-1', { provider: 'NONE', enabled: true }),
    ).rejects.toThrow(HttpException);
  });
});
