/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module-internal-imports',
      severity: 'error',
      comment:
        'Modules under src/ may only be imported via their index.ts public surface, never by ' +
        "reaching into another module's internal files directly. See CLAUDE.md §2b. " +
        'common/, prisma/, config/, and generated/ are exempt: they are cross-cutting infrastructure ' +
        '(prisma/ is explicitly @Global(), common/ holds shared utilities used ' +
        'everywhere by design, generated/ is Prisma-owned output, config/ is the validated env ' +
        'schema every other module needs to read) rather than domain modules with a boundary ' +
        'worth enforcing.',
      from: {
        path: '^src/([^/]+)/',
      },
      to: {
        path: '^src/([^/]+)/(?!index\\.ts$).+',
        pathNot: ['^src/$1/', '^src/(common|prisma|generated|config)/'],
      },
    },
    {
      // The rule above only fires when the importer is itself inside a module folder
      // (src/<module>/...) - its regex requires a trailing "/" after the module name, so
      // top-level files like app.module.ts (sitting directly at src/, not inside any module
      // folder) were completely invisible to it. app.module.ts is the single most import-heavy
      // file in the app (every module gets registered there) - a boundary rule that can't see
      // the composition root isn't enforcing much. Same target constraints as above, just no
      // same-module ($1) exemption, since a top-level file isn't "in" any module to begin with.
      name: 'no-top-level-internal-imports',
      severity: 'error',
      comment:
        'Top-level files (app.module.ts, main.ts, etc.) may only import a module via its ' +
        'index.ts public surface, same rule as no-cross-module-internal-imports, just scoped ' +
        'to files that sit directly under src/ rather than inside a module folder.',
      from: {
        path: '^src/[^/]+\\.ts$',
      },
      to: {
        path: '^src/([^/]+)/(?!index\\.ts$).+',
        pathNot: '^src/(common|prisma|generated|config)/',
      },
    },
    {
      // Without this, common/, prisma/, config/, and generated/ are a one-directional escape hatch:
      // nothing stops infrastructure from depending on a domain module (a layering inversion),
      // and nothing stops domain logic from being parked in common/ specifically to dodge the
      // module-boundary rules above entirely, since common/ is exempt as a *target* but was
      // never constrained as a *source*.
      name: 'no-infra-importing-domain-modules',
      severity: 'error',
      comment:
        'common/, prisma/, config/, and generated/ are cross-cutting infrastructure other modules ' +
        'depend on, not the reverse - if one of them needs something from a domain module, ' +
        'that is a sign the code being imported does not actually belong there.',
      from: {
        path: '^src/(common|prisma|generated|config)/',
      },
      to: {
        path: '^src/(?!common|prisma|generated|config)[^/]+/',
      },
    },
    {
      name: 'no-test-internal-imports',
      severity: 'error',
      comment:
        'Files under test/ may only import a src/ module via its index.ts public surface, ' +
        'same convention as application code - see no-cross-module-internal-imports above.',
      from: {
        path: '^test/',
      },
      to: {
        path: '^src/([^/]+)/(?!index\\.ts$).+',
        pathNot: '^src/(common|prisma|generated|config)/',
      },
    },
    {
      name: 'no-direct-prisma-in-domain-modules',
      severity: 'error',
      comment:
        'Anything outside prisma/, common/, config/, generated/, and health/ must go through ' +
        'TenantScopedService for RLS-protected tables, not PrismaService directly - see ' +
        "docs/adrs/0004-multi-tenant-isolation.md. health/ is exempt because HealthController's " +
        'database ping has no tenant context to scope by design - it is checking connectivity, not ' +
        'reading tenant data.',
      from: {
        path: '^(src/(?!prisma/|common/|generated/|config/|health/)[^/]+/|test/|src/[^/]+\\.ts$)',
      },
      to: { path: '^src/prisma/prisma\\.service' },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: '^src/generated/',
    },
  },
};
