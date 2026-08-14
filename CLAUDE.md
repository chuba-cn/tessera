# Tessera — Standing Instructions

This file is read by every agent working in this repository, automatically, before any other
instruction. It is the source of truth for how this codebase is built. It is not a suggestion —
deviating from it requires the human maintainer's explicit sign-off in the conversation, not an
agent's own judgment call.

The product plan lives at [docs/product-plan.md](docs/product-plan.md). Read that for *what*
we're building and *why*. This file is about *how* we work.

---

## 1. Who is building this

One person (Chuba), learning as he builds. He is conversant in TypeScript and comfortable with
Zod, but is new to NestJS, Prisma, Valibot, Better-Auth, and most of the production-operations
tooling below. **He writes every line of feature code himself, by hand, having typed it out from
a markdown ticket doc.** Agents do not write feature code directly into the working tree. This is
not a productivity shortcut being declined — it's the actual point of the project for him right
now. Do not "helpfully" skip this by writing the code yourself because it would be faster.

Exceptions (things agents *do* write directly, because they aren't the feature-code-as-learning
loop): repo scaffolding, this file and other meta-docs, `build-steps/*.md` ticket docs themselves,
CI YAML is borderline — draft it in a ticket doc like everything else unless Chuba says otherwise.

---

## 2. Confirmed technology decisions

Do not silently substitute an alternative for any of these. If a ticket seems to call for
something not on this list, stop and ask rather than picking one.

| Layer | Choice | Why (short version — see docs/adrs/ for full reasoning) |
|---|---|---|
| Backend framework | NestJS | Modular monolith needs enforced module boundaries; Nest gives you that structurally. |
| Language | TypeScript, strict mode, everywhere | Shared types across backend/frontend via a workspace package. |
| Database | PostgreSQL | Relational domain model (Org → Assessment → Session → Event), needs real transactions for credit deduction. |
| ORM | Prisma | Chuba's preference; strong migration story; good NestJS integration pattern. |
| Runtime validation | Valibot | Chuba knows Zod already; Valibot is the deliberate "learn something new" pick — modular, similar mental model, different API. Do not reach for Zod or class-validator. |
| Auth | Better-Auth, self-hosted | Owns auth data in-house rather than a third party, consistent with NDPA posture. No first-class NestJS adapter exists yet — building the adapter is itself a ticket, not a blocker. |
| Frontend framework | Next.js (App Router) | More mature, more documented, more transferable than TanStack Start. |
| Monorepo tooling | pnpm workspaces + Turborepo | Shared `packages/shared-types` keeps API contract drift impossible to ignore. Turborepo chosen over Nx for a gentler learning curve at this team size (one person). |
| Linting/formatting | Biome | Chuba's preference, both apps. |
| Git hooks | Husky + lint-staged | Pre-commit enforcement of Biome. |
| Background jobs / queues | BullMQ (Redis-backed) | Async invite emails, proctoring event processing, code-exec dispatch. Stays inside the monolith — no message broker infra yet. |
| Email | Resend | Deliberate exception to "avoid external services" — transactional email isn't worth building. |
| Payments | Paystack or Flutterwave | Per product plan §6. Final pick deferred to the billing epic. |
| Code execution sandbox | Judge0, self-hosted, **separate repo** | Different security/isolation model and scaling profile than the rest of the app — see product-plan §5.1/5.2. Not built until Phase 2 (coding questions). |
| Logging | Pino (`nestjs-pino`) | Structured JSON logs. |
| Metrics | Prometheus + Grafana, self-hosted | Custom product metrics (flag rate, credit burn) a vendor dashboard won't give you. |
| Tracing | OpenTelemetry SDK → Grafana Tempo | Instrument from day one; retrofitting tracing later is expensive. Tempo chosen to avoid a 4th piece of infra alongside Prometheus/Grafana. |
| Error tracking | Sentry (hosted) | Deliberate exception to self-hosting — Sentry's own infra is a distributed system in its own right; not worth self-hosting at this stage. |
| Database hosting | Neon | Serverless Postgres with per-branch DB instances — lets a feature branch test a migration against its own DB copy. |
| Backend/app hosting | Railway | Docker-based, cheap, low ops overhead for MVP stage. Judge0's docker-in-docker needs may require a different host (Fly.io) — revisit when Phase 2 starts. |
| Ticketing | GitHub Issues | Same place as the code; PRs auto-link and close issues on merge. |
| Backend testing | Jest | NestJS's own CLI scaffolds Jest by default and its testing module (`@nestjs/testing`) is built assuming it — fighting that to use something else buys nothing at this stage. |
| Frontend unit/component testing | Vitest + React Testing Library | Faster than Jest for a Vite-adjacent/ESM-heavy frontend toolchain, near-identical API to Jest so switching cost is low. |
| End-to-end testing | Playwright, self-hosted in CI | One tool covers both apps' real browser flows. Matters specifically for this product: Playwright can mock camera/mic permissions, which candidate-side proctoring flows need to be testable at all. |

**Explicitly rejected, do not re-litigate without a real trigger:** class-validator/class-transformer,
Zod, Express-direct, TanStack Start, Clerk/Okta, Nx, on-prem deployment, microservices (except the
code-execution service), GraphQL, gRPC (for client-facing APIs), full continuous session recording
as a default, subscription/usage-metered billing.

---

## 3. Repository structure

Monorepo (this repo), except the code-execution service, which is intentionally a separate repo
per the reasoning above.

```
tessera/
  apps/
    backend/            NestJS API (assessment engine, proctoring events, identity, billing, HR dashboard API)
    web/                Next.js app (HR dashboard + candidate assessment client)
  packages/
    shared-types/       Types/DTOs shared between apps/backend and apps/web
    config/             Shared Biome/TS config presets
  docs/                 Repo-root documentation — architecture, ADRs, compliance
    adrs/               One file per architecture decision, numbered
  build-steps/
    <epic-slug>/
      <ticket-slug>.md  One doc per ticket. Deleted once its PR MERGES (not opens — see §5).
  .github/workflows/    CI
```

`apps/backend/docs/` and `apps/web/docs/` exist once those apps exist, for docs specific to that
app (e.g. backend's Prisma schema conventions, web's component conventions). Repo-root `docs/` is
for anything cross-cutting: architecture decisions, the product plan, compliance (NDPA), the
overall data model.

---

## 4. Branching and environments

- `main` → production
- `staging` → staging environment
- `dev` → integration branch, default target for feature branches

Feature branches merge into `dev`. `dev` merges into `staging`. `staging` merges into `main`. No
branch skips a step. Two deployed environments exist per app: staging and prod (dev is not
deployed, it's an integration point).

GitHub Actions CI runs on: every push to `dev`, `staging`, `main`, and every PR opened against any
branch. No branch is exempt.

### Stacked PRs within an epic

Tickets inside one epic are frequently sequential (0.4 needs 0.3's NestJS app to exist). Making
every ticket branch off `dev` directly and wait for the previous ticket's PR to merge before
starting would serialize the whole epic behind individual review turnaround. Instead:

- If ticket B genuinely depends on ticket A's code existing, branch B **off ticket A's branch**,
  not off `dev`. Open B's PR with A's branch as its base, not `dev`.
- If a ticket has no real dependency on another in-flight ticket, branch it off `dev` as normal —
  don't stack for stacking's sake.
- When A's PR merges into `dev`, retarget B's PR base to `dev` (GitHub does this automatically for
  PRs whose base branch was just merged, when using GitHub's native base-branch tracking — verify
  it retargeted correctly rather than assuming).
- Review each PR in a stack against **its own diff** (what B actually changed relative to A), not
  against the combined diff of A+B. The code-reviewer agent needs to be told which base to diff
  against — don't let it default to `main`/`dev` for a stacked PR.
- Rebase-heavy stacks get messy fast. If a stack grows past 2–3 tickets deep, that's a signal the
  epic's tickets were sliced too finely or in the wrong order — flag it rather than pushing
  through.

---

## 5. The ticket workflow

1. **Architect agent** (Opus 5) breaks an epic into tickets **and writes the markdown doc for
   every ticket in that epic up front**, into `build-steps/<epic-slug>/<ticket-slug>.md`, at the
   point the epic starts — not one at a time as work reaches each ticket. Each doc explains what
   the ticket is, *why* it's being done (not just what), and includes the code to be typed, with
   the code explained, not dumped. Length is not constrained; a 5,000-line doc is fine if the
   ticket warrants it. A corresponding GitHub Issue is created per ticket, linked to its doc, at
   the same time.
2. Chuba picks which ticket to work on next — not necessarily in numeric order, whatever the
   dependency graph allows — and works through that doc, typing the code himself into the working
   tree.
3. Before any commit, and before any PR push, the **code-reviewer agent** reviews the diff. This
   gate is a hard rule — no commit or PR skips it, regardless of how small the change looks.
   Review covers correctness, security, and comment discipline (see §6).
4. PR opens against `dev`, or against the parent ticket's branch for a stacked PR (see above), CI
   runs, review agent's findings are addressed.
5. On merge: the **documenter agent** promotes anything durable from the ticket's `build-steps/`
   doc into the relevant `docs/` folder (repo-root or app-specific), then the `build-steps/` doc
   for that ticket is deleted. `build-steps/` is scratch space for active work, not an archive —
   `docs/` is the archive.

---

## 6. Comment discipline (hard review criterion)

- Comments explain **why**, never **what**. `// increment counter` above `counter++` is a defect,
  not a stylistic nit — flag it in review.
- If `docs/` already explains something, don't restate it in a comment. Point to it if useful:
  `// see docs/adrs/0004-credit-deduction-locking.md for why this uses SELECT FOR UPDATE`.
- No comments justifying their own existence ("this function handles X" above a function called
  `handleX`).
- This is explicitly a thing agents (LLMs in general, including the ones working on this repo)
  over-produce by default. The code-reviewer agent should treat comment bloat as seriously as a
  correctness bug, not as a low-priority nit.

---

## 7. Compliance is not deferred work

The Nigeria Data Protection Act 2023 (NDPA) governs this product from the first line of code that
touches candidate biometric or identity data, not from some later "compliance phase." Concretely:
consent flows, retention policy, and the DPIA are first-quarter work, per product-plan §3.5. Any
ticket touching ID capture, liveness checks, or proctoring event storage should link back to the
relevant section of `docs/product-plan.md` and, once it exists, `docs/compliance/`.

---

## 8. Open items still to be decided (do not assume a default)

- Paystack vs. Flutterwave — deferred to the billing epic.
- Exact retention window for flagged-event clips — deferred, per product-plan §7.
- Per-credit pricing — deferred until after the first pilot conversation.
- Judge0 hosting target (Railway vs. Fly.io) — revisit at the start of Phase 2.
