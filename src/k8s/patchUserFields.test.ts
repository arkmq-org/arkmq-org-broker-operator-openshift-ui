import { k8sPatch } from '@openshift-console/dynamic-plugin-sdk';
import { BrokerServiceModel } from './models';
import { K8sResourceConditionStatus, type BrokerService } from './types';
import { buildUserFieldPatches, patchUserFields, snapshotResource } from './patchUserFields';

const mockK8sPatch = k8sPatch as jest.Mock;

const baseResource = (): BrokerService => ({
  apiVersion: 'broker.arkmq.org/v1beta2',
  kind: 'BrokerService',
  metadata: {
    name: 'my-broker',
    namespace: 'test-ns',
    resourceVersion: '12345',
    labels: { app: 'messaging' },
    annotations: { owner: 'team' },
  },
  spec: { image: 'quay.io/arkmq/broker:old' },
  status: { conditions: [{ type: 'Ready', status: K8sResourceConditionStatus.True }] },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockK8sPatch.mockResolvedValue({ kind: 'BrokerService' });
});

describe('snapshotResource', () => {
  it('returns a deep copy that does not share nested objects with the original', () => {
    const original = baseResource();
    const clone = snapshotResource(original);
    clone.metadata = { ...clone.metadata, labels: { app: 'changed' } };
    expect(original.metadata?.labels).toEqual({ app: 'messaging' });
  });
});

describe('buildUserFieldPatches', () => {
  it('replaces spec when only spec changed', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.spec = { image: 'quay.io/arkmq/broker:new' };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'replace', path: '/spec', value: { image: 'quay.io/arkmq/broker:new' } },
    ]);
  });

  it('replaces labels when only labels changed', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata, labels: { app: 'messaging', env: 'prod' } };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'replace', path: '/metadata/labels', value: { app: 'messaging', env: 'prod' } },
    ]);
  });

  it('replaces annotations when only annotations changed', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata, annotations: { owner: 'platform' } };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'replace', path: '/metadata/annotations', value: { owner: 'platform' } },
    ]);
  });

  it('adds labels when the original CR had none', () => {
    const original = baseResource();
    delete original.metadata?.labels;
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata, labels: { app: 'messaging' } };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'add', path: '/metadata/labels', value: { app: 'messaging' } },
    ]);
  });

  it('removes labels when the user clears them', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata };
    delete edited.metadata.labels;

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'remove', path: '/metadata/labels' },
    ]);
  });

  it('treats empty label maps as absent so {} and undefined do not patch', () => {
    const original = baseResource();
    original.metadata = { ...original.metadata, labels: {} };
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata };
    delete edited.metadata.labels;

    expect(buildUserFieldPatches(original, edited)).toEqual([]);
  });

  it('ignores status and resourceVersion differences', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata, resourceVersion: '99999' };
    edited.status = { conditions: [{ type: 'Ready', status: K8sResourceConditionStatus.False }] };

    expect(buildUserFieldPatches(original, edited)).toEqual([]);
  });

  it('does not emit a name or namespace patch when metadata identity fields change', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.metadata = { ...edited.metadata, name: 'renamed', namespace: 'other-ns' };

    expect(buildUserFieldPatches(original, edited)).toEqual([]);
  });

  it('returns no ops when user-owned fields are equal', () => {
    const original = baseResource();
    expect(buildUserFieldPatches(original, snapshotResource(original))).toEqual([]);
  });

  it('emits spec and labels together when both changed', () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.spec = { image: 'quay.io/arkmq/broker:new' };
    edited.metadata = { ...edited.metadata, labels: { app: 'other' } };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'replace', path: '/spec', value: { image: 'quay.io/arkmq/broker:new' } },
      { op: 'replace', path: '/metadata/labels', value: { app: 'other' } },
    ]);
  });

  it('replaces the whole spec so address arrays are not patched by index', () => {
    const original = {
      apiVersion: 'broker.arkmq.org/v1beta2',
      kind: 'BrokerApp',
      metadata: { name: 'my-app', namespace: 'test-ns' },
      spec: { addresses: [{ address: 'orders' }, { address: 'payments' }] },
    };
    const edited = snapshotResource(original);
    edited.spec = { addresses: [{ address: 'payments' }] };

    expect(buildUserFieldPatches(original, edited)).toEqual([
      { op: 'replace', path: '/spec', value: { addresses: [{ address: 'payments' }] } },
    ]);
  });
});

describe('patchUserFields', () => {
  it('does not call k8sPatch when user-owned fields are unchanged', async () => {
    const original = baseResource();
    const result = await patchUserFields({
      model: BrokerServiceModel,
      original,
      edited: snapshotResource(original),
    });

    expect(result).toBeUndefined();
    expect(mockK8sPatch).not.toHaveBeenCalled();
  });

  it('calls k8sPatch with name/namespace only on the resource and user-field ops', async () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.spec = { image: 'quay.io/arkmq/broker:new' };
    mockK8sPatch.mockResolvedValue(edited);

    const result = await patchUserFields({
      model: BrokerServiceModel,
      original,
      edited,
    });

    expect(result).toBe(edited);
    expect(mockK8sPatch).toHaveBeenCalledWith({
      model: BrokerServiceModel,
      resource: { metadata: { name: 'my-broker', namespace: 'test-ns' } },
      data: [{ op: 'replace', path: '/spec', value: { image: 'quay.io/arkmq/broker:new' } }],
    });
  });

  it('throws when the resource has no name', async () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.spec = { image: 'quay.io/arkmq/broker:new' };
    edited.metadata = { namespace: 'test-ns' };
    original.metadata = { namespace: 'test-ns' };

    await expect(patchUserFields({ model: BrokerServiceModel, original, edited })).rejects.toThrow(
      'Cannot patch a cluster resource without metadata.name',
    );
    expect(mockK8sPatch).not.toHaveBeenCalled();
  });

  it('propagates k8sPatch failures', async () => {
    const original = baseResource();
    const edited = snapshotResource(original);
    edited.spec = { image: 'quay.io/arkmq/broker:new' };
    mockK8sPatch.mockRejectedValue(new Error('cluster patch failed'));

    await expect(patchUserFields({ model: BrokerServiceModel, original, edited })).rejects.toThrow(
      'cluster patch failed',
    );
  });
});
