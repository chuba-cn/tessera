# Tessera - Remote Proctored Assessment & HR Platform

**Product name:** Tessera
**Status:** Early-stage concept, MVP scoped
**Target market:** Africa first (Nigeria as initial market), global expansion not ruled out later

---

## 0. Brand

**Name:** Tessera

A tessera is a single tile in a mosaic. The name shares a Latin root with *texere*, "to weave," and in ancient Rome a tessera was also a small token carried and presented as proof of identity or entitlement. Both meanings suit the product: individual pieces assembled into a whole picture of a candidate, and a token that verifies who someone is. The name is deliberately abstract enough that it doesn't lock the business into assessments if the product later expands into a full HR suite or pivots elsewhere.

**Brand colors:**

| Role | Color | Suggested hex | Use |
|---|---|---|---|
| Primary | Terracotta | `#C46B4E` | Primary actions, brand accents, logo |
| Secondary | Deep teal | `#1F4E4A` | Headers, navigation, dark surfaces |
| Neutral | Sand | `#E8DCC8` | Backgrounds, cards, section fills |

Suggested supporting neutrals for interface work: a near-black (`#1A1A1A`) for body text and an off-white (`#FAF7F2`) for light backgrounds. For status colors in the HR dashboard, keep flag and alert states clearly distinct from terracotta so a flagged candidate never visually blends into a normal brand accent. A muted red and amber outside the brand palette work better here than tinting the primary.

**Tagline:** *Every piece counts.*

**Before committing:** run a trademark search on the Nigerian Trademarks Registry and check domain availability. "Tessera" is a real Latin and English word, so there are likely existing registrations in other categories. What matters is whether any conflict exists specifically in software, HR technology, or assessment services.

---

## 1. Origin & Core Thesis

The idea came out of a conversation about a friend having to travel to a physical computer-based testing (CBT) centre in Nigeria to sit a job assessment. The core observation: this model is expensive and inefficient at scale, because running physical CBT centres across many states means:

- Powering the centres
- Transporting and maintaining computer equipment
- Staffing and paying invigilators
- In-person identity document verification for every applicant

The proposed alternative: a remote, browser-based assessment platform where applicants get an email with the assessment date and time, submit identity documents in advance, and take the test from their own laptop at home, with a proctoring system robust enough that companies trust it as a substitute for in-person invigilation.

Core proctoring requirements identified from the start:
- Prevent multiple screens or secondary devices
- Face visible at all times, with recording only after explicit consent
- No proctoring is "foolproof." The realistic goal is to make cheating cost more effort than it's worth, which is the same standard physical invigilation is actually held to

---

## 2. Reality Check: Infrastructure & Equity in Nigeria

This is the single most important constraint on the design, and it should shape the architecture from day one, not be treated as a later accessibility feature.

- Nationally, roughly 30% of Nigerian households own a computer (2022 survey data), and that collapses to well under 1% in low-income, low-education households, versus 30 to 32% in wealthier, tertiary-educated households. Computer and internet access in Nigeria is strongly stratified by income and education.
- Nigeria's internet penetration crossed 53% as of January 2026 (Nigerian Communications Commission data), but this is overwhelmingly mobile GSM data, not stable home broadband suitable for continuous webcam upload during a timed exam.
- This is why JAMB and most large Nigerian test administrators still route candidates through physical CBT centres. The centre isn't only an anti-cheating measure, it's the thing supplying a computer, stable power, and bandwidth to candidates who don't reliably have any of the three at home.

**Implication:** a purely remote-only model will systematically favor wealthier, urban, already better-resourced candidates. For entry-level and mass-market hiring especially, that's both an equity problem and a legal or reputational risk for any HR department that takes fair hiring seriously.

**Design response, hybrid rather than replacement:**
- Fully remote option for candidates who confirm they have adequate device and bandwidth. Increasingly viable for white-collar, tech, and urban roles.
- A lightweight "assessment kiosk" mode licensable to existing cybercafes, business centres, or partner locations. Same software, no real estate ownership required, but it closes the access gap. (Deferred past MVP, see Section 6.)
- Build the client low-bandwidth-first from day one: adaptive quality for the proctoring stream, snapshot-based monitoring instead of continuous video where bandwidth is poor, and a "resume assessment" flow that survives a dropped connection instead of penalizing the candidate.

This reframe doesn't weaken the idea, it makes "works reliably on a bad connection" a real competitive moat against proctoring vendors built for the US/EU market, where this constraint barely exists.

---

## 3. System Layers Overview

### 3.1 Core Assessment Engine
The least differentiated layer on its own, but it now includes coding assessment as a first-class question type, per the decision to bring it into MVP scope.

- Test builder: MCQ, short-answer, and coding challenges, organized into sections with per-section timers
- Question bank with per-candidate randomization and shuffling
- Auto-marking for objective question types (MCQ, coding test cases); rubric-assisted marking for subjective ones (short answer)
- Results dashboard

**Coding assessment, in detail:**
- New question type: a coding challenge with a problem statement, starter code, and a set of input and expected-output test cases
- Do not build a custom sandboxed code execution engine. Running untrusted candidate-submitted code safely is a genuinely hard security problem (resource limits, network isolation, filesystem isolation, timeout handling), and building it from scratch is a distraction from the actual product. Use an existing open-source sandboxed execution engine, self-hosted so you control data residency and cost. Judge0 and Piston are the two well-established options; both run submissions inside isolated containers and return stdout, stderr, and exit codes.
- Scope language support tightly for the MVP: two or three languages that match the first pilot roles. JavaScript and Python cover most entry-to-mid technical roles; add more only once a pilot customer specifically needs them.
- Auto-score against test cases (pass or fail per test case, partial credit optional), with the raw submission and output visible to HR for manual review on borderline cases
- This is exactly the kind of component that should be pulled out as its own service from day one, regardless of which overall architecture is chosen (see Section 5)

### 3.2 Identity Verification & Proctoring (the real differentiator)
- **Pre-check:** government ID capture and liveness check (blink or turn-head challenge) matched against a live selfie, completed before the timer starts so a failed check doesn't cost the candidate their slot.
- **Environment check:** a single webcam pan of the room at the start, not continuous room monitoring. Cheaper, less invasive, and sufficient signal.
- **During the assessment:**
  - Face-presence detection (flag if no face or multiple faces detected)
  - Tab-switch and window-blur detection
  - Fullscreen enforcement, copy-paste blocking
  - All of the above should run client-side (in-browser, via a model like MediaPipe or face-api.js running via WebAssembly) rather than streaming raw video continuously to servers. Dramatically cheaper, faster, and more private.
- **Storage strategy:** don't record full sessions by default.
  - Store periodic low-resolution snapshots plus short clips triggered only around flagged events (buffer the last 15 seconds or so locally, upload only if a flag fires)
  - Full continuous HD recording should be an opt-in premium tier a company pays extra for, not the default
  - Net effect: HR almost never watches raw footage. They see a trust score and an event timeline, and only drop into video for genuinely disputed or flagged cases.
- **Critical design detail:** don't let bad internet look like cheating. A dropped connection or frozen frame produces the same raw signal as someone walking away from the camera. Tag connectivity-caused events separately from behavioral flags, and exclude them from the trust score.
- **Kiosk-mode readiness, build for later, don't build now:** two decisions now will save a rebuild later.
  1. Keep the fraud and flag logic keyed off candidate identity and session, not IP address or device fingerprint alone. Kiosk mode means many candidates will sit the same test back-to-back from the same physical machine and IP address, which would otherwise look identical to session hijacking or collusion under a naive IP-based rule.
  2. Keep pricing tied to "one credit per completed session," not "one credit per registered device," so a shared kiosk machine running many candidates through in a day isn't a pricing edge case that has to be redesigned around later.
  Actual kiosk-mode work (supervisor login, rapid session reset between candidates, local caching for slow shared connections) stays out of the MVP.

### 3.3 HR Suite
Job posting, applicant pipeline (Kanban-style stages), assessment invite, AI interview, offer.

This layer is what eventually turns the product from "a proctoring vendor" into "a system of record HR won't want to leave," but it's also the most contested territory competitively (see Section 4). The better wedge is to sell the assessment and proctoring core as something that plugs into whatever ATS a company already uses, rather than trying to win the full-suite fight on day one.

### 3.4 AI Interviews
An AI agent delivers structured interview questions, transcribes and scores responses against a rubric derived from the job description, and produces a fit and confidence summary for the recruiter, explicitly not an automated hire or reject verdict. Differentiation here should come from Africa-specific language and accent handling, low-bandwidth resilience, and price, since global players already have AI proctoring and interview agents in market.

### 3.5 Data & Compliance Layer (Nigeria Data Protection Act 2023)
Not optional plumbing. This determines whether the product can legally be sold.

- Biometric data (face, liveness checks) counts as sensitive personal data under the NDPA, requiring stricter handling.
- Any systematic monitoring or large-scale biometric processing, which proctoring clearly is, legally requires:
  - A Data Protection Impact Assessment (DPIA) before processing
  - A Records of Processing Activities (RoPA) log
  - A registered Data Protection Officer (DPO) once processing at scale
- Penalties for violations run up to 2% of annual gross revenue or ₦10,000,000, whichever is greater.
- The NDPA replaced the older NDPR framework. The Nigeria Data Protection Commission (NDPC) is the regulator, and its 2025 General Application and Implementation Directive (GAID) now governs enforcement interpretation.
- Build the consent flow, retention policy, and DPIA as a first-quarter task, not an afterthought. It doubles as a genuine sales asset ("NDPA-compliant by design") when pitching HR and legal teams who will ask about exactly this.

### 3.6 Enterprise & Auth
- **SSO (SAML or OIDC):** needed once selling to companies above a few hundred employees. Frequently a hard blocker in enterprise procurement, but worth planning for rather than building on day one.
- **On-prem:** resist building this until a specific enterprise contract demands it and is willing to pay a premium. It's a large ongoing support and engineering burden (deployment, patching, version drift across customer environments).
- **Middle ground:** host in a region-local cloud (AWS or Azure South Africa regions, for example) so data-residency questions have a clean answer without operating physical infrastructure.

### 3.7 Revenue Model
See Section 6 for the specific MVP pricing decision. At a higher level, the long-run model likely combines:
- Per-assessment or per-credit fees
- Tiered SaaS subscription by company size, with proctoring depth as an upsell lever
- Freemium for small businesses doing a handful of hires a year
- Enterprise custom pricing for SSO, dedicated support, and compliance guarantees

---

## 4. Competitive Landscape (context, not exhaustive)

- **SeamlessHR** (Lagos): established HR and payroll suite used by PwC, Flutterwave, Sterling Bank, and others across Nigeria, Ghana, and Tunisia. Owns significant territory in the full HR suite space already; competing head-on there is expensive.
- **Talview:** global AI proctoring and interview vendor with an AI proctoring agent ("Alvy"), has assessed candidates across 120 countries. The kind of global proctoring competitor that doesn't yet specialize in African bandwidth or infrastructure conditions.
- **Evalart, ExamOnline, Proctorio:** general-purpose online assessment and proctoring platforms with some presence marketed into African markets, none Africa-native by design.
- **Workpay, Shortlist:** East and West Africa HR tech platforms (payroll, competency-based hiring), adjacent rather than direct proctoring competitors.

Takeaway: the full HR suite lane has a strong incumbent. The "assessment and proctoring built for African bandwidth, identity, and compliance conditions" lane does not have an obvious Africa-native leader yet. That's the wedge.

---

## 5. Technical Architecture Decision

This section lays out the options for three separate, related decisions. They are genuinely independent choices (a common mistake is treating "microservices" and "monorepo" as the same decision; they aren't), so each is broken out on its own before a recommendation is given. Final call to be made together.

**Status:** Proposed
**Deciders:** Chuba, plus whoever else joins the build

### 5.1 Service Architecture: monolith, modular monolith, microservices, or event-driven

| Option | Complexity | Cost | Scalability | Team familiarity needed |
|---|---|---|---|---|
| Simple monolith | Low | Low | Limited past moderate scale | Low |
| Modular monolith (one deployable, clear internal module boundaries) | Low to medium | Low | Good enough for MVP and early growth | Low to medium |
| Microservices | High | High (infra, ops overhead) | Very good, scales components independently | High |
| Event-driven (services communicate via a message bus/queue) | High | Medium to high | Very good for async, high-throughput workloads | High |

**Pros and cons:**
- *Monolith:* fastest to build and deploy, easiest to debug, but internal boundaries tend to erode over time without discipline.
- *Modular monolith:* keeps the speed of a monolith while enforcing clean internal boundaries (assessment, proctoring-events, identity, billing as separate modules within one codebase), which makes a future split into services much less painful if it's ever needed.
- *Microservices:* right choice once there's real scale, multiple teams working in parallel, or a genuine need to deploy and scale components independently. Before that point, it mostly adds network calls, distributed debugging, and infrastructure cost without a matching benefit.
- *Event-driven:* well suited to workloads that are naturally asynchronous (proctoring event processing, notification fan-out), but adds a message broker (Kafka, RabbitMQ, SQS) as another piece of infrastructure to run and operate.

**Recommendation for MVP:** a modular monolith, with one explicit exception. The code-execution and sandboxing service for coding assessments should be pulled out as its own separate service from day one, regardless of what's chosen for the rest of the system. It has fundamentally different security isolation requirements (it runs untrusted, candidate-submitted code) and a different, burstier scaling profile than the rest of the app. Everything else, the assessment engine, proctoring event ingestion, identity checks, HR dashboard, and billing, can live in one modular monolith until there's a concrete, specific reason to split further.

**When to revisit:** once there are multiple large enterprise customers, a need to scale or deploy components independently, or multiple engineering teams working in parallel, that's the point where peeling domain boundaries into microservices or an event-driven design becomes worth the operational overhead.

### 5.2 Repository Structure: monorepo or polyrepo

This is a separate axis from service architecture. A monolith can live in a polyrepo, and microservices can live in a monorepo. They don't have to move together.

| Option | Complexity | Cost | Scalability | Team familiarity needed |
|---|---|---|---|---|
| Monorepo (one repository for everything) | Low to medium | Low | Fine up to a fairly large team, needs tooling investment past that | Low |
| Polyrepo (one repository per service or component) | Medium | Medium | Scales well organizationally, needs shared tooling and versioning discipline | Medium |

**Pros and cons:**
- *Monorepo:* simpler CI/CD to start, atomic cross-cutting changes (change the API and its client in the same commit), single source of truth, easiest for a small team to reason about.
- *Polyrepo:* clean ownership boundaries per service, independent release cycles and access control per repo, but more tooling overhead (versioning shared code, coordinating changes that span repos) that isn't worth paying for yet at MVP size.

**Recommendation for MVP:** a monorepo, with the code-execution service as the one exception, since it will likely use a different tech stack and security model and benefits from an independent release cycle even from day one. Monorepo doesn't have to mean "one repository no matter what," it means default to one repository unless a component has a genuinely independent lifecycle.

### 5.3 API Protocol: REST, GraphQL, or gRPC

| Option | Complexity | Cost | Scalability | Team familiarity needed |
|---|---|---|---|---|
| REST (JSON over HTTPS) | Low | Low | Fine for MVP and well past it | Low, universally understood |
| GraphQL | Medium | Medium | Good for flexible client queries, adds a query layer to maintain | Medium |
| gRPC | Medium to high | Medium | Excellent for high-volume service-to-service calls, less natural from a browser | Medium to high |

**Pros and cons:**
- *REST:* simplest to debug, best browser tooling support, easiest to document and hand to a pilot customer's engineers if they ever need to integrate. No real downside at MVP traffic levels.
- *GraphQL:* useful once the HR dashboard needs to fetch complex, nested data in flexible shapes, but it's an added layer of complexity that isn't necessary for a first version with a fairly fixed set of screens.
- *gRPC:* strong for internal service-to-service calls at high volume and across different languages, but its benefits mostly show up once there's real service-to-service traffic volume and language diversity. Neither applies yet at MVP stage, and it doesn't work natively from a browser without an extra proxy layer.

**Recommendation for MVP:** REST for the client-facing API (candidate browser client and HR dashboard). If the code-execution service is split out per Section 5.1, calling it over REST as well keeps things simple; gRPC becomes worth adopting later specifically for that internal call if execution volume grows large enough that its lower overhead matters.

### 5.4 Decision

Options are laid out above. Recommended default for MVP: modular monolith, monorepo (with the code-execution service split out into its own repo and service), REST for all APIs. Final decision to be confirmed before Phase 1 of the build sequence starts.

---

## 6. MVP Scope (Phase 1)

### Goal
Prove one thing: a candidate can be reliably identified, take a timed assessment (including a coding challenge where relevant) unsupervised, and hand HR a trustworthy result, without HR needing to watch a single video by default, and with a real way to charge for it. Everything else (job postings, AI interviews, SSO, kiosk mode) is a distraction from proving this loop works.

### User Flows

**HR side:**
1. Create assessment (pick or write questions, including coding challenges; set duration; set scheduling window)
2. Upload candidate list (CSV: name, email)
3. System sends invites with a unique link and scheduled window
4. HR opens a results dashboard afterward: score, trust score, flagged events, per candidate

**Candidate side:**
1. Click emailed link
2. ID and selfie liveness check
3. One webcam room pan
4. Consent screen (explicit, NDPA-compliant plain language)
5. Timed test in locked-down fullscreen browser, including coding challenges where assigned
6. Auto-submit at time limit
7. Confirmation screen

No job board, no pipeline stages, no AI interviewer in the MVP.

### Pricing (in scope for the MVP)

An MVP without a way to charge isn't really an MVP, it's a pilot you're subsidizing indefinitely. Recommended model: prepaid credits.

- Organizations buy a block of assessment credits (packs of 25, 50, or 100, for example) through Paystack or Flutterwave. Both are Nigeria-native payment gateways that support card, bank transfer, and USSD, which matters for how Nigerian businesses actually pay.
- One credit is consumed per completed candidate session, not per invite sent, so no-shows don't burn a company's credits. That's a meaningful trust-building detail for a first pilot customer.
- This avoids building a full subscription and usage-metering billing system, which is a meaningfully larger engineering lift than a prepaid balance, while still making the product genuinely self-serve and payable from day one.
- Coding-assessment sessions could eventually carry a higher credit cost than MCQ-only sessions, if code execution proves meaningfully more expensive to run at volume, but start with flat pricing for simplicity and revisit once there's real cost data.
- On the actual number: JAMB's CBT centre operators are currently paid roughly ₦700 to ₦1,000 per candidate to run a seat, and operators say that barely covers diesel and generator costs at current prices. That's a public exam context, not private-sector recruitment, so treat it as a directional anchor for the operational cost floor of the physical-centre model, not a like-for-like price point. Don't guess a specific naira figure for what employers will pay per candidate. Get a real number from the first pilot conversation: ask what they currently pay a CBT centre or third-party assessment vendor per candidate, and price credit packs meaningfully below that, since "cheaper than the centre" is the core pitch.

### Feature Scope

**In scope:**
- Question builder: MCQ, short text, and coding challenges, with sections and per-section timers
- Sandboxed code execution via a self-hosted Judge0 or Piston instance, scoped to two or three languages for launch
- CSV candidate import and scheduled email invites (a transactional email provider such as Postmark or SendGrid, not a full comms system)
- ID capture and liveness check matched to selfie
- Client-side proctoring: face-presence detection, multiple-face detection, tab-switch and window-blur detection, fullscreen enforcement, run in-browser via a WASM-based model, not server-side video analysis
- Event-triggered clip capture only: buffer the last 15 seconds or so locally, upload only when a flag fires
- Auto-marking for objective questions and coding test cases
- Trust score and timestamped event log per candidate, with connectivity issues tagged separately from behavioral flags
- HR dashboard: results table, per-candidate flag timeline, clip playback only for flagged moments
- Consent capture and a basic audit trail (who was invited, when, what they agreed to)
- Prepaid credit purchase and balance tracking via Paystack or Flutterwave

**Explicitly out of scope for v1 (defer to v2+):**
- Job postings and a full ATS pipeline
- AI interviews
- SSO and SAML
- On-prem deployment
- Cybercafe or business-centre kiosk mode (architecture keeps the door open, per Section 3.2, but the feature itself isn't built yet)
- Continuous full-session recording (make it an opt-in add-on later)
- Multi-language support
- Subscription or usage-metered billing (the prepaid credit model covers the MVP)

### Build Sequence (rough estimate, small team, roughly 10 to 14 weeks given the added scope)

| Phase | Weeks | Scope |
|---|---|---|
| 1 | 1 to 3 | Assessment builder (MCQ and short-answer first) plus invite flow and timed test-taking, no proctoring yet. Get the core end-to-end loop working first. |
| 2 | 4 to 6 | Coding question type plus sandboxed execution service (Judge0 or Piston) integrated as its own service. |
| 3 | 7 to 9 | Identity check, client-side proctoring, event logging, trust score. |
| 4 | 10 to 11 | HR dashboard, flagged-clip playback, consent and audit trail. |
| 5 | 12 to 13 | Prepaid credits and payment integration (Paystack or Flutterwave). |
| 6 | 14 | Low-bandwidth resilience (resume-on-disconnect is important, not optional), NDPA consent language reviewed properly, then pilot with one or two real HR teams, ideally smaller companies who'll tolerate rough edges rather than a high-stakes hire. |

### Data Model Sketch

```
Organization
  |-- HRUser
  |-- CreditBalance (organization_id, credits_remaining)

Assessment (belongs to Organization)
  |-- Question (type: mcq | short_answer | coding, section, time_limit)
        |-- TestCase (for coding questions: input, expected_output)

Candidate
  |-- Invitation (assessment_id, candidate_id, unique_token, scheduled_window)
        |-- Session (invitation_id, started_at, submitted_at, score, credit_consumed: bool)
              |-- ProctoringEvent (session_id, type, timestamp, clip_url?, severity, connectivity_flag: bool)
              |-- CodeSubmission (session_id, question_id, language, code, execution_result)
```

### Definition of Done for the MVP
Not a feature checklist, a completed pilot where:
- Candidates complete the assessment, including any coding sections, without needing support intervention
- The false-positive flag rate is low enough that HR trusts the score without reflexively reviewing every clip
- The whole flow costs meaningfully less per candidate than a physical centre slot, and that cost comparison is backed by a real number from the pilot customer, not a guess
- The credit purchase flow works end to end without manual intervention

That comparison becomes the actual pitch to the next HR customer.

---

## 7. Open Questions / Next Steps

- Which real HR team could serve as the first pilot customer: friend's employer, or a lower-stakes small business first?
- Retention window for flagged-event clips: how long does HR realistically need access before a hiring decision is finalized? Decided to leave this for later.
- Exact per-credit price for the first pilot: to be set after asking the pilot customer what they currently pay per candidate for testing.
- Timing for pursuing the cybercafe and business-centre kiosk mode partnership model: deferred until remote-only demand is validated, per the decision above.
- Team size and composition for the build: this is the key input the architecture recommendation in Section 5 depends on, and should be confirmed before Phase 1 starts.
