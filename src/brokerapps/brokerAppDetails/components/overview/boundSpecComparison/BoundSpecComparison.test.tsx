import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BrokerAppSpec } from '../../../../../k8s/types';
import { BoundSpecComparison } from './BoundSpecComparison';

// Fills in {{placeholders}} so the generation numbers in the headings can be asserted.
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

const boundSpec: BrokerAppSpec = {
  serviceSelector: { matchLabels: { smoke1: 'true' } },
  addresses: [{ address: 'ui.test.orders' }],
};

const currentSpec: BrokerAppSpec = {
  serviceSelector: {},
  addresses: [{ address: 'ui.test.orders' }],
};

describe('BoundSpecComparison', () => {
  it('is collapsed by default', () => {
    render(
      <BoundSpecComparison
        boundSpec={boundSpec}
        boundGeneration={2}
        currentSpec={currentSpec}
        generation={3}
      />,
    );

    expect(screen.getByText('Compare running and current spec')).toBeInTheDocument();
    expect(screen.getByTestId('bound-spec-yaml')).not.toBeVisible();
  });

  it('shows both specs as YAML side by side when expanded', async () => {
    render(
      <BoundSpecComparison
        boundSpec={boundSpec}
        boundGeneration={2}
        currentSpec={currentSpec}
        generation={3}
      />,
    );

    await userEvent.click(screen.getByText('Compare running and current spec'));

    expect(screen.getByText('Hide spec comparison')).toBeInTheDocument();
    expect(screen.getByText('Running (generation 2)')).toBeInTheDocument();
    expect(screen.getByText('Current spec (generation 3)')).toBeInTheDocument();
    expect(screen.getByTestId('bound-spec-yaml')).toBeVisible();
    expect(screen.getByTestId('bound-spec-yaml')).toHaveTextContent("smoke1: 'true'");
    expect(screen.getByTestId('current-spec-yaml')).toHaveTextContent('serviceSelector: {}');
  });
});
