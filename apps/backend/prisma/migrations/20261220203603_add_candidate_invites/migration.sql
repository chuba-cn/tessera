-- CreateTable
CREATE TABLE "candidate_invites" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "candidate_ref" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "time_multiplier_pct" INTEGER NOT NULL DEFAULT 100,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "redeemed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidate_invites_org_id_candidate_ref_idx" ON "candidate_invites"("org_id", "candidate_ref");

-- CreateIndex
CREATE UNIQUE INDEX "candidate_invites_org_id_token_hash_key" ON "candidate_invites"("org_id", "token_hash");

ALTER TABLE "candidate_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidate_invites" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "candidate_invites"
  USING ("org_id" = current_setting('app.current_org_id', true))
  WITH CHECK ("org_id" = current_setting('app.current_org_id', true));
