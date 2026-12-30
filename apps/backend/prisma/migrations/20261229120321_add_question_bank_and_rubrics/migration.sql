-- CreateTable
CREATE TABLE "questions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "is_curated" BOOLEAN NOT NULL DEFAULT false,
    "slug" TEXT,
    "external_id" TEXT,
    "modality" TEXT NOT NULL,
    "domain" TEXT NOT NULL DEFAULT 'SOFTWARE_ENGINEERING',
    "difficulty" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "quality_level" TEXT NOT NULL DEFAULT 'UNREVIEWED',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "current_version_number" INTEGER NOT NULL DEFAULT 1,
    "exposure_count" INTEGER NOT NULL DEFAULT 0,
    "max_exposures" INTEGER,
    "retired_at" TIMESTAMP(3),
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_versions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "is_curated" BOOLEAN NOT NULL DEFAULT false,
    "version_number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "prompt_markdown" TEXT NOT NULL,
    "max_points" INTEGER NOT NULL DEFAULT 10,
    "estimated_seconds" INTEGER NOT NULL DEFAULT 300,
    "spec" JSONB NOT NULL DEFAULT '{}',
    "answer_key" JSONB NOT NULL DEFAULT '{}',
    "content_hash" TEXT NOT NULL,
    "source_type" TEXT NOT NULL DEFAULT 'ORIGINAL',
    "source_reference" TEXT,
    "licence" TEXT,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubrics" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "question_version_id" TEXT NOT NULL,
    "is_curated" BOOLEAN NOT NULL DEFAULT false,
    "instructions" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rubrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubric_criteria" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "rubric_id" TEXT NOT NULL,
    "is_curated" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "max_points" INTEGER NOT NULL,
    "scoring_levels" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "rubric_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_reviews" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "question_version_id" TEXT NOT NULL,
    "is_curated" BOOLEAN NOT NULL DEFAULT false,
    "reviewer_type" TEXT NOT NULL,
    "reviewer_user_id" TEXT,
    "model_name" TEXT,
    "prompt_version" TEXT,
    "verdict" TEXT NOT NULL,
    "blind_answer_matched" BOOLEAN,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "questions_org_id_status_created_at_id_idx" ON "questions"("org_id", "status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "questions_org_id_modality_domain_difficulty_idx" ON "questions"("org_id", "modality", "domain", "difficulty");

-- CreateIndex
CREATE INDEX "questions_is_curated_status_domain_idx" ON "questions"("is_curated", "status", "domain");

-- CreateIndex
CREATE INDEX "questions_tags_gin_idx" ON "questions" USING GIN ("tags");

-- CreateIndex
CREATE UNIQUE INDEX "questions_org_id_id_key" ON "questions"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "questions_org_id_slug_key" ON "questions"("org_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "questions_org_id_external_id_key" ON "questions"("org_id", "external_id");

-- CreateIndex
CREATE INDEX "question_versions_org_id_question_id_idx" ON "question_versions"("org_id", "question_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_versions_org_id_id_key" ON "question_versions"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "question_versions_org_id_question_id_version_number_key" ON "question_versions"("org_id", "question_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "rubrics_org_id_id_key" ON "rubrics"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rubrics_org_id_question_version_id_key" ON "rubrics"("org_id", "question_version_id");

-- CreateIndex
CREATE INDEX "rubric_criteria_org_id_rubric_id_idx" ON "rubric_criteria"("org_id", "rubric_id");

-- CreateIndex
CREATE UNIQUE INDEX "rubric_criteria_org_id_rubric_id_sort_order_key" ON "rubric_criteria"("org_id", "rubric_id", "sort_order");

-- CreateIndex
CREATE INDEX "question_reviews_org_id_question_version_id_created_at_idx" ON "question_reviews"("org_id", "question_version_id", "created_at");

-- AddForeignKey
ALTER TABLE "question_versions" ADD CONSTRAINT "question_versions_org_id_question_id_fkey" FOREIGN KEY ("org_id", "question_id") REFERENCES "questions"("org_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubrics" ADD CONSTRAINT "rubrics_org_id_question_version_id_fkey" FOREIGN KEY ("org_id", "question_version_id") REFERENCES "question_versions"("org_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_org_id_rubric_id_fkey" FOREIGN KEY ("org_id", "rubric_id") REFERENCES "rubrics"("org_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_reviews" ADD CONSTRAINT "question_reviews_org_id_question_version_id_fkey" FOREIGN KEY ("org_id", "question_version_id") REFERENCES "question_versions"("org_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Active published scans. The tags GIN index is declared in schema.prisma, not here.
CREATE INDEX "questions_published_partial_idx"
  ON "questions" ("org_id", "created_at" DESC, "id" DESC)
  WHERE "status" = 'PUBLISHED';

-- Finite state-machine CHECK constraints.
ALTER TABLE "questions"
  ADD CONSTRAINT "questions_modality_check"
    CHECK ("modality" IN (
      'MCQ_SINGLE', 'MCQ_MULTI', 'NUMERIC_PARAM', 'SHORT_TEXT', 'CASE_STUDY',
      'CODING_ALGORITHMIC', 'CODING_PROJECT', 'SQL_LIVE', 'SYSTEM_DESIGN', 'ASYNC_VIDEO'
    )),
  ADD CONSTRAINT "questions_difficulty_check"
    CHECK ("difficulty" IN ('EASY', 'MEDIUM', 'HARD', 'EXPERT')),
  ADD CONSTRAINT "questions_status_check"
    CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  ADD CONSTRAINT "questions_quality_level_check"
    CHECK ("quality_level" IN ('UNREVIEWED', 'AI_CHECKED', 'REVIEWED', 'PILOTED', 'CALIBRATED'));

ALTER TABLE "question_versions"
  ADD CONSTRAINT "question_versions_source_type_check"
    CHECK ("source_type" IN (
      'ORIGINAL', 'AI_GENERATED', 'AI_ASSISTED', 'CLIENT_UPLOAD', 'LICENSED', 'OPEN_LICENCE'
    ));

ALTER TABLE "question_reviews"
  ADD CONSTRAINT "question_reviews_reviewer_type_check"
    CHECK ("reviewer_type" IN ('AUTOMATED_CHECK', 'AI_MODEL', 'HUMAN')),
  ADD CONSTRAINT "question_reviews_verdict_check"
    CHECK ("verdict" IN ('APPROVE', 'REQUEST_CHANGES', 'REJECT'));

    -- ============================================================================
    -- Split Curated Row-Level Security
    -- - Every tenant can SELECT its own rows OR curated rows ('__tessera_curated__').
    -- - tessera_app can ONLY insert/update its own non-curated rows (never curated rows).
    -- - question_versions, rubrics, rubric_criteria, and question_reviews have NO FOR UPDATE /
    --   FOR DELETE policies at all: they are strictly append-only (immutable) for every role!
    -- - Only offline tessera_migrator (never present in the running app) can seed
    --   and version curated rows ('__tessera_curated__', is_curated = true).
    -- ============================================================================

    -- 1. questions
    ALTER TABLE "questions" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "questions" FORCE ROW LEVEL SECURITY;

    CREATE POLICY "questions_select"
      ON "questions"
      FOR SELECT
      USING (
        "org_id" = current_setting('app.current_org_id', true)
        OR ("is_curated" = true AND "org_id" = '__tessera_curated__')
      );

    CREATE POLICY "questions_insert"
      ON "questions"
      FOR INSERT
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );

    CREATE POLICY "questions_update"
      ON "questions"
      FOR UPDATE
      USING (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      )
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );

    -- 2. question_versions (strictly append-only: no UPDATE or DELETE policies)
    ALTER TABLE "question_versions" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "question_versions" FORCE ROW LEVEL SECURITY;

    CREATE POLICY "question_versions_select"
      ON "question_versions"
      FOR SELECT
      USING (
        "org_id" = current_setting('app.current_org_id', true)
        OR ("is_curated" = true AND "org_id" = '__tessera_curated__')
      );

    CREATE POLICY "question_versions_insert"
      ON "question_versions"
      FOR INSERT
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );

    -- 3. rubrics (strictly append-only: no UPDATE or DELETE policies)
    ALTER TABLE "rubrics" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "rubrics" FORCE ROW LEVEL SECURITY;

    CREATE POLICY "rubrics_select"
      ON "rubrics"
      FOR SELECT
      USING (
        "org_id" = current_setting('app.current_org_id', true)
        OR ("is_curated" = true AND "org_id" = '__tessera_curated__')
      );

    CREATE POLICY "rubrics_insert"
      ON "rubrics"
      FOR INSERT
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );

    -- 4. rubric_criteria (strictly append-only: no UPDATE or DELETE policies)
    ALTER TABLE "rubric_criteria" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "rubric_criteria" FORCE ROW LEVEL SECURITY;

    CREATE POLICY "rubric_criteria_select"
      ON "rubric_criteria"
      FOR SELECT
      USING (
        "org_id" = current_setting('app.current_org_id', true)
        OR ("is_curated" = true AND "org_id" = '__tessera_curated__')
      );

    CREATE POLICY "rubric_criteria_insert"
      ON "rubric_criteria"
      FOR INSERT
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );

    -- 5. question_reviews (strictly append-only: no UPDATE or DELETE policies)
    ALTER TABLE "question_reviews" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "question_reviews" FORCE ROW LEVEL SECURITY;

    CREATE POLICY "question_reviews_select"
      ON "question_reviews"
      FOR SELECT
      USING (
        "org_id" = current_setting('app.current_org_id', true)
        OR ("is_curated" = true AND "org_id" = '__tessera_curated__')
      );

    CREATE POLICY "question_reviews_insert"
      ON "question_reviews"
      FOR INSERT
      WITH CHECK (
        (
          "org_id" = current_setting('app.current_org_id', true)
          AND "is_curated" = false
          AND "org_id" <> '__tessera_curated__'
        )
        OR (
          current_user = 'tessera_migrator'
          AND "is_curated" = true
          AND "org_id" = '__tessera_curated__'
        )
      );
