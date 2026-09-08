import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LogRecordProcessor } from '@opentelemetry/sdk-logs';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import * as Sentry from '@sentry/nestjs';
import { SentryPropagator, SentrySampler, SentrySpanProcessor } from '@sentry/opentelemetry';

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
// Grafana Cloud's OTLP gateway expects Basic auth over "<instanceId>:<apiToken>", not the bare
// API token - paste the id:token pair here, not just the token, or every export 401s silently.
const token = process.env.OTEL_EXPORTER_OTLP_TOKEN;

const otlpHeaders = token
  ? { Authorization: `Basic ${Buffer.from(token).toString('base64')}` }
  : undefined;

const sentryClient = Sentry.getClient();

const spanProcessors: SpanProcessor[] = [new SentrySpanProcessor()];
const logRecordProcessors: LogRecordProcessor[] = [];
if (endpoint) {
  spanProcessors.push(
    new BatchSpanProcessor(
      new OTLPTraceExporter({
        url: `${endpoint}/v1/traces`,
        headers: otlpHeaders,
      }),
    ),
  );
  logRecordProcessors.push(
    new BatchLogRecordProcessor({
      exporter: new OTLPLogExporter({
        url: `${endpoint}/v1/logs`,
        headers: otlpHeaders,
      }),
    }),
  );
}

const sdk = new NodeSDK({
  resource: defaultResource().merge(
    resourceFromAttributes({
      'service.name': 'tessera-backend',
      'service.namespace': 'tessera',
      'deployment.environment.name': process.env.DEPLOY_ENV ?? 'local',
    }),
  ),
  sampler: sentryClient ? new SentrySampler(sentryClient) : undefined,
  spanProcessors,
  logRecordProcessors,
  textMapPropagator: new SentryPropagator(),
  contextManager: new Sentry.SentryContextManager(),
  metricReaders: endpoint
    ? [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter({
            url: `${endpoint}/v1/metrics`,
            headers: otlpHeaders,
          }),
        }),
      ]
    : undefined,
  instrumentations: [getNodeAutoInstrumentations(), new PrismaInstrumentation()],
});

sdk.start();
Sentry.validateOpenTelemetrySetup();

// Batch processors buffer before exporting - without an explicit shutdown, a Railway redeploy's
// SIGTERM (or a crash) discards whatever hasn't flushed yet, which is exactly the telemetry
// closest to the incident. main.ts's app.enableShutdownHooks() covers Nest's own lifecycle, not
// this SDK, which runs outside Nest's DI graph entirely.
process.on('SIGTERM', () => {
  sdk.shutdown().catch(() => undefined);
});
process.on('SIGINT', () => {
  sdk.shutdown().catch(() => undefined);
});
