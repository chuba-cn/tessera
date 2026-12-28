-- CreateTable
CREATE TABLE "org_entitlements" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "credit_allotment" INTEGER NOT NULL,
    "feature_flags" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "org_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "org_entitlements_org_id_key" ON "org_entitlements"("org_id");

ALTER TABLE "org_entitlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_entitlements" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "org_entitlements"
  USING ("org_id" = current_setting('app.current_org_id', true))
  WITH CHECK ("org_id" = current_setting('app.current_org_id', true));
