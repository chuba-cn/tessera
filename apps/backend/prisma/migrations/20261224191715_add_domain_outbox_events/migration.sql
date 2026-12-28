-- CreateTable
CREATE TABLE "domain_outbox_events" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "domain_outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "domain_outbox_events_org_id_created_at_idx" ON "domain_outbox_events"("org_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "domain_outbox_events_status_available_at_created_at_idx" ON "domain_outbox_events"("status", "available_at", "created_at");


-- Partial index keeps `SELECT ... WHERE status = 'PENDING' AND available_at <= NOW() FOR UPDATE SKIP LOCKED`
-- fast even after millions of PUBLISHED events accumulate.
CREATE INDEX "domain_outbox_events_pending_poll_idx"
  ON "domain_outbox_events" ("available_at", "created_at")
  WHERE "status" = 'PENDING';

-- Enforce strict tenant isolation for tessera_app while allowing ONLY the dedicated
-- narrow `tessera_outbox_relay` role (no BYPASSRLS needed!) to poll and update status.
ALTER TABLE "domain_outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "domain_outbox_events" FORCE ROW LEVEL SECURITY;

CREATE POLICY "domain_outbox_events_tenant_select"
  ON "domain_outbox_events"
  FOR SELECT
  USING (
    "org_id" = current_setting('app.current_org_id', true)
    OR current_user = 'tessera_outbox_relay'
  );

CREATE POLICY "domain_outbox_events_tenant_insert"
  ON "domain_outbox_events"
  FOR INSERT
  WITH CHECK ("org_id" = current_setting('app.current_org_id', true));

CREATE POLICY "domain_outbox_events_relay_update"
  ON "domain_outbox_events"
  FOR UPDATE
  USING (current_user = 'tessera_outbox_relay')
  WITH CHECK (current_user = 'tessera_outbox_relay');