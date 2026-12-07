import * as React from 'react';
import * as jsYaml from 'js-yaml';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useParams } from 'react-router';
import { k8sCreate } from '@openshift-console/dynamic-plugin-sdk';
import type { BrokerService } from '../../k8s/types';
import CreateBrokerServicePage from './CreateBrokerServicePage';

const TEST_NAMESPACE = 'test-namespace';

jest.mock('react-router', () => ({
  useParams: jest.fn(() => ({ ns: TEST_NAMESPACE })),
  useNavigate: jest.fn(() => jest.fn()),
}));

let capturedOnYamlSave: ((yaml: string) => void | Promise<void>) | undefined;

jest.mock('../../shared-components/ResourceFormEditor', () => ({
  ResourceFormEditor: ({
    children,
    createButtonTestId,
    cancelButtonTestId,
    onYamlSave,
    onFormSubmit,
    isFormValid,
  }: {
    children: React.ReactNode;
    createButtonTestId?: string;
    cancelButtonTestId?: string;
    onYamlSave?: (yaml: string) => void | Promise<void>;
    onFormSubmit?: () => void | Promise<void>;
    isFormValid?: boolean;
  }) => {
    capturedOnYamlSave = onYamlSave;
    return (
      <>
        {children}
        <button
          data-test={createButtonTestId}
          disabled={!isFormValid}
          onClick={() => void onFormSubmit?.()}
        >
          Create
        </button>
        <button data-test={cancelButtonTestId}>Cancel</button>
      </>
    );
  },
}));

const mockUseParams = useParams as jest.Mock;
const mockK8sCreate = k8sCreate as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseParams.mockReturnValue({ ns: TEST_NAMESPACE });
});

describe('CreateBrokerServicePage', () => {
  it('renders the page title and description', () => {
    render(<CreateBrokerServicePage />);

    expect(screen.getByTestId('create-brokerservice-title')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Provision a shared messaging infrastructure broker cluster. This resource defines the underlying broker deployment that applications will connect to via BrokerApp resources.',
      ),
    ).toBeInTheDocument();
  });

  it('pre-populates the name field with the default value', () => {
    render(<CreateBrokerServicePage />);

    expect(screen.getByTestId('broker-service-name-input')).toHaveValue('my-messaging-service');
  });

  it('renders form sections inside ResourceFormEditor', () => {
    render(<CreateBrokerServicePage />);

    expect(screen.getByTestId('broker-service-name-input')).toBeInTheDocument();
    expect(screen.getByTestId('memory-value-input')).toBeInTheDocument();
  });

  it('renders create and cancel buttons', () => {
    render(<CreateBrokerServicePage />);

    expect(screen.getByTestId('create-broker-service-button')).toBeInTheDocument();
    expect(screen.getByTestId('cancel-broker-service-button')).toBeInTheDocument();
  });
});

describe('CreateBrokerServicePage — form submit', () => {
  it('creates the BrokerService with the CPU and memory requests and limits from the form', async () => {
    const user = userEvent.setup();
    mockK8sCreate.mockResolvedValue({});
    render(<CreateBrokerServicePage />);

    await user.type(screen.getByTestId('broker-service-cpu-request'), '250m');
    await user.type(screen.getByTestId('broker-service-cpu-limit'), '1');
    await user.type(screen.getByTestId('broker-service-memory-request'), '1Gi');
    await user.click(screen.getByTestId('create-broker-service-button'));

    await waitFor(() => {
      expect(mockK8sCreate).toHaveBeenCalledTimes(1);
    });
    const [{ data }] = mockK8sCreate.mock.calls[0] as [{ data: BrokerService }];
    expect(data.spec?.resources).toEqual({
      requests: { cpu: '250m', memory: '1Gi' },
      limits: { cpu: '1', memory: '2Gi' },
    });
  });

  it('creates the BrokerService without requests or CPU limit when those fields are left empty', async () => {
    const user = userEvent.setup();
    mockK8sCreate.mockResolvedValue({});
    render(<CreateBrokerServicePage />);

    await user.click(screen.getByTestId('create-broker-service-button'));

    await waitFor(() => {
      expect(mockK8sCreate).toHaveBeenCalledTimes(1);
    });
    const [{ data }] = mockK8sCreate.mock.calls[0] as [{ data: BrokerService }];
    expect(data.spec?.resources).toEqual({ limits: { memory: '2Gi' } });
  });
});

const buildBrokerServiceYaml = (overrides: Record<string, unknown> = {}) =>
  jsYaml.dump({
    apiVersion: 'broker.arkmq.org/v1beta2',
    kind: 'BrokerService',
    metadata: { name: 'my-service', namespace: TEST_NAMESPACE },
    spec: { resources: { limits: { memory: '2Gi' } } },
    ...overrides,
  });

const getOnYamlSave = (): ((yaml: string) => void | Promise<void>) => {
  if (!capturedOnYamlSave) throw new Error('onYamlSave was not captured — render first');
  return capturedOnYamlSave;
};

describe('CreateBrokerServicePage — YAML submit validation', () => {
  beforeEach(() => render(<CreateBrokerServicePage />));

  it('rejects YAML with invalid memory format', () => {
    expect(() =>
      getOnYamlSave()(
        buildBrokerServiceYaml({
          spec: { resources: { limits: { memory: '2Ti' } } },
        }),
      ),
    ).toThrow("invalid format '2Ti'");
  });

  it('rejects YAML with invalid name', () => {
    expect(() =>
      getOnYamlSave()(
        buildBrokerServiceYaml({
          metadata: { name: 'INVALID', namespace: TEST_NAMESPACE },
        }),
      ),
    ).toThrow('metadata.name');
  });
});
