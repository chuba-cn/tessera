import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Migrations run as tessera_migrator (owns every table, has CREATE) - the running app
    // connects as tessera_app via DATABASE_URL instead, which is what makes it subject to RLS
    // policies rather than exempt from them as the table owner would be. Deliberately read
    // outside apps/backend/src/config/env.schema.ts and ConfigModule, so this credential is never
    // part of the validated app config and must never be set as a Railway env var for the
    // application service. See docs/adrs/0004-multi-tenant-isolation.md.
    //
    // Prisma's env() helper resolves eagerly and fails the whole config load if unset - and
    // postinstall runs `prisma generate`, which loads this file, on every `pnpm install`. That
    // would make MIGRATE_DATABASE_URL a hard requirement of installing dependencies anywhere,
    // including a deployed app's build - exactly the environment the ADR says must never have it.
    // process.env directly, with an empty-string fallback, only fails when something actually
    // tries to connect (a real migrate command), not merely when the config file loads.
    url: process.env.MIGRATE_DATABASE_URL ?? '',
  },
});
