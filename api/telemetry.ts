import { createContextRecorder, createTelemetry } from '@payments/telemetry';

export type PaymentContextKeys = {
  readonly paymentId: string;
  readonly orderId: string;
  readonly method: string;
  readonly paymentStatus: string;
  readonly notificationId: string;
  readonly notificationType: string;
};

export type RecordPaymentContext = (
  context: Partial<PaymentContextKeys>,
) => void;

export const telemetry = createTelemetry({
  serviceName: 'payments-api',
  namespace: 'Payments',
});

const recorder = createContextRecorder<PaymentContextKeys>({
  paymentId: 'annotation',
  orderId: 'annotation',
  method: 'annotation',
  paymentStatus: 'annotation',
  notificationId: 'log',
  notificationType: 'annotation',
});

export const recordPaymentContext: RecordPaymentContext = (context) =>
  recorder(telemetry, context);
