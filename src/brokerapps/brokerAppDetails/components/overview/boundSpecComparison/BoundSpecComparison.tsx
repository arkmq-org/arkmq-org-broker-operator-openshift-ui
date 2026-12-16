import type { FC } from 'react';
import {
  CodeBlock,
  CodeBlockCode,
  ExpandableSection,
  Grid,
  GridItem,
  Title,
} from '@patternfly/react-core';
import * as jsYaml from 'js-yaml';
import { useTranslation } from 'react-i18next';
import type { BrokerAppSpec } from '../../../../../k8s/types';

export interface BoundSpecComparisonProps {
  /** Spec the broker is running (status.boundSpec.spec). */
  boundSpec: BrokerAppSpec;
  /** Generation the bound spec was captured from. */
  boundGeneration: number;
  /** Current spec that has not been applied. */
  currentSpec: BrokerAppSpec;
  /** Current metadata.generation. */
  generation: number;
}

/** Collapsible side-by-side YAML of the running (bound) spec and the unapplied current spec. */
export const BoundSpecComparison: FC<BoundSpecComparisonProps> = ({
  boundSpec,
  boundGeneration,
  currentSpec,
  generation,
}) => {
  const { t } = useTranslation('plugin__arkmq-org-broker-operator-openshift-ui');

  return (
    <ExpandableSection
      toggleTextCollapsed={t('Compare running and current spec')}
      toggleTextExpanded={t('Hide spec comparison')}
      className="pf-v6-u-mt-sm"
      data-test="bound-spec-comparison"
    >
      {/* sortKeys keeps key order stable so both sides line up regardless of how the operator serialized them. */}
      <Grid hasGutter>
        <GridItem md={6}>
          <Title headingLevel="h4" className="pf-v6-u-mb-sm">
            {t('Running (generation {{generation}})', { generation: boundGeneration })}
          </Title>
          <CodeBlock data-test="bound-spec-yaml">
            <CodeBlockCode>{jsYaml.dump(boundSpec, { sortKeys: true })}</CodeBlockCode>
          </CodeBlock>
        </GridItem>
        <GridItem md={6}>
          <Title headingLevel="h4" className="pf-v6-u-mb-sm">
            {t('Current spec (generation {{generation}})', { generation })}
          </Title>
          <CodeBlock data-test="current-spec-yaml">
            <CodeBlockCode>{jsYaml.dump(currentSpec, { sortKeys: true })}</CodeBlockCode>
          </CodeBlock>
        </GridItem>
      </Grid>
    </ExpandableSection>
  );
};
