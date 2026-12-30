import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../../src/generated/prisma/client';
import { buildCuratedQuestionCatalog, ingestCuratedCatalog } from '../../../src/questions';

async function main() {
  const migratorUrl = process.env.MIGRATE_DATABASE_URL;
  if (!migratorUrl) {
    throw new Error(
      'MIGRATE_DATABASE_URL must be set to run seed:curated (uses tessera_migrator role per ADR 0004/0012)',
    );
  }
  const pool = new Pool({ connectionString: migratorUrl, max: 4 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const catalog = buildCuratedQuestionCatalog();
    const summary = await ingestCuratedCatalog(prisma, catalog, {
      retireMissing: true,
    });
    console.log(
      `Curated question bank seed complete: total=${summary.total} created=${summary.created} versioned=${summary.versioned} metadataUpdated=${summary.metadataUpdated} retired=${summary.retired} unchanged=${summary.unchanged}`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
