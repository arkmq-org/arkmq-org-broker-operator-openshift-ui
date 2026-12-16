import type { BrokerAppCR } from '../../k8s/types';
import { isReconciliationPending, isRunningPreviousSpec } from './getReadyConditionDisplay';

/** BrokerApp fixture with the given generation and observedGeneration. */
const makeApp = (generation?: number, observedGeneration?: number): BrokerAppCR => ({
  apiVersion: 'broker.arkmq.org/v1beta2',
  kind: 'BrokerApp',
  metadata: { name: 'my-app', namespace: 'default', generation },
  spec: { serviceSelector: {} },
  status: observedGeneration === undefined ? {} : { observedGeneration },
});

describe('isReconciliationPending', () => {
  it('is false when observedGeneration matches generation', () => {
    expect(isReconciliationPending(makeApp(3, 3))).toBe(false);
  });

  it('is true when observedGeneration lags behind generation', () => {
    expect(isReconciliationPending(makeApp(4, 3))).toBe(true);
  });

  it('is false when observedGeneration is ahead of generation', () => {
    expect(isReconciliationPending(makeApp(2, 3))).toBe(false);
  });

  it('is false when observedGeneration is absent', () => {
    expect(isReconciliationPending(makeApp(2))).toBe(false);
  });

  it('is false when generation is absent', () => {
    expect(isReconciliationPending(makeApp(undefined, 1))).toBe(false);
  });

  it('is false when status is absent', () => {
    expect(isReconciliationPending({ ...makeApp(2), status: undefined })).toBe(false);
  });
});

/** BrokerApp fixture with generation, observedGeneration and an optional boundSpec generation. */
const makeBoundApp = (
  generation: number,
  observedGeneration: number,
  boundGeneration?: number,
): BrokerAppCR => ({
  ...makeApp(generation, observedGeneration),
  status: {
    observedGeneration,
    ...(boundGeneration === undefined
      ? {}
      : {
          boundSpec: {
            generation: boundGeneration,
            spec: { serviceSelector: { matchLabels: { smoke1: 'true' } } },
          },
        }),
  },
});

describe('isRunningPreviousSpec', () => {
  it('is false when boundSpec matches the current generation', () => {
    expect(isRunningPreviousSpec(makeBoundApp(2, 2, 2))).toBe(false);
  });

  it('is true when boundSpec lags behind after the operator processed an invalid edit', () => {
    expect(isRunningPreviousSpec(makeBoundApp(3, 3, 2))).toBe(true);
  });

  it('is false when boundSpec is absent', () => {
    expect(isRunningPreviousSpec(makeBoundApp(3, 3))).toBe(false);
  });

  it('is false while reconciliation is still pending, even if boundSpec lags', () => {
    expect(isRunningPreviousSpec(makeBoundApp(3, 2, 2))).toBe(false);
  });

  it('is false when generation is absent', () => {
    const app = makeBoundApp(3, 3, 2);
    expect(
      isRunningPreviousSpec({ ...app, metadata: { ...app.metadata, generation: undefined } }),
    ).toBe(false);
  });
});
