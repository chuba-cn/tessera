import { Effect } from 'effect';
import * as v from 'valibot';
import type { Prisma, PrismaClient } from '../generated/prisma/client';
import type { CuratedSeedItem } from './curated-seed-catalog';
import {
  CURATED_ORG_ID,
  computeQuestionContentHash,
  MEASURED_QUALITY_LEVELS,
  normalizeQuestionSource,
  type QuestionSource,
} from './questions.domain';
import { validateQuestionBusinessRules } from './questions.programs';
import { CreateQuestionSchema, QuestionSourceSchema } from './schemas';

/**
 * CreateQuestionSchema defaults a missing source to ORIGINAL, which is right for a person typing in
 * the app but would hide an unlabelled pack here. PILOTED and CALIBRATED come from real results, so
 * a pack may not claim them.
 */
const CuratedLabelSchema = v.object({
  source: QuestionSourceSchema,
  qualityLevel: v.picklist(['UNREVIEWED', 'AI_CHECKED', 'REVIEWED'] as const),
});

const LATEST_VERSION_SELECT = {
  versionNumber: true,
  contentHash: true,
  sourceType: true,
  sourceReference: true,
  licence: true,
} satisfies Prisma.QuestionVersionSelect;

function isSameVersion(
  stored:
    | {
        contentHash: string;
        sourceType: string;
        sourceReference: string | null;
        licence: string | null;
      }
    | undefined,
  contentHash: string,
  source: QuestionSource,
): boolean {
  return (
    stored !== undefined &&
    stored.contentHash === contentHash &&
    stored.sourceType === source.type &&
    stored.sourceReference === source.reference &&
    stored.licence === source.licence
  );
}

export interface SeedSummary {
  readonly total: number;
  readonly created: number;
  readonly versioned: number;
  readonly unchanged: number;
  readonly metadataUpdated: number;
  readonly retired: number;
}

export interface SeedOptions {
  /**
   * Retire curated questions whose slug is no longer in rawItems. Only for the full catalog:
   * seeding a subset with this on would retire the rest of the bank.
   */
  readonly retireMissing?: boolean;
}

export async function ingestCuratedCatalog(
  prisma: PrismaClient,
  rawItems: readonly CuratedSeedItem[],
  options: SeedOptions = {},
): Promise<SeedSummary> {
  let created = 0;
  let versioned = 0;
  let unchanged = 0;
  let metadataUpdated = 0;

  if (options.retireMissing && rawItems.length === 0) {
    throw new Error('Refusing to retire the whole curated bank: the catalog is empty');
  }

  // 1. Preflight validate 100% of items + duplicate slugs BEFORE writing a single row to Postgres.
  const seenSlugs = new Set<string>();
  const validated = rawItems.map((raw, index) => {
    const parsed = v.safeParse(CreateQuestionSchema, raw);
    const labels = v.safeParse(CuratedLabelSchema, raw);
    if (!parsed.success || !labels.success) {
      const details = [...(parsed.issues ?? []), ...(labels.issues ?? [])]
        .map((i) => `${i.path?.map((p) => p.key).join('.') ?? 'root'}: ${i.message}`)
        .join('; ');
      throw new Error(
        `Curated seed item #${index} (${raw.slug}) failed schema validation: ${details}`,
      );
    }
    if (!parsed.output.slug) {
      throw new Error(`Curated seed item #${index} is missing a deterministic slug`);
    }
    if (seenSlugs.has(parsed.output.slug)) {
      throw new Error(`Duplicate curated seed slug "${parsed.output.slug}"`);
    }
    seenSlugs.add(parsed.output.slug);

    Effect.runSync(
      validateQuestionBusinessRules(parsed.output).pipe(
        Effect.mapError((err) => new Error(`Curated seed "${parsed.output.slug}": ${err.reason}`)),
      ),
    );
    const contentHash = computeQuestionContentHash(parsed.output);
    return {
      item: parsed.output,
      slug: parsed.output.slug,
      contentHash,
      source: normalizeQuestionSource(labels.output.source),
      qualityLevel: labels.output.qualityLevel,
    };
  });

  // 2. Single-query prefetch of existing curated hashes so idempotent re-runs finish in <200ms.
  const existingRows = await prisma.question.findMany({
    where: {
      orgId: CURATED_ORG_ID,
      isCurated: true,
      slug: { in: [...seenSlugs] },
    },
    select: {
      id: true,
      slug: true,
      modality: true,
      domain: true,
      difficulty: true,
      tags: true,
      status: true,
      qualityLevel: true,
      maxExposures: true,
      currentVersionNumber: true,
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: LATEST_VERSION_SELECT,
      },
    },
  });
  const existingBySlug = new Map(existingRows.map((row) => [row.slug, row]));

  for (const { item, slug, contentHash, source, qualityLevel } of validated) {
    const prefetched = existingBySlug.get(slug);
    if (prefetched && prefetched.modality !== item.modality) {
      throw new Error(
        `Curated slug "${slug}" cannot change modality from ${prefetched.modality} to ${item.modality}`,
      );
    }
    if (prefetched && isSameVersion(prefetched.versions[0], contentHash, source)) {
      const keptLevel = MEASURED_QUALITY_LEVELS.has(prefetched.qualityLevel)
        ? prefetched.qualityLevel
        : qualityLevel;
      const metadataMatches =
        prefetched.domain === item.domain &&
        prefetched.difficulty === item.difficulty &&
        prefetched.status === 'PUBLISHED' &&
        prefetched.qualityLevel === keptLevel &&
        prefetched.maxExposures === (item.maxExposures ?? null) &&
        prefetched.tags.join('\0') === item.tags.join('\0');
      if (metadataMatches) {
        unchanged += 1;
        continue;
      }
      await prisma.question.update({
        where: { orgId_id: { orgId: CURATED_ORG_ID, id: prefetched.id } },
        data: {
          domain: item.domain,
          difficulty: item.difficulty,
          tags: [...item.tags],
          status: 'PUBLISHED',
          qualityLevel: keptLevel,
          retiredAt: null,
          maxExposures: item.maxExposures ?? null,
        },
      });
      metadataUpdated += 1;
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.question.findUnique({
        where: { orgId_slug: { orgId: CURATED_ORG_ID, slug } },
        include: {
          versions: {
            orderBy: { versionNumber: 'desc' },
            take: 1,
            select: LATEST_VERSION_SELECT,
          },
        },
      });

      if (!existing) {
        const question = await tx.question.create({
          data: {
            orgId: CURATED_ORG_ID,
            isCurated: true,
            slug,
            modality: item.modality,
            domain: item.domain,
            difficulty: item.difficulty,
            status: 'PUBLISHED',
            qualityLevel,
            tags: [...item.tags],
            currentVersionNumber: 1,
            maxExposures: item.maxExposures ?? null,
          },
        });
        const version = await tx.questionVersion.create({
          data: {
            orgId: CURATED_ORG_ID,
            questionId: question.id,
            isCurated: true,
            versionNumber: 1,
            title: item.title,
            promptMarkdown: item.promptMarkdown,
            maxPoints: item.maxPoints,
            estimatedSeconds: item.estimatedSeconds,
            spec: item.spec as Prisma.InputJsonValue,
            answerKey: item.answerKey as Prisma.InputJsonValue,
            contentHash,
            sourceType: source.type,
            sourceReference: source.reference,
            licence: source.licence,
          },
        });
        if (item.rubric) {
          const rubric = await tx.rubric.create({
            data: {
              orgId: CURATED_ORG_ID,
              questionVersionId: version.id,
              isCurated: true,
              instructions: item.rubric.instructions ?? null,
            },
          });
          await tx.rubricCriterion.createMany({
            data: item.rubric.criteria.map((c) => ({
              orgId: CURATED_ORG_ID,
              rubricId: rubric.id,
              isCurated: true,
              sortOrder: c.sortOrder,
              title: c.title,
              description: c.description,
              maxPoints: c.maxPoints,
              scoringLevels: c.scoringLevels as unknown as Prisma.InputJsonValue,
            })),
          });
        }
        created += 1;
        return;
      }

      if (existing.modality !== item.modality) {
        throw new Error(
          `Curated slug "${slug}" cannot change modality from ${existing.modality} to ${item.modality}`,
        );
      }

      if (isSameVersion(existing.versions[0], contentHash, source)) {
        unchanged += 1;
        return;
      }

      const nextVersion = existing.currentVersionNumber + 1;
      const version = await tx.questionVersion.create({
        data: {
          orgId: CURATED_ORG_ID,
          questionId: existing.id,
          isCurated: true,
          versionNumber: nextVersion,
          title: item.title,
          promptMarkdown: item.promptMarkdown,
          maxPoints: item.maxPoints,
          estimatedSeconds: item.estimatedSeconds,
          spec: item.spec as Prisma.InputJsonValue,
          answerKey: item.answerKey as Prisma.InputJsonValue,
          contentHash,
          sourceType: source.type,
          sourceReference: source.reference,
          licence: source.licence,
        },
      });
      if (item.rubric) {
        const rubric = await tx.rubric.create({
          data: {
            orgId: CURATED_ORG_ID,
            questionVersionId: version.id,
            isCurated: true,
            instructions: item.rubric.instructions ?? null,
          },
        });
        await tx.rubricCriterion.createMany({
          data: item.rubric.criteria.map((c) => ({
            orgId: CURATED_ORG_ID,
            rubricId: rubric.id,
            isCurated: true,
            sortOrder: c.sortOrder,
            title: c.title,
            description: c.description,
            maxPoints: c.maxPoints,
            scoringLevels: c.scoringLevels as unknown as Prisma.InputJsonValue,
          })),
        });
      }
      await tx.question.update({
        where: { orgId_id: { orgId: CURATED_ORG_ID, id: existing.id } },
        data: {
          currentVersionNumber: nextVersion,
          domain: item.domain,
          difficulty: item.difficulty,
          tags: [...item.tags],
          status: 'PUBLISHED',
          qualityLevel:
            existing.versions[0]?.contentHash === contentHash &&
            MEASURED_QUALITY_LEVELS.has(existing.qualityLevel)
              ? existing.qualityLevel
              : qualityLevel,
          retiredAt: null,
          maxExposures: item.maxExposures ?? null,
        },
      });
      versioned += 1;
    });
  }

  const retired = options.retireMissing
    ? await prisma.question.updateMany({
        where: {
          orgId: CURATED_ORG_ID,
          isCurated: true,
          status: { not: 'RETIRED' },
          slug: { notIn: [...seenSlugs] },
        },
        data: { status: 'RETIRED', retiredAt: new Date() },
      })
    : { count: 0 };

  return {
    total: validated.length,
    created,
    versioned,
    unchanged,
    metadataUpdated,
    retired: retired.count,
  };
}
