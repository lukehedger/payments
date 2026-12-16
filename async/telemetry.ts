import { createContextRecorder, createTelemetry } from '@payments/telemetry';

export type EffectContextKeys = {
  readonly paymentId: string;
  readonly refundId: string;
  readonly acquirerOutcome: string;
  readonly records: number;
};

export type RecordEffectContext = (context: Partial<EffectContextKeys>) => void;

export const telemetry = createTelemetry({
  serviceName: 'payments-async',
  namespace: 'Payments',
});

const recorder = createContextRecorder<EffectContextKeys>({
  paymentId: 'annotation',
  refundId: 'annotation',
  acquirerOutcome: 'annotation',
  records: 'log',
});

export const recordEffectContext: RecordEffectContext = (context) =>
  recorder(telemetry, context);
