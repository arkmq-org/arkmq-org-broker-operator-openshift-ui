import {
  K8sResourceConditionStatus,
  type BrokerAppCR,
  type K8sResourceCondition,
} from '../../k8s/types';

export type ReadyConditionLabelKey = 'Running' | 'Warning' | 'Failed' | 'Pending' | 'Draining';

export type ReadyConditionLabelColor = 'green' | 'orange' | 'red' | 'grey' | 'blue';

export interface ReadyConditionDisplay {
  labelKey: ReadyConditionLabelKey;
  color: ReadyConditionLabelColor;
}

/** Constant display for resources undergoing message drain before deletion. */
export const DRAINING_DISPLAY: ReadyConditionDisplay = {
  labelKey: 'Draining',
  color: 'blue',
};

/**
 * Whether a condition indicates the resource is draining addresses before
 * unbinding — triggered when a BrokerService's CEL expression ejects a
 * previously-matched BrokerApp. The operator sets the Deployed condition
 * reason to "Unbinding" in this case.
 */
function isConditionDraining(
  conditions: K8sResourceCondition[] | undefined,
  conditionType: string,
): boolean {
  return conditions?.some((c) => c.type === conditionType && c.reason === 'Unbinding') ?? false;
}

/**
 * Whether a BrokerApp is draining pending messages — either because it is
 * being deleted (deletionTimestamp) or because the operator is unbinding it
 * after a BrokerService CEL change.
 */
export function isBrokerAppDraining(app: BrokerAppCR): boolean {
  return (
    !!app.metadata?.deletionTimestamp || isConditionDraining(app.status?.conditions, 'Deployed')
  );
}

/** Whether the operator has not yet processed the latest spec edit (false if either generation is missing). */
export function isReconciliationPending(app: BrokerAppCR): boolean {
  const generation = app.metadata?.generation;
  const observedGeneration = app.status?.observedGeneration;
  return (
    generation !== undefined && observedGeneration !== undefined && observedGeneration < generation
  );
}

/** Whether the broker still runs an earlier validated spec, e.g. after an invalid edit (false while reconciliation is pending or boundSpec is absent). */
export function isRunningPreviousSpec(app: BrokerAppCR): boolean {
  const generation = app.metadata?.generation;
  const boundGeneration = app.status?.boundSpec?.generation;
  return (
    generation !== undefined &&
    boundGeneration !== undefined &&
    boundGeneration < generation &&
    !isReconciliationPending(app)
  );
}

const FAILED_REASON_PATTERN = /(Error|Failed)$/;

export function getReadyConditionDisplay(
  conditions: K8sResourceCondition[] | undefined,
  conditionType = 'Ready',
  falseWithoutErrorAs: 'Warning' | 'Pending' = 'Warning',
): ReadyConditionDisplay {
  const condition = conditions?.find((entry) => entry.type === conditionType);

  if (!condition) {
    return { labelKey: 'Pending', color: 'grey' };
  }

  if (condition.status === K8sResourceConditionStatus.True) {
    return { labelKey: 'Running', color: 'green' };
  }

  if (condition.status === K8sResourceConditionStatus.False) {
    const reason = condition.reason ?? '';
    if (FAILED_REASON_PATTERN.test(reason)) {
      return { labelKey: 'Failed', color: 'red' };
    }
    return falseWithoutErrorAs === 'Pending'
      ? { labelKey: 'Pending', color: 'grey' }
      : { labelKey: 'Warning', color: 'orange' };
  }

  return falseWithoutErrorAs === 'Pending'
    ? { labelKey: 'Pending', color: 'grey' }
    : { labelKey: 'Warning', color: 'orange' };
}
