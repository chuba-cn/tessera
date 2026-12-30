import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { AuditService } from '../audit';
import type { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaClient } from '../generated/prisma/client';
import type { OutboxService } from '../outbox';
import { TenantScopedService } from '../prisma/tenant-scoped.service';
import { ingestCuratedCatalog } from './curated-seed';
import { buildCuratedQuestionCatalog } from './curated-seed-catalog';
import { CURATED_ORG_ID } from './questions.domain';
import { QuestionsService } from './questions.service';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for live RLS tests`);
  return value;
}

describe('questions / question_versions / rubrics Split Curated RLS & Copy-on-Write', () => {
  const orgA = `q-rls-a-${randomUUID()}`;
  const orgB = `q-rls-b-${randomUUID()}`;

  const appPool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
  const migratorPool = new Pool({ connectionString: requireEnv('MIGRATE_DATABASE_URL') });
  const migratorPrisma = new PrismaClient({ adapter: new PrismaPg(migratorPool) });

  const tenantScoped = new TenantScopedService(
    appPrisma as unknown as ConstructorParameters<typeof TenantScopedService>[0],
  );
  const audit = { recordInTx: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const outbox = {
    enqueueInTx: jest.fn().mockResolvedValue(undefined),
  } as unknown as OutboxService;
  const wideEvent = { enrich: jest.fn() } as unknown as WideEventService;
  const service = new QuestionsService(tenantScoped, audit, outbox, wideEvent);

  afterAll(async () => {
    await appPrisma.$disconnect();
    await appPool.end();
    await migratorPrisma.$disconnect();
    await migratorPool.end();
  }, 15_000);

  it('enforces Copy-on-Write immutability, tenant isolation, curated read-only sharing, exposure caps, and idempotent seeding', async () => {
    // 1. Seed a curated sample via tessera_migrator and verify idempotency on 2nd run
    const sampleCurated = buildCuratedQuestionCatalog().slice(0, 3);

    const firstSeed = await ingestCuratedCatalog(migratorPrisma, sampleCurated);
    expect(firstSeed.total).toBe(3);
    const secondSeed = await ingestCuratedCatalog(migratorPrisma, sampleCurated);
    expect(secondSeed.unchanged).toBe(3);
    expect(secondSeed.created).toBe(0);
    expect(secondSeed.versioned).toBe(0);

    // 2. Org A creates a published question (v1), edits it -> mints v2 without mutating v1
    const created = await service.create(
      orgA,
      {
        modality: 'MCQ_SINGLE',
        domain: 'SOFTWARE_ENGINEERING',
        difficulty: 'EASY',
        status: 'PUBLISHED',
        tags: ['rls'],
        maxExposures: 2,
        title: 'Original v1 Title',
        promptMarkdown: 'What is 1 + 1?',
        maxPoints: 10,
        estimatedSeconds: 60,
        spec: {
          options: [
            { id: 'a', labelMarkdown: '2' },
            { id: 'b', labelMarkdown: '3' },
          ],
          shuffleOptions: true,
        },
        answerKey: { correctOptionId: 'a' },
      },
      { userId: 'u-a', role: 'owner' },
    );
    expect(created.currentVersionNumber).toBe(1);

    const edited = await service.createNextVersion(
      orgA,
      created.id,
      {
        title: 'Updated v2 Title',
        promptMarkdown: 'What is 2 + 2?',
        maxPoints: 10,
        estimatedSeconds: 60,
        spec: {
          options: [
            { id: 'a', labelMarkdown: '4' },
            { id: 'b', labelMarkdown: '5' },
          ],
          shuffleOptions: true,
        },
        answerKey: { correctOptionId: 'a' },
      },
      { userId: 'u-a', role: 'owner' },
    );
    expect(edited.currentVersionNumber).toBe(2);
    expect(edited.versionNumbers).toEqual([1, 2]);

    const v1 = await service.getVersion(orgA, created.id, 1);
    expect(v1.title).toBe('Original v1 Title');

    // 3. Org B cannot read Org A's question, CAN read curated questions, and CANNOT edit curated rows
    await expect(service.getDetail(orgB, created.id)).rejects.toThrow(NotFoundException);
    const orgBPrivate = await service.list(orgB, { includeCurated: false, limit: 50 });
    expect(orgBPrivate.items).toHaveLength(0);

    const orgBWithCurated = await service.list(orgB, { includeCurated: true, limit: 10 });
    const curatedItem = orgBWithCurated.items.find(
      (q) => q.isCurated && q.orgId === CURATED_ORG_ID,
    );
    expect(curatedItem).toBeDefined();

    if (curatedItem) {
      await expect(
        service.createNextVersion(
          orgB,
          curatedItem.id,
          {
            title: 'Attempted Curated Tamper',
            promptMarkdown: 'Nope',
            maxPoints: 10,
            estimatedSeconds: 60,
            spec: {},
            answerKey: {},
          },
          { userId: 'u-b', role: 'owner' },
        ),
      ).rejects.toThrow(ForbiddenException);
    }

    // 4. Direct Postgres RLS denies UPDATE and DELETE on question_versions for tessera_app
    const updatedVersions = await tenantScoped.run(orgA, (tx) =>
      tx.questionVersion.updateMany({ where: { id: v1.id }, data: { title: 'Hacked' } }),
    );
    expect(updatedVersions.count).toBe(0);

    const deletedVersions = await tenantScoped.run(orgA, (tx) =>
      tx.questionVersion.deleteMany({ where: { id: v1.id } }),
    );
    expect(deletedVersions.count).toBe(0);

    // 5. Real Postgres RLS WITH CHECK rejects tessera_app writes into __tessera_curated__ or isCurated=true
    await expect(
      tenantScoped.run(CURATED_ORG_ID, (tx) =>
        tx.question.create({
          data: {
            orgId: CURATED_ORG_ID,
            isCurated: true,
            modality: 'MCQ_SINGLE',
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);

    await expect(
      tenantScoped.run(orgA, (tx) =>
        tx.question.create({
          data: {
            orgId: orgA,
            isCurated: true,
            modality: 'MCQ_SINGLE',
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);

    // 6. Exposure cap auto-retires on reaching maxExposures (2), once, for the whole batch
    const countOnce = () =>
      tenantScoped.run(orgA, (tx) =>
        service.recordExposuresInTx(tx, orgA, [created.id, created.id, curatedItem?.id ?? '']),
      );
    expect(await countOnce()).toEqual([
      { questionId: created.id, exposureCount: 1, autoRetired: false },
    ]);
    expect(await countOnce()).toEqual([
      { questionId: created.id, exposureCount: 2, autoRetired: true },
    ]);
    const retired = await service.getDetail(orgA, created.id);
    expect(retired.status).toBe('RETIRED');
    expect(retired.retiredAt).not.toBeNull();
    // An attempt that had already picked the question still counts, without retiring it twice.
    expect(await countOnce()).toEqual([
      { questionId: created.id, exposureCount: 3, autoRetired: false },
    ]);

    // 7. Even the table owner cannot delete a question or its immutable history
    const deleted = await migratorPrisma.question.deleteMany({
      where: { orgId: CURATED_ORG_ID, slug: sampleCurated[0].slug },
    });
    expect(deleted.count).toBe(0);
  }, 30_000);

  it('retires a capped question exactly once when a whole cohort starts together', async () => {
    const question = await service.create(
      orgA,
      {
        modality: 'MCQ_SINGLE',
        domain: 'SOFTWARE_ENGINEERING',
        difficulty: 'EASY',
        status: 'PUBLISHED',
        tags: [],
        maxExposures: 10,
        title: 'Capped',
        promptMarkdown: 'What is 1 + 1?',
        maxPoints: 10,
        estimatedSeconds: 60,
        spec: {
          options: [
            { id: 'x', labelMarkdown: '2' },
            { id: 'y', labelMarkdown: '3' },
          ],
          shuffleOptions: true,
        },
        answerKey: { correctOptionId: 'x' },
      },
      { userId: 'u-a', role: 'owner' },
    );

    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        tenantScoped.run(orgA, (tx) => service.recordExposuresInTx(tx, orgA, [question.id]), {
          maxWait: 30_000,
          timeout: 30_000,
        }),
      ),
    );

    expect(results.flat().filter((exposure) => exposure.autoRetired)).toEqual([
      { questionId: question.id, exposureCount: 10, autoRetired: true },
    ]);
    const after = await service.getDetail(orgA, question.id);
    expect(after).toMatchObject({ status: 'RETIRED', exposureCount: 30 });
  }, 60_000);

  it('records append-only reviews, blocks self-approval, and resets quality after an edit', async () => {
    const author = { userId: 'u-author', role: 'recruiter' };
    const reviewer = { userId: 'u-reviewer', role: 'reviewer' };
    const content = {
      title: 'Reviewed question',
      promptMarkdown: 'What is 1 + 1?',
      maxPoints: 10,
      estimatedSeconds: 60,
      spec: {
        options: [
          { id: 'x', labelMarkdown: '2' },
          { id: 'y', labelMarkdown: '3' },
        ],
        shuffleOptions: true,
      },
      answerKey: { correctOptionId: 'x' },
    };
    const input = {
      ...content,
      externalId: 'HR-001',
      source: { type: 'AI_GENERATED', reference: 'job-1' },
      modality: 'MCQ_SINGLE',
      domain: 'SOFTWARE_ENGINEERING',
      difficulty: 'EASY',
      status: 'PUBLISHED',
      tags: [],
    } as const;

    const question = await service.create(orgA, input, author);
    expect(question).toMatchObject({ externalId: 'HR-001', qualityLevel: 'UNREVIEWED' });
    await expect(service.create(orgA, input, author)).rejects.toThrow(ConflictException);
    // The same external id belongs to a different company here, so it must not collide.
    await expect(service.create(orgB, input, author)).resolves.toMatchObject({ orgId: orgB });

    await expect(
      service.review(orgA, question.id, 1, { verdict: 'APPROVE' }, author),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.review(orgB, question.id, 1, { verdict: 'APPROVE' }, reviewer),
    ).rejects.toThrow(NotFoundException);

    const approved = await service.review(
      orgA,
      question.id,
      1,
      { verdict: 'APPROVE', blindAnswerMatched: true },
      reviewer,
    );
    expect(approved.qualityLevel).toBe('REVIEWED');
    expect(audit.recordInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'question.reviewed', actorUserId: 'u-reviewer' }),
    );
    expect(outbox.enqueueInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: 'question.reviewed', aggregateId: question.id }),
    );
    expect(approved.currentVersion.reviews).toHaveLength(1);
    expect(approved.currentVersion.reviews[0]).toMatchObject({
      reviewerType: 'HUMAN',
      reviewerUserId: 'u-reviewer',
      verdict: 'APPROVE',
      blindAnswerMatched: true,
    });

    const cloned = await service.cloneToOrg(orgA, question.id, author);
    expect(cloned).toMatchObject({ externalId: null, qualityLevel: 'REVIEWED' });
    expect(cloned.currentVersion.source.type).toBe('AI_GENERATED');

    const edited = await service.createNextVersion(orgA, question.id, content, author);
    expect(edited.qualityLevel).toBe('UNREVIEWED');
    expect(edited.currentVersion.source).toMatchObject({ type: 'AI_ASSISTED', reference: 'job-1' });
    expect(edited.currentVersion.reviews).toEqual([]);
    await expect(
      service.review(orgA, question.id, 1, { verdict: 'APPROVE' }, reviewer),
    ).rejects.toThrow(ConflictException);

    const v1 = await service.getVersion(orgA, question.id, 1);
    expect(v1.reviews).toHaveLength(1);
    const tampered = await tenantScoped.run(orgA, (tx) =>
      tx.questionReview.updateMany({
        where: { id: v1.reviews[0].id },
        data: { verdict: 'REJECT' },
      }),
    );
    const erased = await tenantScoped.run(orgA, (tx) =>
      tx.questionReview.deleteMany({ where: { id: v1.reviews[0].id } }),
    );
    expect([tampered.count, erased.count]).toEqual([0, 0]);
  }, 30_000);

  const draftFor = (label: string) =>
    ({
      title: `${label} ${randomUUID()}`,
      promptMarkdown: 'What is 1 + 1?',
      maxPoints: 10,
      estimatedSeconds: 60,
      spec: {
        options: [
          { id: 'x', labelMarkdown: '2' },
          { id: 'y', labelMarkdown: '3' },
        ],
        shuffleOptions: true,
      },
      answerKey: { correctOptionId: 'x' },
      modality: 'MCQ_SINGLE',
      domain: 'SOFTWARE_ENGINEERING',
      difficulty: 'EASY',
      status: 'PUBLISHED',
      tags: [],
    }) as const;
  const bob = { userId: 'u-bob', role: 'hiring_manager' };
  const alice = { userId: 'u-alice', role: 'hiring_manager' };

  it('stops an author approving their own text through a clone or an unchanged save', async () => {
    const draft = draftFor('Self review');
    const question = await service.create(orgA, draft, bob);

    const clone = await service.cloneToOrg(orgA, question.id, alice);
    await expect(service.review(orgA, clone.id, 1, { verdict: 'APPROVE' }, bob)).rejects.toThrow(
      ConflictException,
    );
    await expect(
      service.review(orgA, clone.id, 1, { verdict: 'APPROVE' }, alice),
    ).resolves.toMatchObject({ qualityLevel: 'REVIEWED' });

    await service.createNextVersion(orgA, question.id, draft, alice);
    await expect(service.review(orgA, question.id, 2, { verdict: 'APPROVE' }, bob)).rejects.toThrow(
      ConflictException,
    );
  }, 30_000);

  it('never leaves edited text marked as reviewed when an edit and a review collide', async () => {
    for (let round = 0; round < 8; round += 1) {
      const draft = draftFor('Race');
      const question = await service.create(orgA, draft, bob);
      const [edit] = await Promise.allSettled([
        service.createNextVersion(orgA, question.id, { ...draft, title: 'Edited' }, bob),
        service.review(orgA, question.id, 1, { verdict: 'APPROVE' }, alice),
      ]);
      expect(edit.status).toBe('fulfilled');
      const after = await service.getDetail(orgA, question.id);
      expect(after).toMatchObject({ currentVersionNumber: 2, qualityLevel: 'UNREVIEWED' });
      expect(after.currentVersion.reviews).toEqual([]);
    }
  }, 90_000);

  it('refuses reviews of curated or retired questions, and forged review rows', async () => {
    const curated = await migratorPrisma.question.findFirstOrThrow({
      where: { orgId: CURATED_ORG_ID, status: 'PUBLISHED' },
    });
    await expect(
      service.review(orgA, curated.id, 1, { verdict: 'APPROVE' }, alice),
    ).rejects.toThrow(ForbiddenException);

    const question = await service.create(orgA, draftFor('Retired'), bob);
    await service.retire(orgA, question.id, bob);
    await expect(
      service.review(orgA, question.id, 1, { verdict: 'APPROVE' }, alice),
    ).rejects.toThrow(ConflictException);

    const forge = (row: { orgId: string; isCurated: boolean }) =>
      tenantScoped.run(orgA, (tx) =>
        tx.questionReview.create({
          data: {
            ...row,
            questionVersionId: question.currentVersion.id,
            reviewerType: 'HUMAN',
            verdict: 'APPROVE',
          },
        }),
      );
    await expect(forge({ orgId: orgB, isCurated: false })).rejects.toThrow(/row-level security/i);
    await expect(forge({ orgId: orgA, isCurated: true })).rejects.toThrow(/row-level security/i);
  }, 30_000);

  it('keeps an earned level when only the licence changes, and drops it when the text does', async () => {
    const [base] = buildCuratedQuestionCatalog();
    const item = { ...base, slug: `curated-test-${randomUUID()}` };
    const slugFilter = { orgId_slug: { orgId: CURATED_ORG_ID, slug: item.slug } };
    expect(await ingestCuratedCatalog(migratorPrisma, [item])).toMatchObject({ created: 1 });

    await migratorPrisma.question.update({
      where: slugFilter,
      data: { qualityLevel: 'CALIBRATED' },
    });
    expect(await ingestCuratedCatalog(migratorPrisma, [item])).toMatchObject({ unchanged: 1 });

    const relicensed = {
      ...item,
      source: { type: 'OPEN_LICENCE', reference: 'https://example.com', licence: 'MIT' },
    } as const;
    expect(await ingestCuratedCatalog(migratorPrisma, [relicensed])).toMatchObject({
      versioned: 1,
    });
    await expect(
      migratorPrisma.question.findUniqueOrThrow({ where: slugFilter }),
    ).resolves.toMatchObject({ currentVersionNumber: 2, qualityLevel: 'CALIBRATED' });

    const reworded = { ...relicensed, promptMarkdown: `${item.promptMarkdown} Explain.` };
    expect(await ingestCuratedCatalog(migratorPrisma, [reworded])).toMatchObject({ versioned: 1 });
    await expect(
      migratorPrisma.question.findUniqueOrThrow({ where: slugFilter }),
    ).resolves.toMatchObject({ currentVersionNumber: 3, qualityLevel: 'UNREVIEWED' });

    const unlabelled = { ...item, source: undefined } as unknown as typeof item;
    await expect(ingestCuratedCatalog(migratorPrisma, [unlabelled])).rejects.toThrow(/source/);

    await migratorPrisma.question.update({
      where: slugFilter,
      data: { status: 'RETIRED', retiredAt: new Date() },
    });
  }, 30_000);
});
