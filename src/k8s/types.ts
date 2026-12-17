import type { K8sResourceCommon } from '@openshift-console/dynamic-plugin-sdk';

export enum EditorType {
  FORM = 'form',
  YAML = 'yaml',
}

export interface MatchAddress {
  address: string;
  /** Cross-app reference app name; empty for local addresses. */
  appName?: string;
  /** Cross-app reference app namespace; empty for local addresses. */
  appNamespace?: string;
  pubSub?: boolean;
  subscriptions?: string[];
}

export interface BrokerAppCapability {
  producerOf?: MatchAddress[];
  consumerOf?: MatchAddress[];
}

export interface ResourceList {
  cpu?: string;
  memory?: string;
}

export interface ResourceRequirements {
  requests?: ResourceList;
  limits?: ResourceList;
}

export interface AddressSpec {
  address: string;
  pubSub?: boolean;
  subscriptions?: string[];
  /** CEL expression selecting which apps may produce to this address. */
  producerOfAppSelector?: string;
  /** CEL expression selecting which apps may consume from this address. */
  consumerOfAppSelector?: string;
}

export interface BrokerAppSpec {
  serviceSelector: { matchLabels?: Record<string, string> };
  capabilities?: BrokerAppCapability[];
  resources?: ResourceRequirements;
  /** Addresses whose lifecycle is tied to this app. */
  addresses?: AddressSpec[];
}

export interface BrokerAppServiceBinding {
  name: string;
  namespace: string;
  assignedPort: number;
}

/** Snapshot of the last spec the operator validated and applied while the app was bound. */
export interface AppBoundSpec {
  spec: BrokerAppSpec;
  /** metadata.generation the snapshot was taken from. */
  generation: number;
}

export interface BrokerAppStatus {
  /** Last metadata.generation the operator reconciled. */
  observedGeneration?: number;
  conditions?: K8sResourceCondition[];
  /** Set by the operator once the app is bound to a BrokerService. */
  service?: BrokerAppServiceBinding;
  /** Last validated spec; absent until the app first binds successfully. */
  boundSpec?: AppBoundSpec;
}

export type BrokerAppCR = K8sResourceCommon & {
  spec: BrokerAppSpec;
  status?: BrokerAppStatus;
};

export enum K8sResourceConditionStatus {
  True = 'True',
  False = 'False',
  Unknown = 'Unknown',
}

export interface K8sResourceCondition {
  type: string;
  status: K8sResourceConditionStatus;
  lastTransitionTime?: string;
  reason?: string;
  message?: string;
}

export interface BrokerServiceSpec {
  /**
   * Optional container image override for the broker pods.
   * When absent the operator uses its built-in default image.
   */
  image?: string;
  /**
   * CEL expression that controls which BrokerApps can bind to this service.
   * Available variables: app, service, appNamespace, serviceNamespace.
   * When absent or empty the operator enforces same-namespace only
   * (app.metadata.namespace == service.metadata.namespace).
   */
  appSelectorExpression?: string;
  resources?: {
    limits?: {
      memory?: string;
    };
  };
  env?: {
    name: string;
    value: string;
  }[];
}

/**
 * Tracks message drain progress for addresses owned by a BrokerApp that is
 * being deleted or whose addresses were removed from its spec.
 * Entries are removed from status.pendingEmpty once all queues reach zero.
 */
export interface PendingEmptyAddressStatus {
  /** Identity of the BrokerApp that owns the draining addresses (e.g. `namespace/name`). */
  app: string;
  /**
   * Maps each fully qualified queue name (`address::queue`) to its pending
   * message count. A value of `"unknown"` means the count has not yet been
   * queried (Jolokia not ready). Entries are removed once the count reaches zero.
   */
  messages?: Record<string, string>;
}

export type BrokerService = K8sResourceCommon & {
  spec?: BrokerServiceSpec;
  status?: {
    conditions?: K8sResourceCondition[];
    /** BrokerApps applied to this service, each as `<namespace>/<name>@<generation>`. */
    provisionedApps?: string[];
    /**
     * Addresses pending message drain before they can be fully removed.
     * Absent or empty when no drain is in progress.
     */
    pendingEmpty?: PendingEmptyAddressStatus[];
  };
};
