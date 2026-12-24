-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "request_id" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_brandings" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "company_name" TEXT,
    "logo_url" TEXT,
    "primary_color" TEXT NOT NULL DEFAULT '#1F4E4A',
    "accent_color" TEXT NOT NULL DEFAULT '#C46B4E',
    "welcome_message" TEXT,
    "completion_message" TEXT,
    "hide_platform_badge" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "org_brandings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_org_id_created_at_id_idx" ON "audit_logs"("org_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_org_id_resource_type_resource_id_idx" ON "audit_logs"("org_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "audit_logs_org_id_action_idx" ON "audit_logs"("org_id", "action");

-- CreateIndex
CREATE UNIQUE INDEX "org_brandings_org_id_key" ON "org_brandings"("org_id");

-- Append-only tenant-scoped RLS for audit_logs: SELECT and INSERT only (no UPDATE/DELETE policy).
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_select ON "audit_logs"
  FOR SELECT
  USING ("org_id" = current_setting('app.current_org_id', true));

CREATE POLICY tenant_isolation_insert ON "audit_logs"
  FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.current_org_id', true));

-- Standard tenant-scoped RLS for org_brandings.
ALTER TABLE "org_brandings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_brandings" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "org_brandings"
  USING ("org_id" = current_setting('app.current_org_id', true))
  WITH CHECK ("org_id" = current_setting('app.current_org_id', true));
