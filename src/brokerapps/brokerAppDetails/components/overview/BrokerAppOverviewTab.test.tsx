import { render, screen } from '@testing-library/react';
import type { BrokerAppCR } from '../../../../k8s/types';
import { K8sResourceConditionStatus } from '../../../../k8s/types';
import { BrokerAppOverviewTab } from './BrokerAppOverviewTab';

jest.mock('react-router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));

// Fills in {{placeholders}} so the alert's generation numbers can be asserted.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      key.replace(/{{(\w+)}}/g, (match: string, name: string) =>
        opts && name in opts ? String(opts[name]) : match,
      ),
    i18n: { changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}));

const brokerApp: BrokerAppCR = {
  apiVersion: 'broker.arkmq.org/v1beta2',
  kind: 'BrokerApp',
  metadata: {
    name: 'my-payment-app',
    namespace: 'default',
    labels: { app: 'payment' },
    resourceVersion: '42',
  },
  spec: {
    serviceSelector: {},
    addresses: [{ address: 'payment.transactions' }],
    capabilities: [
      {
        producerOf: [{ address: 'payment.transactions' }],
        consumerOf: [{ address: 'payment.requests', appName: 'orders', appNamespace: 'prod' }],
      },
    ],
  },
  status: {
    service: {
      name: 'ex-aao',
      namespace: 'default',
      assignedPort: 61617,
    },
    conditions: [
      {
        type: 'Deployed',
        status: K8sResourceConditionStatus.True,
        reason: 'Provisioned',
        message: 'Application provisioned to broker',
      },
    ],
  },
};

describe('BrokerAppOverviewTab', () => {
  it('renders all sections when the CR is provided', () => {
    render(<BrokerAppOverviewTab obj={brokerApp} />);

    expect(screen.getByTestId('broker-app-overview-tab')).toBeInTheDocument();
    expect(screen.getByText('BrokerApp details')).toBeInTheDocument();
    expect(screen.getByTestId('resource-labels-and-annotations')).toBeInTheDocument();
    expect(screen.getByText('app=payment')).toBeInTheDocument();
    expect(screen.getByText('Metrics')).toBeInTheDocument();
    expect(screen.getByTestId('broker-app-connection-information')).toBeInTheDocument();
    expect(screen.getByTestId('broker-app-addresses-section')).toBeInTheDocument();
    expect(screen.getByTestId('resource-conditions-table')).toBeInTheDocument();
    expect(screen.getByText('Provisioned')).toBeInTheDocument();
    expect(screen.getByText('Application provisioned to broker')).toBeInTheDocument();
  });

  it('skips labels and addresses sections when obj is not provided', () => {
    render(<BrokerAppOverviewTab />);

    expect(screen.getByTestId('broker-app-overview-tab')).toBeInTheDocument();
    expect(screen.queryByTestId('resource-labels-and-annotations')).not.toBeInTheDocument();
    expect(screen.queryByTestId('broker-app-addresses-section')).not.toBeInTheDocument();
    expect(screen.getByText('Metrics')).toBeInTheDocument();
    expect(screen.getByText('No conditions')).toBeInTheDocument();
  });

  it('shows connection information when the app is provisioned', () => {
    render(<BrokerAppOverviewTab obj={brokerApp} />);
    expect(screen.getByDisplayValue('ex-aao.default.svc.cluster.local')).toBeInTheDocument();
  });

  it('displays hydrated addresses with ownership and direction', () => {
    render(<BrokerAppOverviewTab obj={brokerApp} />);
    expect(screen.getByText('payment.transactions')).toBeInTheDocument();
    expect(screen.getByText('payment.requests')).toBeInTheDocument();
    expect(screen.getByText('Owned')).toBeInTheDocument();
    expect(screen.getByText('External')).toBeInTheDocument();
  });

  it('shows drain alert when deletionTimestamp is set', () => {
    const draining: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, deletionTimestamp: '2026-01-01T00:00:00Z' },
    };
    render(<BrokerAppOverviewTab obj={draining} />);
    expect(screen.getByTestId('drain-in-progress-alert')).toBeInTheDocument();
    expect(screen.getByText('View drain progress')).toHaveAttribute(
      'href',
      '/k8s/ns/default/broker.arkmq.org~v1beta2~BrokerService/ex-aao',
    );
  });

  it('shows drain alert with unbinding title when Deployed reason is Unbinding', () => {
    const unbinding: BrokerAppCR = {
      ...brokerApp,
      status: {
        ...brokerApp.status,
        conditions: [
          { type: 'Deployed', status: K8sResourceConditionStatus.False, reason: 'Unbinding' },
        ],
      },
    };
    render(<BrokerAppOverviewTab obj={unbinding} />);
    expect(screen.getByTestId('drain-in-progress-alert')).toBeInTheDocument();
    expect(screen.getByText('This app is being unbound from its service')).toBeInTheDocument();
  });

  it('does not show drain alert when deletionTimestamp is absent', () => {
    render(<BrokerAppOverviewTab obj={brokerApp} />);
    expect(screen.queryByTestId('drain-in-progress-alert')).not.toBeInTheDocument();
  });

  it('shows the reconciliation pending alert when observedGeneration lags behind generation', () => {
    const pendingApp: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 3 },
      status: { ...brokerApp.status, observedGeneration: 2 },
    };

    render(<BrokerAppOverviewTab obj={pendingApp} />);

    expect(screen.getByTestId('broker-app-reconciliation-pending')).toBeInTheDocument();
    expect(screen.getByText('Reconciliation pending')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The operator has not yet processed the latest changes (generation 3). Last reconciled generation: 2.',
      ),
    ).toBeInTheDocument();
  });

  it('hides the reconciliation pending alert when generations match', () => {
    const syncedApp: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 3 },
      status: { ...brokerApp.status, observedGeneration: 3 },
    };

    render(<BrokerAppOverviewTab obj={syncedApp} />);

    expect(screen.queryByTestId('broker-app-reconciliation-pending')).not.toBeInTheDocument();
  });

  it('hides the reconciliation pending alert when observedGeneration is absent', () => {
    render(<BrokerAppOverviewTab obj={brokerApp} />);
    expect(screen.queryByTestId('broker-app-reconciliation-pending')).not.toBeInTheDocument();
  });

  it('shows the running-previous-spec alert with the validation error when boundSpec lags', () => {
    const invalidEdit: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 3 },
      status: {
        ...brokerApp.status,
        observedGeneration: 3,
        boundSpec: { generation: 2, spec: brokerApp.spec },
        conditions: [
          {
            type: 'Valid',
            status: K8sResourceConditionStatus.False,
            reason: 'ServiceSelectorError',
            message:
              'spec.ServiceSelector must contain a non empty MatchLabels or MatchExpressions',
          },
        ],
      },
    };

    render(<BrokerAppOverviewTab obj={invalidEdit} />);

    const alert = screen.getByTestId('broker-app-running-previous-spec');
    expect(alert).toHaveTextContent('Broker is running an earlier configuration');
    expect(alert).toHaveTextContent(
      'The broker is running configuration from generation 2. The current spec (generation 3) has not been applied.',
    );
    expect(alert).toHaveTextContent(
      'Validation error: spec.ServiceSelector must contain a non empty MatchLabels or MatchExpressions',
    );
    expect(screen.queryByTestId('broker-app-reconciliation-pending')).not.toBeInTheDocument();
  });

  it('hides the running-previous-spec alert when boundSpec matches the generation', () => {
    const synced: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 4 },
      status: {
        ...brokerApp.status,
        observedGeneration: 4,
        boundSpec: { generation: 4, spec: brokerApp.spec },
      },
    };

    render(<BrokerAppOverviewTab obj={synced} />);

    expect(screen.queryByTestId('broker-app-running-previous-spec')).not.toBeInTheDocument();
  });

  it('hides the running-previous-spec alert when boundSpec is absent', () => {
    const neverBound: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 3 },
      status: { ...brokerApp.status, observedGeneration: 3 },
    };

    render(<BrokerAppOverviewTab obj={neverBound} />);

    expect(screen.queryByTestId('broker-app-running-previous-spec')).not.toBeInTheDocument();
  });

  it('shows only the reconciliation pending alert while the operator has not processed the edit', () => {
    const justSaved: BrokerAppCR = {
      ...brokerApp,
      metadata: { ...brokerApp.metadata, generation: 3 },
      status: {
        ...brokerApp.status,
        observedGeneration: 2,
        boundSpec: { generation: 2, spec: brokerApp.spec },
      },
    };

    render(<BrokerAppOverviewTab obj={justSaved} />);

    expect(screen.getByTestId('broker-app-reconciliation-pending')).toBeInTheDocument();
    expect(screen.queryByTestId('broker-app-running-previous-spec')).not.toBeInTheDocument();
  });

  it('renders without crashing when serviceSelector is missing from the CR', () => {
    const crWithoutSelector = {
      ...brokerApp,
      spec: { ...brokerApp.spec, serviceSelector: undefined },
    } as unknown as BrokerAppCR;

    render(<BrokerAppOverviewTab obj={crWithoutSelector} />);

    expect(screen.getByTestId('broker-app-overview-tab')).toBeInTheDocument();
    expect(screen.getByTestId('resource-labels-and-annotations')).toBeInTheDocument();
  });
});
