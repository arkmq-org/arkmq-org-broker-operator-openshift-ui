import type { FC } from 'react';
import { Alert, PageSection, Stack, StackItem, Title } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BrokerServiceModel } from '../../../../k8s/models';
import { K8sResourceConditionStatus, type BrokerAppCR } from '../../../../k8s/types';
import {
  isBrokerAppDraining,
  isReconciliationPending,
  isRunningPreviousSpec,
} from '../../../../shared-components/resourceList/getReadyConditionDisplay';
import { ConditionsTable } from '../../../../shared-components/resourceDetails/ConditionsTable';
import { ResourceLabelsAndAnnotations } from '../../../../shared-components/resourceDetails/ResourceLabelsAndAnnotations';
import { ConnectionInformationSection } from './connectionInformation/ConnectionInformationSection';
import { AddressesSection } from './addresses/AddressesSection';
import { BrokerAppMetrics } from './metrics/BrokerAppMetrics';
import { BoundSpecComparison } from './boundSpecComparison/BoundSpecComparison';

export interface BrokerAppOverviewTabProps {
  /** Watched BrokerApp CR passed through HorizontalNav. */
  obj?: BrokerAppCR;
}

/** Overview tab for BrokerApp details. */
export const BrokerAppOverviewTab: FC<BrokerAppOverviewTabProps> = ({ obj }) => {
  const { t } = useTranslation('plugin__arkmq-org-broker-operator-openshift-ui');

  const isDeleting = !!obj?.metadata?.deletionTimestamp;
  const validationError = obj?.status?.conditions?.find(
    (condition) =>
      condition.type === 'Valid' && condition.status === K8sResourceConditionStatus.False,
  )?.message;

  return (
    <PageSection data-test="broker-app-overview-tab">
      <Stack hasGutter>
        {obj && isBrokerAppDraining(obj) && (
          <StackItem>
            <Alert
              variant="info"
              isInline
              title={
                isDeleting
                  ? t('This app is being deleted')
                  : t('This app is being unbound from its service')
              }
              data-test="drain-in-progress-alert"
            >
              {t(
                'Message drain is in progress — the app will be removed once all pending messages are consumed.',
              )}
              {obj.status?.service && (
                <>
                  {' '}
                  <Link
                    to={`/k8s/ns/${obj.status.service.namespace}/${BrokerServiceModel.apiGroup ?? 'broker.arkmq.org'}~${BrokerServiceModel.apiVersion}~${BrokerServiceModel.kind}/${obj.status.service.name}`}
                  >
                    {t('View drain progress')}
                  </Link>
                </>
              )}
            </Alert>
          </StackItem>
        )}
        {obj && isReconciliationPending(obj) && (
          <StackItem>
            <Alert
              variant="info"
              isInline
              title={t('Reconciliation pending')}
              data-test="broker-app-reconciliation-pending"
            >
              {t(
                'The operator has not yet processed the latest changes (generation {{generation}}). Last reconciled generation: {{observedGeneration}}.',
                {
                  generation: obj.metadata?.generation,
                  observedGeneration: obj.status?.observedGeneration,
                },
              )}
            </Alert>
          </StackItem>
        )}
        {obj && isRunningPreviousSpec(obj) && (
          <StackItem>
            <Alert
              variant="warning"
              isInline
              title={t('Broker is running an earlier configuration')}
              data-test="broker-app-running-previous-spec"
            >
              {t(
                'The broker is running configuration from generation {{boundGeneration}}. The current spec (generation {{generation}}) has not been applied.',
                {
                  boundGeneration: obj.status?.boundSpec?.generation,
                  generation: obj.metadata?.generation,
                },
              )}
              {validationError && (
                <>
                  {' '}
                  {t('Validation error:')} {validationError}
                </>
              )}
              {obj.status?.boundSpec && obj.metadata?.generation !== undefined && (
                <BoundSpecComparison
                  boundSpec={obj.status.boundSpec.spec}
                  boundGeneration={obj.status.boundSpec.generation}
                  currentSpec={obj.spec}
                  generation={obj.metadata.generation}
                />
              )}
            </Alert>
          </StackItem>
        )}
        <StackItem>
          <Title headingLevel="h2" className="pf-v6-u-mb-md">
            {t('BrokerApp details')}
          </Title>
          {obj ? (
            <ResourceLabelsAndAnnotations
              resource={obj}
              selectorLabels={
                (obj.spec as Partial<BrokerAppCR['spec']> | undefined)?.serviceSelector?.matchLabels
              }
            />
          ) : null}
        </StackItem>
        <StackItem>
          <BrokerAppMetrics app={obj} />
        </StackItem>
        <StackItem>
          <ConnectionInformationSection service={obj?.status?.service} />
        </StackItem>
        {obj ? (
          <StackItem>
            <AddressesSection key={obj.metadata?.resourceVersion} brokerApp={obj} />
          </StackItem>
        ) : null}
        <StackItem>
          <ConditionsTable conditions={obj?.status?.conditions} />
        </StackItem>
      </Stack>
    </PageSection>
  );
};
