-- CreateTable
CREATE TABLE "HealthCheckPing" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthCheckPing_pkey" PRIMARY KEY ("id")
);
