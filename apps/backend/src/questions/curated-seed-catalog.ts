import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { QuestionQualityLevel, QuestionSourceInput } from './questions.domain';
import type { CreateQuestionDto } from './schemas';

type BaselineItem = CreateQuestionDto & {
  readonly slug: string;
  readonly status: 'PUBLISHED';
};

export type CuratedSeedItem = BaselineItem & {
  readonly source: QuestionSourceInput;
  readonly qualityLevel: Extract<QuestionQualityLevel, 'UNREVIEWED' | 'AI_CHECKED' | 'REVIEWED'>;
};

/**
 * Slugs an engineer has answered blind and agreed with. Clients see the level this produces, so
 * remove a slug whenever its question changes.
 */
const REVIEWED_BASELINE_SLUGS: ReadonlySet<string> = new Set<string>([]);

/**
 * Option ids travel to the candidate's browser, so they must not reveal the answer. Hashing keeps them stable across seed runs, which the content
 * hash depends on, and sorting by id removes the correct-answer-first ordering.
 */
function buildOptions(slug: string, correct: readonly string[], wrong: readonly string[]) {
  const idOf = (label: string) =>
    `opt_${createHash('sha256').update(`${slug}\0${label}`).digest('hex').slice(0, 10)}`;
  return {
    options: [...correct, ...wrong]
      .map((labelMarkdown) => ({ id: idOf(labelMarkdown), labelMarkdown }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
    correctIds: correct.map(idOf),
  };
}

function standardRubric(maxPoints: number, focusA: string, focusB: string) {
  const half = Math.floor(maxPoints / 2);
  const rest = maxPoints - half;
  return {
    instructions: 'Anchor every score with verbatim evidence from the candidate response.',
    criteria: [
      {
        sortOrder: 0,
        title: focusA,
        description: `Depth, accuracy, and clarity on ${focusA.toLowerCase()}.`,
        maxPoints: half,
        scoringLevels: [
          {
            label: 'Unsatisfactory',
            points: 0,
            anchorDescription: 'Missing or fundamentally incorrect.',
          },
          {
            label: 'Meets Bar',
            points: Math.ceil(half * 0.7),
            anchorDescription: 'Covers core mechanics accurately with minor gaps.',
          },
          {
            label: 'Exceeds Bar',
            points: half,
            anchorDescription: 'Thorough, well-structured, and anticipates edge cases.',
          },
        ],
      },
      {
        sortOrder: 1,
        title: focusB,
        description: `Practical engineering or business judgment on ${focusB.toLowerCase()}.`,
        maxPoints: rest,
        scoringLevels: [
          {
            label: 'Unsatisfactory',
            points: 0,
            anchorDescription: 'No tradeoffs or actionable reasoning provided.',
          },
          {
            label: 'Meets Bar',
            points: Math.ceil(rest * 0.7),
            anchorDescription: 'Articulates sensible tradeoffs and clear steps.',
          },
          {
            label: 'Exceeds Bar',
            points: rest,
            anchorDescription: 'Demonstrates senior judgment with quantified tradeoffs.',
          },
        ],
      },
    ],
  };
}
/**
 * Builds the curated bank from the base items below plus any JSON packs under
 * prisma/seeds/curated-questions/packs/. The bank grows through packs, never by looping over an
 * item to create renamed copies: copies share one answer, so leaking one leaks them all.
 */
export function buildCuratedQuestionCatalog(
  packsDir = join(__dirname, '../../prisma/seeds/curated-questions/packs'),
): CuratedSeedItem[] {
  const items: BaselineItem[] = [];

  // 1. SOFTWARE ENGINEERING — MCQ_SINGLE
  const sweMcqTopics: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly prompt: string;
    readonly correct: string;
    readonly distractors: readonly [string, string, string];
    readonly difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  }> = [
    {
      key: 'postgres-rls-owner',
      title: 'PostgreSQL RLS Table Owner Behavior',
      prompt:
        'Why must an application connect as a non-owner role when enforcing Postgres Row-Level Security?',
      correct: 'Table owners bypass RLS unless FORCE ROW LEVEL SECURITY is enabled',
      distractors: [
        'Table owners cannot run SELECT queries',
        'RLS only applies to views',
        'Postgres disables indexes for owners',
      ],
      difficulty: 'MEDIUM',
    },
    {
      key: 'http-idempotency-put',
      title: 'HTTP Method Idempotency',
      prompt: 'Which HTTP method is defined as idempotent by RFC 9110?',
      correct: 'PUT',
      distractors: ['POST', 'CONNECT', 'PATCH (always)'],
      difficulty: 'EASY',
    },
    {
      key: 'tls-channel-binding',
      title: 'SCRAM-SHA-256-PLUS Channel Binding',
      prompt: 'What does PostgreSQL `channel_binding=require` protect against?',
      correct: 'Man-in-the-middle credential relay across separate TLS tunnels',
      distractors: [
        'SQL injection in prepared statements',
        'Disk corruption on WAL replay',
        'Connection pool exhaustion',
      ],
      difficulty: 'HARD',
    },
    {
      key: 'btree-leading-col',
      title: 'Composite B-Tree Index Column Order',
      prompt: 'Given `INDEX (org_id, created_at DESC)`, which query best utilizes the index?',
      correct: 'WHERE org_id = $1 ORDER BY created_at DESC LIMIT 20',
      distractors: [
        'WHERE created_at > $1 (without org_id)',
        'WHERE LOWER(org_id) = $1',
        "WHERE org_id LIKE '%acme'",
      ],
      difficulty: 'MEDIUM',
    },
    {
      key: 'event-loop-unref',
      title: 'Node.js Timer `unref()` Semantics',
      prompt: 'What does calling `timer.unref()` do on a Node.js `setTimeout` handle?',
      correct: 'Allows the Node process to exit if no other active handles remain',
      distractors: [
        'Cancels the timer immediately',
        'Moves the callback to a worker thread',
        'Prevents garbage collection of closures',
      ],
      difficulty: 'MEDIUM',
    },
    {
      key: 'jwt-timing-safe',
      title: 'Constant-Time Secret Comparison',
      prompt: 'Why should HMAC digests be compared with `crypto.timingSafeEqual` instead of `===`?',
      correct: 'Prevents attackers from inferring matching prefix bytes via response latency',
      distractors: [
        'Avoids UTF-8 encoding errors',
        'Hashes the string automatically',
        'Runs faster on short strings',
      ],
      difficulty: 'EASY',
    },
  ];
  for (const base of sweMcqTopics) {
    const slug = `curated-swe-mcq-${base.key}`;
    const { options, correctIds } = buildOptions(slug, [base.correct], base.distractors);
    items.push({
      slug,
      modality: 'MCQ_SINGLE',
      domain: 'SOFTWARE_ENGINEERING',
      difficulty: base.difficulty,
      status: 'PUBLISHED',
      tags: ['software-engineering', 'fundamentals', base.key],
      title: base.title,
      promptMarkdown: base.prompt,
      maxPoints: 10,
      estimatedSeconds: 90,
      spec: { options, shuffleOptions: true },
      answerKey: {
        correctOptionId: correctIds[0],
        explanationMarkdown: `Correct answer: ${base.correct}.`,
      },
    });
  }

  // 2. MULTI-SELECT — MCQ_MULTI with PARTIAL_CREDIT & ALL_OR_NOTHING
  const multiTopics: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly prompt: string;
    readonly correct: readonly [string, string];
    readonly wrong: readonly [string, string];
    readonly domain: 'SOFTWARE_ENGINEERING' | 'DATA_SQL' | 'SYSTEM_DESIGN' | 'FINANCE_BANKING';
  }> = [
    {
      key: 'outbox-guarantees',
      title: 'Transactional Outbox Properties',
      prompt:
        'Select ALL true statements about the Transactional Outbox pattern with `FOR UPDATE SKIP LOCKED`.',
      correct: [
        'Domain write and outbox row commit atomically in one transaction',
        'Multiple relay replicas avoid locking the same pending row',
      ],
      wrong: [
        'Guarantees strictly-once delivery without consumer idempotency',
        'Replaces the need for database backups',
      ],
      domain: 'SYSTEM_DESIGN',
    },
    {
      key: 'acid-isolation',
      title: 'PostgreSQL MVCC & Isolation',
      prompt: 'Select ALL phenomena prevented by PostgreSQL `REPEATABLE READ` isolation.',
      correct: ['Dirty reads', 'Non-repeatable reads'],
      wrong: ['Write skew across disjoint rows', 'Network partition latency'],
      domain: 'DATA_SQL',
    },
    {
      key: 'ndpa-data-min',
      title: 'NDPA 2023 & GDPR Compliance Principles',
      prompt: 'Select ALL controls required for candidate biometric/proctoring privacy.',
      correct: [
        'Explicit versioned candidate consent before capture',
        'Automated retention purge schedules on object storage',
      ],
      wrong: [
        'Automated candidate rejection solely on proctoring flags',
        'Storing unencrypted OAuth client secrets in plain logs',
      ],
      domain: 'SOFTWARE_ENGINEERING',
    },
    {
      key: 'banking-risk',
      title: 'Corporate Treasury & Credit Risk Controls',
      prompt: 'Select ALL valid liquidity or credit-risk indicators for commercial lending.',
      correct: [
        'Debt Service Coverage Ratio (DSCR)',
        'Current Ratio (Current Assets / Current Liabilities)',
      ],
      wrong: ['Browser CSS paint time', 'DNS TTL value'],
      domain: 'FINANCE_BANKING',
    },
  ];
  for (const base of multiTopics) {
    const slug = `curated-multi-${base.key}`;
    const { options, correctIds } = buildOptions(slug, base.correct, base.wrong);
    items.push({
      slug,
      modality: 'MCQ_MULTI',
      domain: base.domain,
      difficulty: 'MEDIUM',
      status: 'PUBLISHED',
      tags: ['multi-select', base.key],
      title: base.title,
      promptMarkdown: base.prompt,
      maxPoints: 10,
      estimatedSeconds: 120,
      spec: { options, shuffleOptions: true, scoringMode: 'PARTIAL_CREDIT' },
      answerKey: {
        correctOptionIds: correctIds,
        explanationMarkdown: `Correct answers: ${base.correct.join('; ')}.`,
      },
    });
  }

  // 3. PARAMETERIZED QUANTITATIVE / FINANCE — NUMERIC_PARAM
  const numericTemplates: ReadonlyArray<{
    readonly key: string;
    readonly domain: 'FINANCE_BANKING' | 'DATA_SQL' | 'GENERAL_APTITUDE';
    readonly title: string;
    readonly prompt: string;
    readonly formula: string;
    readonly unit: string;
    readonly params: Record<
      string,
      | { type: 'integer'; min: number; max: number; step?: number }
      | { type: 'decimal'; min: number; max: number; decimals: number }
    >;
  }> = [
    {
      key: 'net-profit-margin',
      domain: 'FINANCE_BANKING',
      title: 'After-Tax Net Operating Profit',
      prompt:
        'A commercial enterprise generates USD {{revenue}} in quarterly revenue with USD {{opex}} in operating expenses and a corporate tax rate of {{taxPct}}%. Calculate net profit after tax (in USD).',
      formula: '(revenue - opex) * (1 - taxPct / 100)',
      unit: 'USD',
      params: {
        revenue: {
          type: 'integer',
          min: 500_000,
          max: 2_000_000,
          step: 50_000,
        },
        opex: { type: 'integer', min: 150_000, max: 400_000, step: 25_000 },
        taxPct: { type: 'integer', min: 15, max: 35, step: 5 },
      },
    },
    {
      key: 'compound-yield',
      domain: 'FINANCE_BANKING',
      title: 'Compound Interest Future Value',
      prompt:
        'An institutional deposit of USD {{principal}} earns {{ratePct}}% annual interest compounded yearly for {{years}} years. Compute the ending balance (USD).',
      formula: 'principal * (1 + ratePct / 100) ^ years',
      unit: 'USD',
      params: {
        principal: { type: 'integer', min: 10_000, max: 100_000, step: 5_000 },
        ratePct: { type: 'integer', min: 4, max: 18, step: 2 },
        years: { type: 'integer', min: 2, max: 6, step: 1 },
      },
    },
    {
      key: 'throughput-capacity',
      domain: 'GENERAL_APTITUDE',
      title: 'API Cluster Capacity Sizing',
      prompt:
        'Each backend replica handles {{rpsPerNode}} req/s at peak utilization. With {{nodes}} replicas and a {{headroomPct}}% safety reserve, what is the maximum safe sustained throughput (req/s)?',
      formula: 'rpsPerNode * nodes * (1 - headroomPct / 100)',
      unit: 'req/s',
      params: {
        rpsPerNode: { type: 'integer', min: 200, max: 1000, step: 100 },
        nodes: { type: 'integer', min: 2, max: 12, step: 1 },
        headroomPct: { type: 'integer', min: 15, max: 35, step: 5 },
      },
    },
    {
      key: 'conversion-lift',
      domain: 'DATA_SQL',
      title: 'Funnel Conversion Rate Calculation',
      prompt:
        'Out of {{applicants}} applicants, {{screened}} passed initial screening and {{hired}} received accepted offers. Compute the end-to-end offer acceptance percentage (%).',
      formula: '(hired / applicants) * 100',
      unit: '%',
      params: {
        applicants: { type: 'integer', min: 400, max: 2000, step: 100 },
        screened: { type: 'integer', min: 100, max: 350, step: 25 },
        hired: { type: 'integer', min: 10, max: 80, step: 5 },
      },
    },
  ];
  for (const tpl of numericTemplates) {
    items.push({
      slug: `curated-numeric-${tpl.key}`,
      modality: 'NUMERIC_PARAM',
      domain: tpl.domain,
      difficulty: 'MEDIUM',
      status: 'PUBLISHED',
      tags: ['quantitative', 'parameterized', tpl.key],
      title: tpl.title,
      promptMarkdown: tpl.prompt,
      maxPoints: 15,
      estimatedSeconds: 240,
      spec: {
        params: tpl.params,
        unit: tpl.unit,
        toleranceMode: 'RELATIVE_PERCENT',
        tolerance: 0.5,
        displayDecimals: 2,
      },
      answerKey: {
        formula: tpl.formula,
        referenceExplanation: `Evaluated deterministically via formula: ${tpl.formula}`,
      },
    });
  }

  // 4. CODING_ALGORITHMIC
  type Scalar = number | string | boolean;
  type Json = Scalar | Scalar[] | Scalar[][];
  const algoSpecs: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly prompt: string;
    readonly signature: {
      functionName: string;
      params: Array<{ name: string; type: string }>;
      returnType: string;
    };
    readonly tsStarter: string;
    readonly pyStarter: string;
    readonly difficulty: 'EASY' | 'MEDIUM' | 'HARD';
    readonly sampleTestCases: Array<{ args: Json[]; expected: Json }>;
    readonly hiddenTestCases: Array<{
      args: Json[];
      expected: Json;
      weight: number;
    }>;
  }> = [
    {
      key: 'two-sum-indices',
      title: 'Two Sum Target Indices',
      prompt:
        'Return the 0-based indices of the two numbers in `nums` that add up to `target`, smaller index first, in O(n) time. Every input has exactly one solution.',
      signature: {
        functionName: 'twoSum',
        params: [
          { name: 'nums', type: 'int[]' },
          { name: 'target', type: 'int' },
        ],
        returnType: 'int[]',
      },
      tsStarter:
        "export function twoSum(nums: number[], target: number): number[] {\n  throw new Error('Not implemented');\n}\n",
      pyStarter:
        'def twoSum(nums: list[int], target: int) -> list[int]:\n    raise NotImplementedError()\n',
      difficulty: 'EASY',
      sampleTestCases: [{ args: [[2, 7, 11, 15], 9], expected: [0, 1] }],
      hiddenTestCases: [
        { args: [[3, 2, 4], 6], expected: [1, 2], weight: 5 },
        { args: [[3, 3], 6], expected: [0, 1], weight: 5 },
        { args: [[-4, 10, 7, 1], -3], expected: [0, 3], weight: 5 },
      ],
    },
    {
      key: 'lru-cache-o1',
      title: 'O(1) LRU Cache Implementation',
      prompt:
        'Simulate a least-recently-used cache with O(1) average time per operation. Each operation is `[key, value]` to store a value or `[key]` to read one. Return the results of the reads in order, using `-1` when the key is not in the cache. Both reading and storing a key mark it as recently used.',
      signature: {
        functionName: 'simulateLru',
        params: [
          { name: 'capacity', type: 'int' },
          { name: 'operations', type: 'int[][]' },
        ],
        returnType: 'int[]',
      },
      tsStarter:
        "export function simulateLru(capacity: number, operations: number[][]): number[] {\n  throw new Error('Not implemented');\n}\n",
      pyStarter:
        'def simulateLru(capacity: int, operations: list[list[int]]) -> list[int]:\n    raise NotImplementedError()\n',
      difficulty: 'MEDIUM',
      sampleTestCases: [{ args: [2, [[1, 1], [2, 2], [1], [3, 3], [2]]], expected: [1, -1] }],
      hiddenTestCases: [
        {
          args: [1, [[1, 10], [2, 20], [1], [2]]],
          expected: [-1, 20],
          weight: 5,
        },
        {
          args: [2, [[1, 1], [2, 2], [1, 9], [3, 3], [1], [2]]],
          expected: [9, -1],
          weight: 5,
        },
      ],
    },
    {
      key: 'merge-intervals',
      title: 'Merge Overlapping Interview Windows',
      prompt:
        'Given an array of `[start, end]` interview intervals, merge all intervals that overlap or touch, and return them sorted by start.',
      signature: {
        functionName: 'mergeIntervals',
        params: [{ name: 'intervals', type: 'int[][]' }],
        returnType: 'int[][]',
      },
      tsStarter:
        "export function mergeIntervals(intervals: number[][]): number[][] {\n  throw new Error('Not implemented');\n}\n",
      pyStarter:
        'def mergeIntervals(intervals: list[list[int]]) -> list[list[int]]:\n    raise NotImplementedError()\n',
      difficulty: 'MEDIUM',
      sampleTestCases: [
        {
          args: [
            [
              [1, 3],
              [2, 6],
              [8, 10],
            ],
          ],
          expected: [
            [1, 6],
            [8, 10],
          ],
        },
      ],
      hiddenTestCases: [
        {
          args: [
            [
              [1, 4],
              [4, 5],
            ],
          ],
          expected: [[1, 5]],
          weight: 5,
        },
        {
          args: [
            [
              [5, 7],
              [1, 2],
              [2, 6],
            ],
          ],
          expected: [[1, 7]],
          weight: 5,
        },
        {
          args: [
            [
              [1, 10],
              [2, 3],
            ],
          ],
          expected: [[1, 10]],
          weight: 5,
        },
      ],
    },
    {
      key: 'topological-schedule',
      title: 'Dependency-Ordered Build Pipeline',
      prompt:
        'Order `n` tasks (numbered from 0) so that every task comes after its prerequisites, given edges `[task, prereq]`. When several tasks are ready, always run the lowest-numbered one first. Return `[]` if the dependencies contain a cycle.',
      signature: {
        functionName: 'orderTasks',
        params: [
          { name: 'n', type: 'int' },
          { name: 'deps', type: 'int[][]' },
        ],
        returnType: 'int[]',
      },
      tsStarter:
        "export function orderTasks(n: number, deps: number[][]): number[] {\n  throw new Error('Not implemented');\n}\n",
      pyStarter:
        'def orderTasks(n: int, deps: list[list[int]]) -> list[int]:\n    raise NotImplementedError()\n',
      difficulty: 'HARD',
      sampleTestCases: [{ args: [2, [[0, 1]]], expected: [1, 0] }],
      hiddenTestCases: [
        {
          args: [
            2,
            [
              [1, 0],
              [0, 1],
            ],
          ],
          expected: [],
          weight: 5,
        },
        {
          args: [
            3,
            [
              [2, 1],
              [1, 0],
            ],
          ],
          expected: [0, 1, 2],
          weight: 5,
        },
        { args: [4, [[0, 3]]], expected: [1, 2, 3, 0], weight: 5 },
      ],
    },
  ];
  for (const base of algoSpecs) {
    items.push({
      slug: `curated-algo-${base.key}`,
      modality: 'CODING_ALGORITHMIC',
      domain: 'SOFTWARE_ENGINEERING',
      difficulty: base.difficulty,
      status: 'PUBLISHED',
      tags: ['algorithms', 'coding', base.key],
      title: base.title,
      promptMarkdown: `${base.prompt}\n\nAnalyze time and space complexity clearly.`,
      maxPoints: 30,
      estimatedSeconds: 1200,
      spec: {
        allowedLanguages: ['typescript', 'python'],
        signature: base.signature,
        starterCodeByLang: {
          typescript: base.tsStarter,
          python: base.pyStarter,
        },
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        sampleTestCases: base.sampleTestCases,
      },
      answerKey: {
        hiddenTestCases: base.hiddenTestCases,
      },
    });
  }

  // 5. SQL_LIVE
  const sqlSpecs: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly prompt: string;
    readonly schemaSql: string;
    readonly seedSql: string;
    readonly hiddenSeedSql: string;
    readonly referenceQuerySql: string;
  }> = [
    {
      key: 'top-earners-dept',
      title: 'Top 3 Salaries per Department (Window Functions)',
      prompt:
        'Return `dept`, `name` and `salary` for everyone whose salary is among the 3 highest distinct salaries in their department.',
      schemaSql: 'CREATE TABLE employees (id INT PRIMARY KEY, dept TEXT, name TEXT, salary INT);',
      seedSql:
        "INSERT INTO employees VALUES (1, 'Eng', 'Ada', 150000), (2, 'Eng', 'Tunde', 140000), (3, 'Eng', 'Ngozi', 130000), (4, 'Eng', 'Ivan', 120000), (5, 'Ops', 'Zainab', 110000);",
      hiddenSeedSql:
        "INSERT INTO employees VALUES (1, 'Eng', 'A', 200), (2, 'Eng', 'B', 200), (3, 'Eng', 'C', 190), (4, 'Eng', 'D', 180), (5, 'Eng', 'E', 170), (6, 'Ops', 'F', 90), (7, 'Ops', 'G', 80);",
      referenceQuerySql:
        'SELECT dept, name, salary FROM (SELECT dept, name, salary, DENSE_RANK() OVER (PARTITION BY dept ORDER BY salary DESC) AS rnk FROM employees) t WHERE rnk <= 3;',
    },
    {
      key: 'rolling-7d-revenue',
      title: '7-Day Rolling Revenue Window',
      prompt:
        'For each row, return `tx_date` and `rolling_7d`: the total amount over the 7 calendar days ending on that date. Days without transactions have no row in the table.',
      schemaSql: 'CREATE TABLE daily_tx (tx_date DATE PRIMARY KEY, amount NUMERIC(12,2));',
      seedSql:
        "INSERT INTO daily_tx VALUES ('2026-01-01', 1000.00), ('2026-01-02', 2500.00), ('2026-01-09', 1800.00);",
      hiddenSeedSql:
        "INSERT INTO daily_tx VALUES ('2026-01-01', 10), ('2026-01-02', 20), ('2026-01-03', 30), ('2026-01-04', 40), ('2026-01-05', 50), ('2026-01-06', 60), ('2026-01-07', 70), ('2026-01-08', 80), ('2026-01-20', 90);",
      referenceQuerySql:
        "SELECT tx_date, SUM(amount) OVER (ORDER BY tx_date RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW) AS rolling_7d FROM daily_tx;",
    },
    {
      key: 'funnel-conversion-sql',
      title: 'Multi-Stage Hiring Funnel Cohort Query',
      prompt:
        'Return `job_id` and `rate` for every job: the share of its applications (0 to 1) whose stage is `OFFER_ACCEPTED`. Jobs without an accepted offer must appear with rate 0.',
      schemaSql:
        'CREATE TABLE applications (id INT PRIMARY KEY, job_id TEXT NOT NULL, stage TEXT NOT NULL);',
      seedSql:
        "INSERT INTO applications VALUES (1, 'job-1', 'APPLIED'), (2, 'job-1', 'OFFER_ACCEPTED'), (3, 'job-2', 'APPLIED');",
      hiddenSeedSql:
        "INSERT INTO applications VALUES (1, 'a', 'OFFER_ACCEPTED'), (2, 'a', 'OFFER_ACCEPTED'), (3, 'a', 'REJECTED'), (4, 'a', 'APPLIED'), (5, 'b', 'REJECTED'), (6, 'b', 'APPLIED'), (7, 'c', 'OFFER_ACCEPTED');",
      referenceQuerySql:
        "SELECT job_id, COUNT(*) FILTER (WHERE stage = 'OFFER_ACCEPTED')::float / NULLIF(COUNT(*), 0) AS rate FROM applications GROUP BY job_id;",
    },
  ];
  for (const base of sqlSpecs) {
    items.push({
      slug: `curated-sql-${base.key}`,
      modality: 'SQL_LIVE',
      domain: 'DATA_SQL',
      difficulty: 'MEDIUM',
      status: 'PUBLISHED',
      tags: ['sql', 'postgresql', base.key],
      title: base.title,
      promptMarkdown: base.prompt,
      maxPoints: 25,
      estimatedSeconds: 900,
      spec: {
        dialect: 'POSTGRESQL',
        schemaSql: base.schemaSql,
        seedSql: base.seedSql,
        orderSensitive: false,
      },
      answerKey: {
        hiddenSeedSql: base.hiddenSeedSql,
        referenceQuerySql: base.referenceQuerySql,
      },
    });
  }

  // 6. CODING_PROJECT
  const projectSpecs = [
    [
      'idempotent-webhook-api',
      'Build an Idempotent Webhook Receiver Service',
      'Implement HMAC-SHA256 signature verification and atomic replay deduplication in a NestJS/Express starter repo.',
    ],
    [
      'react-accessible-table',
      'Accessible Virtualized Candidate Table',
      'Fix keyboard navigation, ARIA live announcements, and server-side pagination in the React 19 starter workspace.',
    ],
  ] as const;
  for (const base of projectSpecs) {
    items.push({
      slug: `curated-project-${base[0]}`,
      modality: 'CODING_PROJECT',
      domain: 'SOFTWARE_ENGINEERING',
      difficulty: 'HARD',
      status: 'PUBLISHED',
      tags: ['project', 'fullstack', base[0]],
      title: base[1],
      promptMarkdown: base[2],
      maxPoints: 50,
      estimatedSeconds: 2700,
      spec: {
        templateRepoRef: `tessera-templates/${base[0]}@v1`,
        runtimeStack: 'node-24-pnpm',
        testCommand: 'pnpm test',
        timeLimitSec: 180,
      },
      answerKey: {
        hiddenGradingScript: 'pnpm test:hidden',
        expectedPassCriteria: [
          'All unit and hidden integration tests pass',
          'Zero unhandled promise rejections',
        ],
      },
    });
  }

  // 7. SHORT_TEXT
  items.push({
    slug: `curated-short-text-incident-triage`,
    modality: 'SHORT_TEXT',
    domain: 'SOFTWARE_ENGINEERING',
    difficulty: 'MEDIUM',
    status: 'PUBLISHED',
    tags: ['communication', 'triage', 'short-text'],
    title: `Production Incident Triage & Root-Cause Summary`,
    promptMarkdown: `Checkout latency spiked from 120ms to 4.2s right after a schema migration. Outline your first 15 minutes of triage, containment, and stakeholder communication.`,
    maxPoints: 20,
    estimatedSeconds: 600,
    spec: { maxWords: 400, allowLlmJudge: true },
    answerKey: {
      sampleAnswerMarkdown:
        'Check error rates, DB locks (`pg_stat_activity`), roll back or kill blocking DDL, communicate ETA.',
      keyPoints: [
        'Verify blast radius and rollback safety',
        'Inspect Postgres locks and slow queries',
        'Clear stakeholder status update',
      ],
    },
    rubric: standardRubric(20, 'Technical Triage Rigor', 'Containment & Communication'),
  });

  // 8. CASE_STUDY
  items.push({
    slug: `curated-case-study-enterprise-launch`,
    modality: 'CASE_STUDY',
    domain: 'PRODUCT',
    difficulty: 'HARD',
    status: 'PUBLISHED',
    tags: ['case-study', 'strategy'],
    title: `Enterprise Market Expansion & Pricing Case Study`,
    promptMarkdown: `Using the scenario below, propose a 90-day rollout plan balancing churn risk, compliance readiness, and gross margin.`,
    maxPoints: 30,
    estimatedSeconds: 1500,
    spec: {
      scenarioMarkdown: `A B2B SaaS company serving West African & European banks faces 18% FX volatility and 200k-seat onboarding demand.`,
      maxWords: 1200,
      allowLlmJudge: true,
    },
    answerKey: {
      sampleAnswerMarkdown:
        'Recommend dual-currency USD/NGN pricing, annual quota pooling, and compliance-first procurement readiness.',
      keyPoints: [
        'Quantifies FX and gross margin impact',
        'Addresses enterprise procurement and compliance',
        'Prioritizes phased risk mitigation',
      ],
    },
    rubric: standardRubric(30, 'Quantitative Rigor', 'Strategic Prioritization'),
  });

  // 9. SYSTEM_DESIGN
  items.push({
    slug: `curated-sysdesign-architecture`,
    modality: 'SYSTEM_DESIGN',
    domain: 'SYSTEM_DESIGN',
    difficulty: 'EXPERT',
    status: 'PUBLISHED',
    tags: ['system-design', 'distributed-systems'],
    title: `High-Throughput Multi-Tenant Architecture Design`,
    promptMarkdown: `Design a multi-tenant event ingestion and real-time analytics pipeline supporting 50,000 events/sec with strict tenant isolation and 99.95% SLA.`,
    maxPoints: 40,
    estimatedSeconds: 2400,
    spec: {
      canvasTool: 'EXCALIDRAW',
      allowVisionLlmJudge: true,
    },
    answerKey: {
      referenceArchitectureNotes:
        'Highlight backpressure, idempotency keys, partitioning strategy, and failure-mode degradation.',
      requiredComponents: [
        'Edge Gateway',
        'Transactional Outbox / Queue',
        'Tenant-Isolated Storage',
        'Observability',
      ],
      expectedTradeoffs: [
        'Consistency vs latency',
        'Hot-tenant isolation and rate limiting',
        'Cost vs retention tiering',
      ],
    },
    rubric: standardRubric(40, 'Scalability & Isolation Design', 'Failure Modes & Tradeoffs'),
  });

  // 10. ASYNC_VIDEO
  items.push({
    slug: `curated-async-video-leadership`,
    modality: 'ASYNC_VIDEO',
    domain: 'GENERAL_APTITUDE',
    difficulty: 'MEDIUM',
    status: 'PUBLISHED',
    tags: ['async-video', 'behavioral', 'leadership'],
    title: `Structured Behavioral & Technical Walkthrough`,
    promptMarkdown: `In 3 minutes or less, walk through a high-stakes technical or business disagreement you resolved. Explain the context, decision, and measurable outcome.`,
    maxPoints: 20,
    estimatedSeconds: 300,
    spec: {
      prepSeconds: 60,
      maxDurationSeconds: 180,
      maxRetakes: 1,
      enableTranscript: true,
    },
    answerKey: {
      evaluationGuideMarkdown:
        'Look for structured STAR storytelling, ownership, and measurable impact.',
      keySignals: ['Clear problem framing', 'Objective tradeoff analysis', 'Quantified outcome'],
    },
    rubric: standardRubric(20, 'Clarity & Structure', 'Ownership & Impact'),
  });

  // AI drafted all of these, so an item stays UNREVIEWED until its slug is added to the set above.
  const catalog: CuratedSeedItem[] = items.map((item) => ({
    ...item,
    source: { type: 'AI_GENERATED' },
    qualityLevel: REVIEWED_BASELINE_SLUGS.has(item.slug) ? 'REVIEWED' : 'UNREVIEWED',
  }));

  // Optional JSON packs dropped into prisma/seeds/curated-questions/packs/*.json
  if (existsSync(packsDir)) {
    for (const file of readdirSync(packsDir).sort()) {
      if (!file.endsWith('.json')) continue;
      const parsed = JSON.parse(readFileSync(join(packsDir, file), 'utf8')) as CuratedSeedItem[];
      catalog.push(...parsed);
    }
  }

  return catalog;
}
