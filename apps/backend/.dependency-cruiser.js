/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module-internal-imports',
      severity: 'error',
      comment:
        'Modules under src/ may only be imported via their index.ts public surface, never by ' +
        "reaching into another module's internal files directly. See CLAUDE.md §2b. " +
        'common/, prisma/, and generated/ are exempt: they are cross-cutting infrastructure ' +
        '(prisma/ is explicitly @Global(), common/ holds shared utilities used ' +
        'everywhere by design, generated/ is Prisma-owned output) rather than domain modules ' +
        'with a boundary worth enforcing.',
      from: {
        path: '^src/([^/]+)/',
      },
      to: {
        path: '^src/([^/]+)/(?!index\\.ts$).+',
        pathNot: ['^src/$1/', '^src/(common|prisma|generated)/'],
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
        pathNot: '^src/(common|prisma|generated)/',
      },
    },
    {
      // Without this, common/, prisma/, and generated/ are a one-directional escape hatch:
      // nothing stops infrastructure from depending on a domain module (a layering inversion),
      // and nothing stops domain logic from being parked in common/ specifically to dodge the
      // module-boundary rules above entirely, since common/ is exempt as a *target* but was
      // never constrained as a *source*.
      name: 'no-infra-importing-domain-modules',
      severity: 'error',
      comment:
        'common/, prisma/, and generated/ are cross-cutting infrastructure other modules ' +
        'depend on, not the reverse - if one of them needs something from a domain module, ' +
        'that is a sign the code being imported does not actually belong there.',
      from: {
        path: '^src/(common|prisma|generated)/',
      },
      to: {
        path: '^src/(?!common|prisma|generated)[^/]+/',
      },
    },
    {
      // depcruise is invoked against both src and test (check:boundaries), but everything above
      // only recognises src/ as a "from" location - a file under test/ reaching directly into a
      // domain module's internals (bypassing its index.ts) was completely unenforced. test/ isn't
      // itself a module with a same-module exemption to worry about, it's just another consumer
      // that should respect the same public-surface convention when it reaches into src/.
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
        pathNot: '^src/(common|prisma|generated)/',
      },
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
