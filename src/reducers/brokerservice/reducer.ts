import type { Dispatch } from 'react';
import { createContext, useContext } from 'react';
import type {
  BrokerService,
  BrokerServiceSpec,
  ResourceList,
  ResourceRequirements,
} from '../../k8s/types';
import { FORM_MEMORY_REGEX, validateBrokerServiceCR } from '../../validation/k8s';

export interface LabelEntry {
  key: string;
  value: string;
}

/**
 * One row of the Runtime Configuration environment variable editor, backing a single spec.env[] entry.
 * `id` only exists for the UI's list key and is never saved to the CR.
 */
export interface EnvVarEntry {
  id: string;
  name: string;
  value: string;
}

export interface BrokerServiceFormState {
  cr: BrokerService;
  labels: LabelEntry[];
  memoryValue: string;
  memoryUnit: 'Mi' | 'Gi';
  envVars: EnvVarEntry[];
  hasChanges: boolean;
}

export type BrokerServiceFormAction =
  | { type: 'SET_NAME'; payload: string }
  | { type: 'ADD_LABEL' }
  | { type: 'REMOVE_LABEL'; payload: number }
  | { type: 'UPDATE_LABEL_KEY'; payload: { index: number; key: string } }
  | { type: 'UPDATE_LABEL_VALUE'; payload: { index: number; value: string } }
  /**
   * Replaces the form label rows with labels copied from another BrokerService.
   * An empty/undefined payload clears all labels so the form matches a service that has none.
   */
  | { type: 'COPY_LABELS_FROM_SERVICE'; payload: Record<string, string> | undefined }
  | { type: 'SET_MEMORY_VALUE'; payload: string }
  | { type: 'SET_MEMORY_UNIT'; payload: 'Mi' | 'Gi' }
  /**
   * Sets spec.resources.requests.cpu, the CPU the scheduler reserves per broker pod.
   * An empty payload removes the key so Kubernetes defaults it.
   */
  | { type: 'SET_CPU_REQUEST'; payload: string }
  /**
   * Sets spec.resources.limits.cpu, the most CPU a broker pod may use before it is throttled.
   * An empty payload removes the key so no CPU cap is applied.
   */
  | { type: 'SET_CPU_LIMIT'; payload: string }
  /**
   * Sets spec.resources.requests.memory, the memory the scheduler reserves per broker pod.
   * Kept separate from the Mi/Gi memory limit fields because a request accepts any Kubernetes quantity.
   * An empty payload removes the key so Kubernetes defaults it.
   */
  | { type: 'SET_MEMORY_REQUEST'; payload: string }
  /**
   * Overrides the broker container image.
   * An empty or whitespace-only payload removes spec.image so the operator uses its default.
   */
  | { type: 'SET_IMAGE'; payload: string }
  | { type: 'ADD_ENV_VAR' }
  | { type: 'REMOVE_ENV_VAR'; payload: number }
  | { type: 'UPDATE_ENV_VAR_NAME'; payload: { index: number; name: string } }
  | { type: 'UPDATE_ENV_VAR_VALUE'; payload: { index: number; value: string } }
  /**
   * Sets the CEL app selector expression for cross-namespace binding control.
   * An empty or whitespace-only payload removes spec.appSelectorExpression
   * so the operator falls back to same-namespace-only default.
   */
  | { type: 'SET_APP_SELECTOR_EXPRESSION'; payload: string }
  | {
      type: 'SET_MODEL';
      payload: BrokerService;
      yaml?: string;
      preserveLabels?: boolean;
      resetChanges?: boolean;
    };

// First occurrence wins so duplicate form rows do not overwrite YAML preview values.
const labelsToRecord = (labels: LabelEntry[]): Record<string, string> | undefined => {
  const record: Record<string, string> = {};
  labels.forEach(({ key, value }) => {
    if (key && !(key in record)) {
      record[key] = value;
    }
  });
  return Object.keys(record).length > 0 ? record : undefined;
};

const labelsFromRecord = (record: Record<string, string> | undefined): LabelEntry[] => {
  if (!record) return [];
  return Object.entries(record).map(([key, value]) => ({ key, value }));
};

const mergeFormLabelsWithYaml = (
  formLabels: LabelEntry[],
  yamlLabels: Record<string, string> | undefined,
): LabelEntry[] => {
  if (!yamlLabels) {
    return formLabels;
  }
  const existingKeys = new Set(formLabels.map(({ key }) => key).filter(Boolean));
  const merged = [...formLabels];
  Object.entries(yamlLabels).forEach(([key, value]) => {
    if (!existingKeys.has(key)) {
      merged.push({ key, value });
      existingKeys.add(key);
    }
  });
  return merged;
};

// Monotonically increasing counter for env var row ids, so two rows can never get the same id.
let envVarIdSeq = 0;
const nextEnvVarId = (): string => `env-${(envVarIdSeq++).toString()}`;

/**
 * Reconstructs env var form rows from the CR's spec.env array.
 * Used when loading a CR from YAML, the cluster, or a Reload action.
 * Synthesizes a fresh `id` per row since the CR itself has no row identity concept.
 */
const envVarsFromArray = (env: { name: string; value: string }[] | undefined): EnvVarEntry[] =>
  env
    ? env.map(({ name, value }) => ({
        id: nextEnvVarId(),
        name,
        value,
      }))
    : [];

const parseMemory = (memoryStr: string | undefined): { value: string; unit: 'Mi' | 'Gi' } => {
  const match = FORM_MEMORY_REGEX.exec(memoryStr ?? '');
  return {
    value: match ? match[1] : '2',
    unit: match && (match[2] === 'Mi' || match[2] === 'Gi') ? match[2] : 'Gi',
  };
};

const buildMemoryString = (value: string, unit: 'Mi' | 'Gi'): string => `${value}${unit}`;

/** Clones a BrokerService CR before storing it in form state, isolating edits from the watched cluster object. */
const cloneBrokerService = (cr: BrokerService): BrokerService =>
  JSON.parse(JSON.stringify(cr)) as BrokerService;

// --- reducer ---

/** Syncs the label array into the CR's metadata.labels field. */
const syncLabelsToMetadata = (cr: BrokerService, labels: LabelEntry[]): void => {
  const record = labelsToRecord(labels);
  if (record) {
    cr.metadata = { ...cr.metadata, labels: record };
  } else {
    cr.metadata = { ...cr.metadata };
    delete cr.metadata.labels;
  }
};

/**
 * Removes one requests/limits entry when the user clears a resource field, then drops
 * any `requests`, `limits` or `resources` object left empty so the YAML preview never
 * shows `resources: {}` and the operator applies its own defaults.
 * Builds new nested objects instead of deleting in place, because the reducer only
 * shallow-copies `spec` and the nested objects are still shared with the previous state.
 *
 * @param spec - The reducer's working copy of the spec (already detached from the previous state)
 * @param kind - Which block the entry belongs to: requests or limits
 * @param resource - Which entry to remove: cpu or memory
 */
const removeResourceQuantity = (
  spec: BrokerServiceSpec,
  kind: keyof ResourceRequirements,
  resource: keyof ResourceList,
): void => {
  const remaining: ResourceList = Object.fromEntries(
    Object.entries(spec.resources?.[kind] ?? {}).filter(([key]) => key !== resource),
  );
  // YAML such as `requests:` with no value loads as null, despite the declared type.
  const blocks = Object.entries({ ...spec.resources, [kind]: remaining }) as [
    string,
    ResourceList | null | undefined,
  ][];
  const resources: ResourceRequirements = Object.fromEntries(
    blocks.filter(([, entries]) => entries && Object.keys(entries).length > 0),
  );
  if (Object.keys(resources).length) {
    spec.resources = resources;
  } else {
    delete spec.resources;
  }
};

/**
 * Writes the memory limit into the CR, keeping any other requests and limits.
 *
 * @param cr - The reducer's working copy of the CR
 * @param memoryValue - Numeric part of the memory limit as typed in the form
 * @param memoryUnit - Unit selected in the form's Mi/Gi dropdown
 */
const syncMemoryToSpec = (
  cr: BrokerService,
  memoryValue: string,
  memoryUnit: 'Mi' | 'Gi',
): void => {
  cr.spec = {
    ...cr.spec,
    resources: {
      ...cr.spec?.resources,
      limits: {
        ...cr.spec?.resources?.limits,
        memory: buildMemoryString(memoryValue, memoryUnit),
      },
    },
  };
};

/**
 * Syncs env var rows into the CR's spec.env field.
 * Rows without a name are dropped — they cannot become a valid corev1.EnvVar entry,
 * and silently omitting them (rather than blocking submission) matches how blank
 * label rows are already handled elsewhere on this form.
 */
const syncEnvVarsToSpec = (cr: BrokerService, envVars: EnvVarEntry[]): void => {
  const validEntries = envVars
    .filter(({ name }) => name.trim())
    .map(({ name, value }) => ({ name: name.trim(), value }));
  cr.spec = { ...cr.spec };
  if (validEntries.length) {
    cr.spec.env = validEntries;
  } else {
    delete cr.spec.env;
  }
};

export const brokerServiceReducer = (
  state: BrokerServiceFormState,
  action: BrokerServiceFormAction,
): BrokerServiceFormState => {
  let cr = { ...state.cr, spec: { ...state.cr.spec } };
  let { labels, memoryValue, memoryUnit, envVars } = state;

  switch (action.type) {
    case 'SET_NAME':
      cr.metadata = { ...cr.metadata, name: action.payload };
      break;

    case 'ADD_LABEL':
      labels = [...labels, { key: '', value: '' }];
      break;

    case 'REMOVE_LABEL':
      labels = labels.filter((_, i) => i !== action.payload);
      break;

    case 'UPDATE_LABEL_KEY':
      labels = [...labels];
      labels[action.payload.index] = { ...labels[action.payload.index], key: action.payload.key };
      break;

    case 'UPDATE_LABEL_VALUE':
      labels = [...labels];
      labels[action.payload.index] = {
        ...labels[action.payload.index],
        value: action.payload.value,
      };
      break;

    case 'COPY_LABELS_FROM_SERVICE':
      labels = labelsFromRecord(action.payload);
      break;

    case 'SET_MEMORY_VALUE':
      memoryValue = action.payload;
      break;

    case 'SET_MEMORY_UNIT':
      memoryUnit = action.payload;
      break;

    case 'SET_CPU_REQUEST':
      if (action.payload) {
        cr.spec.resources = {
          ...cr.spec.resources,
          requests: { ...cr.spec.resources?.requests, cpu: action.payload },
        };
      } else {
        removeResourceQuantity(cr.spec, 'requests', 'cpu');
      }
      break;

    case 'SET_CPU_LIMIT':
      if (action.payload) {
        cr.spec.resources = {
          ...cr.spec.resources,
          limits: { ...cr.spec.resources?.limits, cpu: action.payload },
        };
      } else {
        removeResourceQuantity(cr.spec, 'limits', 'cpu');
      }
      break;

    case 'SET_MEMORY_REQUEST':
      if (action.payload) {
        cr.spec.resources = {
          ...cr.spec.resources,
          requests: { ...cr.spec.resources?.requests, memory: action.payload },
        };
      } else {
        removeResourceQuantity(cr.spec, 'requests', 'memory');
      }
      break;

    case 'SET_IMAGE': {
      const trimmed = action.payload.trim();
      if (trimmed) {
        cr.spec.image = trimmed;
      } else {
        delete cr.spec.image;
      }
      break;
    }

    case 'ADD_ENV_VAR':
      envVars = [...envVars, { id: nextEnvVarId(), name: '', value: '' }];
      break;

    case 'REMOVE_ENV_VAR':
      envVars = envVars.filter((_, i) => i !== action.payload);
      break;

    case 'UPDATE_ENV_VAR_NAME':
      envVars = envVars.map((e, i) =>
        i === action.payload.index ? { ...e, name: action.payload.name } : e,
      );
      break;

    case 'UPDATE_ENV_VAR_VALUE':
      envVars = envVars.map((e, i) =>
        i === action.payload.index ? { ...e, value: action.payload.value } : e,
      );
      break;

    case 'SET_APP_SELECTOR_EXPRESSION': {
      const expression = action.payload.trim();
      if (expression) {
        cr.spec.appSelectorExpression = expression;
      } else {
        delete cr.spec.appSelectorExpression;
      }
      break;
    }

    case 'SET_MODEL':
      if (action.yaml) {
        const error = validateBrokerServiceCR(action.payload, action.yaml);
        if (error) return state;
      }
      cr = { ...cloneBrokerService(action.payload), spec: { ...action.payload.spec } };
      labels = action.preserveLabels
        ? mergeFormLabelsWithYaml(state.labels, cr.metadata?.labels)
        : labelsFromRecord(cr.metadata?.labels);
      ({ value: memoryValue, unit: memoryUnit } = parseMemory(cr.spec.resources?.limits?.memory));
      envVars = envVarsFromArray(cr.spec.env);
      syncLabelsToMetadata(cr, labels);
      syncMemoryToSpec(cr, memoryValue, memoryUnit);
      syncEnvVarsToSpec(cr, envVars);
      return {
        ...state,
        cr,
        labels,
        memoryValue,
        memoryUnit,
        envVars,
        hasChanges: !action.resetChanges,
      };

    default:
      return state;
  }

  syncLabelsToMetadata(cr, labels);
  syncMemoryToSpec(cr, memoryValue, memoryUnit);
  syncEnvVarsToSpec(cr, envVars);
  return { ...state, cr, labels, memoryValue, memoryUnit, envVars, hasChanges: true };
};

const formStateFromCr = (cr: BrokerService): BrokerServiceFormState => {
  const clonedCr = cloneBrokerService(cr);
  const mem = parseMemory(clonedCr.spec?.resources?.limits?.memory);
  return {
    cr: clonedCr,
    labels: labelsFromRecord(clonedCr.metadata?.labels),
    memoryValue: mem.value,
    memoryUnit: mem.unit,
    envVars: envVarsFromArray(clonedCr.spec?.env),
    hasChanges: false,
  };
};

/** Builds edit-form state from a BrokerService CR fetched from the cluster. */
export const createBrokerServiceStateFromCr = (cr: BrokerService): BrokerServiceFormState =>
  formStateFromCr(cr);

const DEFAULT_INSTANCE_LABEL_KEY = 'app.kubernetes.io/instance';

export const createInitialBrokerServiceState = (namespace: string): BrokerServiceFormState => {
  const defaultName = 'my-messaging-service';
  return formStateFromCr({
    apiVersion: 'broker.arkmq.org/v1beta2',
    kind: 'BrokerService',
    metadata: {
      name: defaultName,
      namespace,
      labels: { [DEFAULT_INSTANCE_LABEL_KEY]: defaultName },
    },
    spec: {
      resources: {
        limits: {
          memory: '2Gi',
        },
      },
    },
  });
};

export const BrokerServiceFormStateContext = createContext<BrokerServiceFormState | undefined>(
  undefined,
);
export const BrokerServiceFormDispatchContext = createContext<
  Dispatch<BrokerServiceFormAction> | undefined
>(undefined);

export const useBrokerServiceFormState = (): BrokerServiceFormState => {
  const ctx = useContext(BrokerServiceFormStateContext);
  if (!ctx) {
    throw new Error(
      'useBrokerServiceFormState must be used inside BrokerServiceFormStateContext.Provider',
    );
  }
  return ctx;
};

export const useBrokerServiceFormDispatch = (): Dispatch<BrokerServiceFormAction> => {
  const ctx = useContext(BrokerServiceFormDispatchContext);
  if (!ctx) {
    throw new Error(
      'useBrokerServiceFormDispatch must be used inside BrokerServiceFormDispatchContext.Provider',
    );
  }
  return ctx;
};
