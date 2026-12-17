import type { FC } from 'react';
import {
  FormGroup,
  FormHelperText,
  FormSection,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  TextInput,
} from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import {
  useBrokerServiceFormState,
  useBrokerServiceFormDispatch,
} from '../../../reducers/brokerservice/reducer';
import {
  validateCpuQuantity,
  validateMemoryQuantity,
  validateMemoryValue,
} from '../../../validation/k8s';
import { MemoryInput } from './MemoryInput';

/**
 * "Infrastructure & Capacity" section of the BrokerService create and edit forms.
 * Lets administrators set the broker pod's CPU and memory requests and limits, which the
 * operator copies onto every broker pod, and optionally override the broker image.
 * The memory limit is required; the other quantities are optional and are removed from the CR
 * when cleared, so the cluster defaults apply. Format errors are shown per field, and the same rules in
 * validateBrokerServiceCR keep the submit button disabled.
 */
export const InfrastructureSection: FC = () => {
  const { t } = useTranslation('plugin__arkmq-org-broker-operator-openshift-ui');
  const { memoryValue, memoryUnit, cr } = useBrokerServiceFormState();
  const dispatch = useBrokerServiceFormDispatch();

  const cpuRequest = cr.spec?.resources?.requests?.cpu ?? '';
  const cpuLimit = cr.spec?.resources?.limits?.cpu ?? '';
  const memoryRequest = cr.spec?.resources?.requests?.memory ?? '';

  const cpuRequestError = validateCpuQuantity(cpuRequest) ?? undefined;
  const cpuLimitError = validateCpuQuantity(cpuLimit) ?? undefined;
  const memoryRequestError = validateMemoryQuantity(memoryRequest) ?? undefined;
  const memoryError = validateMemoryValue(memoryValue) ?? undefined;

  return (
    <FormSection title={t('Infrastructure & Capacity')}>
      <Grid hasGutter>
        <GridItem span={6}>
          <FormGroup label={t('CPU Request')} fieldId="broker-service-cpu-request">
            <TextInput
              id="broker-service-cpu-request"
              value={cpuRequest}
              onChange={(_e, val) => {
                dispatch({ type: 'SET_CPU_REQUEST', payload: val });
              }}
              placeholder={t('e.g., 250m')}
              validated={cpuRequestError ? 'error' : 'default'}
              data-test="broker-service-cpu-request"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem variant={cpuRequestError ? 'error' : 'default'}>
                  {cpuRequestError ?? ''}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
        </GridItem>

        <GridItem span={6}>
          <FormGroup label={t('CPU Limit')} fieldId="broker-service-cpu-limit">
            <TextInput
              id="broker-service-cpu-limit"
              value={cpuLimit}
              onChange={(_e, val) => {
                dispatch({ type: 'SET_CPU_LIMIT', payload: val });
              }}
              placeholder={t('e.g., 500m')}
              validated={cpuLimitError ? 'error' : 'default'}
              data-test="broker-service-cpu-limit"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem variant={cpuLimitError ? 'error' : 'default'}>
                  {cpuLimitError ?? ''}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
        </GridItem>

        <GridItem span={6}>
          <FormGroup label={t('Memory Request')} fieldId="broker-service-memory-request">
            <TextInput
              id="broker-service-memory-request"
              value={memoryRequest}
              onChange={(_e, val) => {
                dispatch({ type: 'SET_MEMORY_REQUEST', payload: val });
              }}
              placeholder={t('e.g., 256Mi')}
              validated={memoryRequestError ? 'error' : 'default'}
              data-test="broker-service-memory-request"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem variant={memoryRequestError ? 'error' : 'default'}>
                  {memoryRequestError ?? ''}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
        </GridItem>

        <GridItem span={6}>
          <FormGroup label={t('Memory Limit')} isRequired fieldId="broker-service-memory">
            <MemoryInput
              value={memoryValue}
              unit={memoryUnit}
              onValueChange={(val) => {
                dispatch({ type: 'SET_MEMORY_VALUE', payload: val });
              }}
              onUnitChange={(unit) => {
                dispatch({ type: 'SET_MEMORY_UNIT', payload: unit });
              }}
              error={memoryError}
            />
          </FormGroup>
        </GridItem>
      </Grid>

      <FormGroup label={t('Broker Image')} fieldId="broker-service-image">
        <TextInput
          id="broker-service-image"
          name="broker-service-image"
          type="text"
          value={cr.spec?.image ?? ''}
          onChange={(_event, val) => {
            dispatch({ type: 'SET_IMAGE', payload: val });
          }}
          data-test="broker-service-image-input"
        />
        <FormHelperText>
          <HelperText>
            <HelperTextItem>
              {t(
                'Optional. Overrides the default broker container image provided by the operator.',
              )}
            </HelperTextItem>
          </HelperText>
        </FormHelperText>
      </FormGroup>
    </FormSection>
  );
};
