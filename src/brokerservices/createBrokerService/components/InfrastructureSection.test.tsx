import { render, screen, fireEvent } from '@testing-library/react';
import { InfrastructureSection } from './InfrastructureSection';

const mockDispatch = jest.fn();
const mockUseBrokerServiceFormState = jest.fn(() => ({
  memoryValue: '2',
  memoryUnit: 'Gi' as const,
  cr: { spec: {} },
}));

jest.mock('../../../reducers/brokerservice/reducer', () => ({
  useBrokerServiceFormState: () => mockUseBrokerServiceFormState(),
  useBrokerServiceFormDispatch: jest.fn(() => mockDispatch),
}));

jest.mock('./MemoryInput', () => ({
  MemoryInput: jest.fn(
    (props: {
      value: string;
      unit: string;
      onValueChange: (val: string) => void;
      onUnitChange: (unit: 'Mi' | 'Gi') => void;
      error?: string;
    }) => (
      <div data-test="mock-memory-input">
        <span data-test="memory-value">{props.value}</span>
        <span data-test="memory-unit">{props.unit}</span>
        {props.error && <span data-test="memory-error">{props.error}</span>}
        <button
          data-test="trigger-value-change"
          onClick={() => {
            props.onValueChange('4');
          }}
        />
        <button
          data-test="trigger-unit-change"
          onClick={() => {
            props.onUnitChange('Mi');
          }}
        />
      </div>
    ),
  ),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockUseBrokerServiceFormState.mockReturnValue({
    memoryValue: '2',
    memoryUnit: 'Gi',
    cr: { spec: {} },
  });
});

describe('InfrastructureSection', () => {
  it('renders the section title and all resource field labels', () => {
    render(<InfrastructureSection />);

    expect(screen.getByText('Infrastructure & Capacity')).toBeInTheDocument();
    expect(screen.getByText('Memory Limit')).toBeInTheDocument();
    expect(screen.getByText('Memory Request')).toBeInTheDocument();
    expect(screen.getByText('CPU Request')).toBeInTheDocument();
    expect(screen.getByText('CPU Limit')).toBeInTheDocument();
  });

  it('passes memoryValue and memoryUnit from state to MemoryInput', () => {
    render(<InfrastructureSection />);

    expect(screen.getByTestId('memory-value')).toHaveTextContent('2');
    expect(screen.getByTestId('memory-unit')).toHaveTextContent('Gi');
  });

  it('passes memory validation error to MemoryInput when value is invalid', () => {
    mockUseBrokerServiceFormState.mockReturnValue({
      memoryValue: '',
      memoryUnit: 'Gi',
      cr: { spec: {} },
    });

    render(<InfrastructureSection />);

    expect(screen.getByTestId('memory-error')).toHaveTextContent('Memory value is required');
  });

  it('dispatches SET_MEMORY_VALUE when onValueChange is called', () => {
    render(<InfrastructureSection />);

    fireEvent.click(screen.getByTestId('trigger-value-change'));

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'SET_MEMORY_VALUE',
      payload: '4',
    });
  });

  it('dispatches SET_MEMORY_UNIT when onUnitChange is called', () => {
    render(<InfrastructureSection />);

    fireEvent.click(screen.getByTestId('trigger-unit-change'));

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'SET_MEMORY_UNIT',
      payload: 'Mi',
    });
  });

  it('shows resource values from the CR in the optional fields', () => {
    mockUseBrokerServiceFormState.mockReturnValue({
      memoryValue: '2',
      memoryUnit: 'Gi',
      cr: {
        spec: {
          resources: {
            requests: { cpu: '250m', memory: '1Gi' },
            limits: { cpu: '1', memory: '2Gi' },
          },
        },
      },
    });

    render(<InfrastructureSection />);

    expect(screen.getByTestId('broker-service-cpu-request')).toHaveValue('250m');
    expect(screen.getByTestId('broker-service-cpu-limit')).toHaveValue('1');
    expect(screen.getByTestId('broker-service-memory-request')).toHaveValue('1Gi');
  });

  it.each([
    ['broker-service-cpu-request', 'SET_CPU_REQUEST', '500m'],
    ['broker-service-cpu-limit', 'SET_CPU_LIMIT', '2'],
    ['broker-service-memory-request', 'SET_MEMORY_REQUEST', '1Gi'],
  ])('typing in %s dispatches %s', (testId, type, value) => {
    render(<InfrastructureSection />);

    fireEvent.change(screen.getByTestId(testId), { target: { value } });

    expect(mockDispatch).toHaveBeenCalledWith({ type, payload: value });
  });

  it('shows a format error for an invalid CPU limit', () => {
    mockUseBrokerServiceFormState.mockReturnValue({
      memoryValue: '2',
      memoryUnit: 'Gi',
      cr: { spec: { resources: { limits: { cpu: '2Gi', memory: '2Gi' } } } },
    });

    render(<InfrastructureSection />);

    expect(screen.getByText(/Invalid CPU quantity/)).toBeInTheDocument();
  });
});
