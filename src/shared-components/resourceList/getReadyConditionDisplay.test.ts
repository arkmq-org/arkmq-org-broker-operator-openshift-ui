import type { BrokerAppCR } from '../../k8s/types';
import { isReconciliationPending } from './getReadyConditionDisplay';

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
