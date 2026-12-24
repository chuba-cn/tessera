import 'dotenv/config';
import * as Sentry from '@sentry/nestjs';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.DEPLOY_ENV,
  skipOpenTelemetrySetup: true,
  // This rate governs both Sentry AND the OTel pipeline that exports to Grafana Cloud
  // (tracing.ts's SentrySampler is SDK-wide, not Sentry-scoped) - there is one shared sampling
  // decision, not two independent ones. 0.1 in production is a deliberate choice against both
  // Sentry's cost model and Grafana Cloud's free-tier trace volume, not just the former.
  tracesSampleRate: process.env.DEPLOY_ENV === 'production' ? 0.1 : 1.0,
});
