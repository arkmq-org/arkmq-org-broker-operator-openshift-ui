import { k8sPatch } from '@openshift-console/dynamic-plugin-sdk';
import type { K8sModel, K8sResourceCommon } from '@openshift-console/dynamic-plugin-sdk';

/**
 * Console `K8sResourceCommon` has no `spec`/`status`; Edit-page CRs do.
 * This alias is the minimum shape the patch builder reads.
 */
type UserPatchableResource = K8sResourceCommon & {
  spec?: unknown;
  status?: unknown;
};

/**
 * RFC 6902 JSON Patch operation used by Console `k8sPatch`.
 * Only add/replace/remove are emitted; concurrent same-field edits are last-write-wins.
 */
export interface JsonPatch {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

export interface PatchUserFieldsOptions<T extends K8sResourceCommon> {
  /** CRD model used to build the Kubernetes API path. */
  model: K8sModel;
  /** Load/reload snapshot of the CR; compared against `edited` to decide which user fields changed. */
  original: T;
  /** Form or YAML document the user is saving. */
  edited: T;
}

/**
 * Clones a CR so form edits cannot mutate the load/reload baseline used for JSON Patch diffs.
 *
 * @param resource - CR to freeze as a baseline
 * @returns Independent copy of `resource`
 */
export const snapshotResource = <T>(resource: T): T => JSON.parse(JSON.stringify(resource)) as T;

/**
 * True when `value` is missing or an empty object, so clearing labels/annotations can `remove` the field
 * instead of writing `{}`.
 *
 * @param value - Spec or metadata map being compared
 * @returns Whether Kubernetes should treat the field as absent
 */
const isAbsent = (value: unknown): boolean => {
  if (value === undefined || value === null) {
    return true;
  }
  if (isPlainObject(value)) {
    return Object.keys(value).every((key) => Reflect.get(value, key) === undefined);
  }
  return false;
};

/**
 * Narrows unknown values to plain objects so spec/label equality does not treat arrays as maps.
 *
 * @param value - Candidate object from a CR
 * @returns Whether `value` is a non-array object
 */
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Structural equality for CR fragments. Key order does not matter; `undefined` properties are treated as absent
 * so form normalization does not emit a patch for missing-vs-undefined fields.
 *
 * @param left - Baseline value
 * @param right - Edited value
 * @returns Whether the two values represent the same Kubernetes data
 */
const deepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => deepEqual(item, right[index]))
    );
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)]));
    return keys.every((key) => {
      const leftValue: unknown = Reflect.get(left, key);
      const rightValue: unknown = Reflect.get(right, key);
      if (leftValue === undefined && rightValue === undefined) {
        return true;
      }
      return deepEqual(leftValue, rightValue);
    });
  }
  return false;
};

/**
 * Builds a single add/replace/remove op for one path, using whole-value replace so array fields are not patched by index.
 *
 * @param path - RFC 6902 path from the resource root (e.g. `/spec`)
 * @param original - Baseline value at that path
 * @param edited - Submitted value at that path
 * @returns Zero or one patch operations
 */
const buildValuePatch = (path: string, original: unknown, edited: unknown): JsonPatch[] => {
  const originalAbsent = isAbsent(original);
  const editedAbsent = isAbsent(edited);
  if (originalAbsent && editedAbsent) {
    return [];
  }
  if (deepEqual(original, edited)) {
    return [];
  }
  if (originalAbsent) {
    return [{ op: 'add', path, value: edited }];
  }
  if (editedAbsent) {
    return [{ op: 'remove', path }];
  }
  return [{ op: 'replace', path, value: edited }];
};

/**
 * Builds JSON Patch operations for the fields an Edit page is allowed to write.
 * `status` and `metadata.resourceVersion` are never included, so an operator status update does not 409
 * against a user spec/label/annotation save.
 *
 * @param original - Load/reload snapshot; must not be the live watch object if that object is mutated
 * @param edited - Form or YAML CR the user submitted
 * @returns RFC 6902 ops covering `/spec`, `/metadata/labels`, and `/metadata/annotations` only
 */
export const buildUserFieldPatches = (
  original: UserPatchableResource,
  edited: UserPatchableResource,
): JsonPatch[] => [
  ...buildValuePatch('/spec', original.spec, edited.spec),
  ...buildValuePatch('/metadata/labels', original.metadata?.labels, edited.metadata?.labels),
  ...buildValuePatch(
    '/metadata/annotations',
    original.metadata?.annotations,
    edited.metadata?.annotations,
  ),
];

/**
 * Patches only user-owned fields on a namespaced CR via Console `k8sPatch` (JSON Patch, RFC 6902).
 * Skips the API call when the user did not change spec, labels, or annotations so Kubernetes is not
 * sent an empty patch list.
 *
 * @param options - Model plus original/edited CRs from an Edit page
 * @returns The patched resource from the API, or `undefined` when there was nothing to write
 */
export const patchUserFields = async <T extends K8sResourceCommon>({
  model,
  original,
  edited,
}: PatchUserFieldsOptions<T>): Promise<T | undefined> => {
  const data = buildUserFieldPatches(original, edited);
  if (data.length === 0) {
    return undefined;
  }

  const name = edited.metadata?.name ?? original.metadata?.name;
  const namespace = edited.metadata?.namespace ?? original.metadata?.namespace;
  if (!name) {
    throw new Error('Cannot patch a cluster resource without metadata.name');
  }

  return k8sPatch({
    model,
    resource: { metadata: { name, namespace } },
    data,
  }) as Promise<T>;
};
