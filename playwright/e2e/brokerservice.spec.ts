import { test, expect, type Page } from '@playwright/test';
import { login } from '../fixtures/auth';
import {
  kubectl,
  yarn,
  createNamespace,
  deleteNamespace,
  getResource,
  waitForCondition,
  applyYaml,
} from '../fixtures/k8s';

const username = 'kubeadmin';
const password = process.env.KUBEADMIN_PASSWORD || 'kubeadmin';

const BROKERSERVICE_API = 'broker.arkmq.org/v1beta2';
const TEST_NAMESPACE = 'broker-service-e2e';
const SERVICE_NAME = 'test-broker';

const BROKERSERVICE_LIST_PATH = (namespace: string) =>
  `/k8s/ns/${namespace}/broker.arkmq.org~v1beta2~BrokerService`;

async function gotoBrokerServiceList(page: Page, namespace: string) {
  await page.goto(BROKERSERVICE_LIST_PATH(namespace), { waitUntil: 'load' });
  await page.waitForURL(`**${BROKERSERVICE_LIST_PATH(namespace)}**`, { timeout: 30000 });
  await expect(page.getByRole('link', { name: 'Create BrokerService' })).toBeVisible({
    timeout: 30000,
  });
}

function brokerServiceYaml(
  name: string,
  namespace: string,
  labels?: Record<string, string>,
  env?: { name: string; value: string }[],
) {
  const labelLines = labels
    ? Object.entries(labels).map(([key, value]) => `    ${key}: "${value}"`)
    : [];
  const envLines = env
    ? env.flatMap(({ name: envName, value }) => [`  - name: ${envName}`, `    value: "${value}"`])
    : [];
  return [
    `apiVersion: ${BROKERSERVICE_API}`,
    'kind: BrokerService',
    'metadata:',
    `  name: ${name}`,
    `  namespace: ${namespace}`,
    ...(labelLines.length > 0 ? ['  labels:', ...labelLines] : []),
    'spec:',
    '  resources:',
    '    limits:',
    '      memory: 2Gi',
    ...(envLines.length > 0 ? ['  env:', ...envLines] : []),
  ].join('\n');
}

test.describe('BrokerService Creation Form', () => {
  test.beforeAll(() => {
    yarn('chain-of-trust setup', { timeout: 1_200_000 });

    createNamespace(TEST_NAMESPACE);
    yarn(
      `chain-of-trust create-service-cert --name ${SERVICE_NAME} --namespace ${TEST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    yarn(
      `chain-of-trust create-service-cert --name yaml-test-broker --namespace ${TEST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    yarn(`chain-of-trust create-service-cert --name labeled-broker --namespace ${TEST_NAMESPACE}`, {
      timeout: 1_200_000,
    });
    yarn(
      `chain-of-trust create-service-cert --name copied-labels-broker --namespace ${TEST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    console.log('\nStarting BrokerService Creation Form tests\n');
  });

  test.afterAll(() => {
    kubectl(`delete brokerservice --all -n ${TEST_NAMESPACE}`, { ignoreError: true });
    deleteNamespace(TEST_NAMESPACE);
    console.log('\nCleanup complete\n');
  });

  test.afterEach(() => {
    kubectl(`delete brokerservice --all -n ${TEST_NAMESPACE}`, { ignoreError: true });
  });

  // ── Test 1: Create service with valid inputs → verify success ──────────────

  test('create service with valid inputs and verify success', async ({ page }) => {
    await login(page, username, password);

    await page.goto(`/k8s/ns/${TEST_NAMESPACE}/brokerservices/~new`, {
      waitUntil: 'load',
    });
    await page.waitForLoadState('domcontentloaded');

    await expect(page.locator('h1', { hasText: 'Create BrokerService' })).toBeVisible({
      timeout: 30000,
    });

    // Verify Form View is selected by default
    console.log('  Verifying Form View is selected by default...');
    await expect(page.locator('[data-test="form-view-input"]')).toBeChecked();

    // Fill in name
    await page.locator('[data-test="broker-service-name-input"]').fill(SERVICE_NAME);

    // Verify namespace is pre-filled and read-only
    console.log(`  Verifying namespace ${TEST_NAMESPACE} is pre-filled and read-only...`);
    const namespaceInput = page.locator('[data-test="broker-service-namespace-input"]');
    await expect(namespaceInput).toHaveValue(TEST_NAMESPACE);
    await expect(namespaceInput).toBeDisabled();

    // Click Create
    await page.locator('[data-test="create-broker-service-button"]').click();

    // Wait for navigation (form submits and navigates back)
    console.log('  Waiting for form submission and navigation...');
    await page.waitForURL(/(?!.*~new)/, { timeout: 30000 });

    console.log('  Waiting for BrokerService to be valid...');
    await waitForCondition('brokerservice', SERVICE_NAME, TEST_NAMESPACE, 'Valid', 'True', 120000);

    // Verify the resource spec matches what was submitted via form
    console.log('  Verifying resource spec matches form input...');
    const resource = getResource('brokerservice', SERVICE_NAME, TEST_NAMESPACE);
    expect(resource).toBeDefined();

    const spec = resource.spec as { resources?: { limits?: { memory?: string } } };
    expect(spec.resources?.limits?.memory).toBe('2Gi');

    const metadata = resource.metadata as { name: string; namespace: string };
    expect(metadata.name).toBe(SERVICE_NAME);
    expect(metadata.namespace).toBe(TEST_NAMESPACE);

    console.log(`\n✓ BrokerService ${SERVICE_NAME} created via form with memory=2Gi`);
  });

  // ── Test 2: Create service via YAML → verify it matches form-created resource ──

  test('create service via YAML and verify resource matches expected spec', async ({ page }) => {
    await login(page, username, password);

    await page.goto(`/k8s/ns/${TEST_NAMESPACE}/brokerservices/~new`, {
      waitUntil: 'load',
    });
    await page.waitForLoadState('domcontentloaded');

    await expect(page.locator('h1', { hasText: 'Create BrokerService' })).toBeVisible({
      timeout: 30000,
    });

    // Switch to YAML view
    console.log('  Switching to YAML view...');
    await page.locator('[data-test="yaml-view-input"]').click();
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });

    const yamlServiceName = 'yaml-test-broker';
    const yamlContent = [
      `apiVersion: ${BROKERSERVICE_API}`,
      'kind: BrokerService',
      'metadata:',
      `  name: ${yamlServiceName}`,
      `  namespace: ${TEST_NAMESPACE}`,
      '  labels:',
      '    env: test',
      'spec:',
      '  resources:',
      '    limits:',
      '      memory: 512Mi',
    ].join('\n');

    // Use Monaco's API to set content reliably
    await page.evaluate((yaml) => {
      const editor = (window as unknown as Record<string, unknown>).monaco as
        | { editor: { getEditors: () => { setValue: (v: string) => void }[] } }
        | undefined;
      if (editor) {
        const editors = editor.editor.getEditors();
        if (editors.length > 0) {
          editors[0].setValue(yaml);
        }
      }
    }, yamlContent);

    // Give the onChange handler time to process
    await page.waitForTimeout(1000);

    // Click the editor's built-in Create button
    console.log('  Submitting via YAML editor Create button...');
    await page.locator('[data-test="save-changes"]').click();
    await page.waitForURL(/(?!.*~new)/, { timeout: 30000 });

    console.log('  Waiting for BrokerService to be valid...');
    await waitForCondition(
      'brokerservice',
      yamlServiceName,
      TEST_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    // Verify the resource spec matches the YAML we provided
    console.log('  Verifying resource spec matches YAML input...');
    const resource = getResource('brokerservice', yamlServiceName, TEST_NAMESPACE);
    expect(resource).toBeDefined();

    const metadata = resource.metadata as {
      name: string;
      namespace: string;
      labels?: Record<string, string>;
    };
    expect(metadata.name).toBe(yamlServiceName);
    expect(metadata.namespace).toBe(TEST_NAMESPACE);
    expect(metadata.labels?.env).toBe('test');

    const spec = resource.spec as { resources?: { limits?: { memory?: string } } };
    expect(spec.resources?.limits?.memory).toBe('512Mi');

    console.log(`\n✓ BrokerService ${yamlServiceName} created via YAML with memory=512Mi`);
  });

  // ── Test 3: Create service with environment variables → verify spec.env on cluster ──

  test('create service with environment variables and verify spec.env on cluster', async ({
    page,
  }) => {
    await login(page, username, password);

    await page.goto(`/k8s/ns/${TEST_NAMESPACE}/brokerservices/~new`, {
      waitUntil: 'load',
    });
    await page.waitForLoadState('domcontentloaded');

    await expect(page.locator('h1', { hasText: 'Create BrokerService' })).toBeVisible({
      timeout: 30000,
    });

    await page.locator('[data-test="broker-service-name-input"]').fill(SERVICE_NAME);

    console.log('  Adding two environment variables via Runtime Configuration...');
    await page.locator('[data-test="add-env-var-button"]').click();
    await page.locator('[data-test="env-var-name-input-0"]').fill('BROKER_MAX_CONNECTIONS');
    await page.locator('[data-test="env-var-value-input-0"]').fill('1000');

    await page.locator('[data-test="add-env-var-button"]').click();
    await page.locator('[data-test="env-var-name-input-1"]').fill('BROKER_LOG_LEVEL');
    await page.locator('[data-test="env-var-value-input-1"]').fill('debug');

    await page.locator('[data-test="create-broker-service-button"]').click();
    await page.waitForURL(/(?!.*~new)/, { timeout: 30000 });

    console.log('  Waiting for BrokerService to be valid...');
    await waitForCondition('brokerservice', SERVICE_NAME, TEST_NAMESPACE, 'Valid', 'True', 120000);

    console.log('  Verifying spec.env matches form input...');
    const resource = getResource('brokerservice', SERVICE_NAME, TEST_NAMESPACE);
    const spec = resource.spec as { env?: { name: string; value: string }[] };
    expect(spec.env).toEqual([
      { name: 'BROKER_MAX_CONNECTIONS', value: '1000' },
      { name: 'BROKER_LOG_LEVEL', value: 'debug' },
    ]);

    console.log(`\n✓ BrokerService ${SERVICE_NAME} created with 2 environment variables`);
  });

  // ── Test 4: Copy labels from an existing service → verify labels on cluster ──

  test('copy labels from existing service and verify labels on cluster', async ({ page }) => {
    // existing = service we copy labels from; new = service created with those labels
    const existingServiceName = 'labeled-broker';
    const newServiceName = 'copied-labels-broker';

    console.log('  Seeding existing BrokerService with known labels...');
    applyYaml(
      brokerServiceYaml(existingServiceName, TEST_NAMESPACE, {
        tier: 'production',
        forWorkQueue: 'true',
      }),
    );
    await waitForCondition(
      'brokerservice',
      existingServiceName,
      TEST_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);

    await page.goto(`/k8s/ns/${TEST_NAMESPACE}/brokerservices/~new`, {
      waitUntil: 'load',
    });
    await page.waitForLoadState('domcontentloaded');

    await expect(page.locator('h1', { hasText: 'Create BrokerService' })).toBeVisible({
      timeout: 30000,
    });

    await page.locator('[data-test="broker-service-name-input"]').fill(newServiceName);

    console.log('  Opening copy-labels modal and selecting the existing service...');
    await page.locator('[data-test="copy-labels-from-service-link"]').click();
    await expect(page.locator('[data-test="copy-labels-from-service-modal"]')).toBeVisible({
      timeout: 15000,
    });
    await expect(
      page.locator(`[data-test="copy-labels-service-card-${existingServiceName}"]`),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('tier=production')).toBeVisible();
    await expect(page.getByText('forWorkQueue=true')).toBeVisible();

    await page.getByRole('button', { name: existingServiceName }).click();
    await expect(page.locator('[data-test="copy-labels-from-service-modal"]')).toHaveCount(0);

    const keyInputs = page.getByLabel('Label key');
    const valueInputs = page.getByLabel('Label value');
    await expect(keyInputs).toHaveCount(2);
    const copiedLabels = Object.fromEntries(
      await Promise.all(
        (await keyInputs.all()).map(async (keyInput, index) => {
          const key = await keyInput.inputValue();
          const value = await valueInputs.nth(index).inputValue();
          return [key, value] as const;
        }),
      ),
    );
    expect(copiedLabels).toEqual({
      tier: 'production',
      forWorkQueue: 'true',
    });

    await page.locator('[data-test="create-broker-service-button"]').click();
    await page.waitForURL(/(?!.*~new)/, { timeout: 30000 });

    console.log('  Waiting for new BrokerService to be valid...');
    await waitForCondition(
      'brokerservice',
      newServiceName,
      TEST_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    console.log('  Verifying metadata.labels on the created BrokerService...');
    const resource = getResource('brokerservice', newServiceName, TEST_NAMESPACE);
    const metadata = resource.metadata as { labels?: Record<string, string> };
    expect(metadata.labels).toEqual({
      tier: 'production',
      forWorkQueue: 'true',
    });

    console.log(
      `\n✓ BrokerService ${newServiceName} created with labels copied from ${existingServiceName}`,
    );
  });
});

test.describe('BrokerService List Page', () => {
  const LIST_NAMESPACE = 'broker-service-list-e2e';
  const LIST_SERVICE_NAME = 'list-test-broker';

  test.beforeAll(() => {
    createNamespace(LIST_NAMESPACE);
    yarn(
      `chain-of-trust create-service-cert --name ${LIST_SERVICE_NAME} --namespace ${LIST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    console.log('\nStarting BrokerService List Page tests\n');
  });

  test.afterAll(() => {
    kubectl(`delete brokerservice --all -n ${LIST_NAMESPACE}`, { ignoreError: true });
    deleteNamespace(LIST_NAMESPACE);
    console.log('\nList page cleanup complete\n');
  });

  test.afterEach(() => {
    kubectl(`delete brokerservice --all -n ${LIST_NAMESPACE}`, { ignoreError: true });
  });

  test('loads custom BrokerService list page', async ({ page }) => {
    await login(page, username, password);
    await gotoBrokerServiceList(page, LIST_NAMESPACE);

    await expect(page.getByText('No BrokerServices found')).toBeVisible();
  });

  test('displays BrokerService created on cluster in list', async ({ page }) => {
    applyYaml(brokerServiceYaml(LIST_SERVICE_NAME, LIST_NAMESPACE, { tier: 'e2e' }));
    await waitForCondition(
      'brokerservice',
      LIST_SERVICE_NAME,
      LIST_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await gotoBrokerServiceList(page, LIST_NAMESPACE);

    await expect(
      page.locator(`[data-test="broker-service-link-${LIST_NAMESPACE}-${LIST_SERVICE_NAME}"]`),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      page.locator(`[data-test="broker-service-status-${LIST_NAMESPACE}-${LIST_SERVICE_NAME}"]`),
    ).toBeVisible();
  });

  test('navigates to details when name link is clicked', async ({ page }) => {
    applyYaml(brokerServiceYaml(LIST_SERVICE_NAME, LIST_NAMESPACE));
    await waitForCondition(
      'brokerservice',
      LIST_SERVICE_NAME,
      LIST_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await gotoBrokerServiceList(page, LIST_NAMESPACE);

    await page
      .locator(`[data-test="broker-service-link-${LIST_NAMESPACE}-${LIST_SERVICE_NAME}"]`)
      .click();
    await page.waitForURL(
      new RegExp(`/k8s/ns/${LIST_NAMESPACE}/.*${LIST_SERVICE_NAME}(?!.*~new)`),
      { timeout: 30000 },
    );
    await expect(page.locator('h1')).toContainText(LIST_SERVICE_NAME);
  });
});

test.describe('BrokerService List Memory Usage', () => {
  const METRICS_NAMESPACE = 'broker-service-list-memory-e2e';
  const NO_POD_SERVICE_NAME = 'list-memory-nopod';

  test.beforeAll(() => {
    createNamespace(METRICS_NAMESPACE);
    yarn(
      `chain-of-trust create-service-cert --name ${NO_POD_SERVICE_NAME} --namespace ${METRICS_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    console.log('\nStarting BrokerService List Memory Usage tests\n');
  });

  test.afterAll(() => {
    kubectl(`delete brokerservice --all -n ${METRICS_NAMESPACE}`, { ignoreError: true });
    deleteNamespace(METRICS_NAMESPACE);
    console.log('\nList Memory Usage cleanup complete\n');
  });

  test('shows N/A in Memory Usage when BrokerService has no running pods', async ({ page }) => {
    applyYaml(brokerServiceYaml(NO_POD_SERVICE_NAME, METRICS_NAMESPACE));
    await waitForCondition(
      'brokerservice',
      NO_POD_SERVICE_NAME,
      METRICS_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    const podPhase = kubectl(
      `get pod ${NO_POD_SERVICE_NAME}-ss-0 -n ${METRICS_NAMESPACE} -o jsonpath='{.status.phase}'`,
      { ignoreError: true },
    );
    expect(podPhase).not.toBe('Running');

    await login(page, username, password);
    await gotoBrokerServiceList(page, METRICS_NAMESPACE);

    await expect(page.getByRole('columnheader', { name: 'Memory Usage' })).toBeVisible({
      timeout: 30000,
    });

    const memoryCell = page.locator(
      `[data-test="broker-service-memory-${METRICS_NAMESPACE}-${NO_POD_SERVICE_NAME}"]`,
    );
    await expect(memoryCell).toHaveAttribute('data-test-memory', 'na', { timeout: 60000 });
    await expect(memoryCell).toHaveText('N/A');
  });
});

test.describe('BrokerService Details Page', () => {
  const DETAILS_NAMESPACE = 'broker-service-details-e2e';
  const DETAILS_SERVICE_NAME = 'details-test-broker';

  async function openBrokerServiceDetailsFromList(page: Page) {
    await gotoBrokerServiceList(page, DETAILS_NAMESPACE);
    await page
      .locator(`[data-test="broker-service-link-${DETAILS_NAMESPACE}-${DETAILS_SERVICE_NAME}"]`)
      .click();
    await page.waitForURL(
      new RegExp(`/k8s/ns/${DETAILS_NAMESPACE}/.*${DETAILS_SERVICE_NAME}(?!.*~new)`),
      { timeout: 30000 },
    );
    await expect(page.locator('[data-test="broker-service-details-title"]')).toContainText(
      DETAILS_SERVICE_NAME,
    );
    await expect(page.locator('[data-test="resource-details-favorite-button"]')).toBeVisible();
    await expect(
      page.locator(
        `[data-test="broker-service-details-actions-${DETAILS_NAMESPACE}-${DETAILS_SERVICE_NAME}"]`,
      ),
    ).toBeVisible();
  }

  test.beforeAll(() => {
    createNamespace(DETAILS_NAMESPACE);
    yarn(
      `chain-of-trust create-service-cert --name ${DETAILS_SERVICE_NAME} --namespace ${DETAILS_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    console.log('\nStarting BrokerService Details Page tests\n');
  });

  test.afterAll(() => {
    kubectl(`delete brokerservice --all -n ${DETAILS_NAMESPACE}`, { ignoreError: true });
    deleteNamespace(DETAILS_NAMESPACE);
    console.log('\nDetails page cleanup complete\n');
  });

  test.afterEach(() => {
    kubectl(`delete brokerservice --all -n ${DETAILS_NAMESPACE}`, { ignoreError: true });
  });

  test('navigates from list to Overview and displays labels from cluster', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(DETAILS_SERVICE_NAME, DETAILS_NAMESPACE, {
        tier: 'e2e',
        app: 'messaging',
      }),
    );
    await waitForCondition(
      'brokerservice',
      DETAILS_SERVICE_NAME,
      DETAILS_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await openBrokerServiceDetailsFromList(page);

    await expect(page.locator('[data-test="broker-service-details-breadcrumb"]')).toBeVisible();
    await expect(
      page.locator(
        `[data-test="broker-service-details-status-${DETAILS_NAMESPACE}-${DETAILS_SERVICE_NAME}"]`,
      ),
    ).toBeVisible();
    await expect(page.locator('[data-test="broker-service-overview-tab"]')).toBeVisible();

    // Labels come from the cluster CR — worth checking once in E2E.
    await expect(page.locator('[data-test="resource-labels-and-annotations"]')).toBeVisible();
    await expect(page.getByText('tier=e2e')).toBeVisible();
    await expect(page.getByText('app=messaging')).toBeVisible();
  });

  test('switches between details tabs', async ({ page }) => {
    applyYaml(brokerServiceYaml(DETAILS_SERVICE_NAME, DETAILS_NAMESPACE));
    await waitForCondition(
      'brokerservice',
      DETAILS_SERVICE_NAME,
      DETAILS_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await openBrokerServiceDetailsFromList(page);

    await expect(page.locator('[data-test="broker-service-overview-tab"]')).toBeVisible();

    await page.getByRole('tab', { name: 'YAML' }).click();
    await expect(page.locator('[data-test="broker-service-yaml-tab"]')).toBeVisible();

    await page.getByRole('tab', { name: 'Resources' }).click();
    await expect(page.locator('[data-test="broker-service-resources-tab"]')).toBeVisible();

    await page.getByRole('tab', { name: 'Overview' }).click();
    await expect(page.locator('[data-test="broker-service-overview-tab"]')).toBeVisible();
  });
});

test.describe('BrokerService Edit Page', () => {
  const EDIT_NAMESPACE = 'broker-service-edit-e2e';
  const EDIT_SERVICE_NAME = 'edit-test-broker';

  const detailsPath = `/k8s/ns/${EDIT_NAMESPACE}/broker.arkmq.org~v1beta2~BrokerService/${EDIT_SERVICE_NAME}`;
  const editPath = `${detailsPath}/edit?returnUrl=${encodeURIComponent(detailsPath)}`;

  async function openEditPageFromDetailsActions(page: Page) {
    await gotoBrokerServiceList(page, EDIT_NAMESPACE);
    await page
      .locator(`[data-test="broker-service-link-${EDIT_NAMESPACE}-${EDIT_SERVICE_NAME}"]`)
      .click();
    await page.waitForURL(
      new RegExp(`/k8s/ns/${EDIT_NAMESPACE}/.*${EDIT_SERVICE_NAME}(?!.*~new)`),
      {
        timeout: 30000,
      },
    );

    await page
      .locator(
        `[data-test="broker-service-details-actions-${EDIT_NAMESPACE}-${EDIT_SERVICE_NAME}"]`,
      )
      .click();
    await page.getByRole('menuitem', { name: 'Edit BrokerService' }).click();
    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}/edit`), { timeout: 30000 });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible();
  }

  test.beforeAll(() => {
    createNamespace(EDIT_NAMESPACE);
    yarn(
      `chain-of-trust create-service-cert --name ${EDIT_SERVICE_NAME} --namespace ${EDIT_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    console.log('\nStarting BrokerService Edit Page tests\n');
  });

  test.afterAll(() => {
    kubectl(`delete brokerservice --all -n ${EDIT_NAMESPACE}`, { ignoreError: true });
    deleteNamespace(EDIT_NAMESPACE);
    console.log('\nEdit page cleanup complete\n');
  });

  test.afterEach(() => {
    kubectl(`delete brokerservice --all -n ${EDIT_NAMESPACE}`, { ignoreError: true });
  });

  test('navigates to edit from details actions and shows read-only identity fields', async ({
    page,
  }) => {
    applyYaml(brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, { tier: 'e2e' }));
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await openEditPageFromDetailsActions(page);

    await expect(page.locator('[data-test="broker-service-name-input"]')).toHaveValue(
      EDIT_SERVICE_NAME,
    );
    await expect(page.locator('[data-test="broker-service-name-input"]')).toBeDisabled();
    await expect(page.locator('[data-test="broker-service-namespace-input"]')).toHaveValue(
      EDIT_NAMESPACE,
    );
    await expect(page.locator('[data-test="broker-service-namespace-input"]')).toBeDisabled();
    await expect(page.locator('[data-test="memory-value-input"]')).toHaveValue('2');
    await expect(page.locator('[data-test="save-broker-service-button"]')).toBeVisible();
    await expect(page.locator('[data-test="reload-broker-service-button"]')).toBeVisible();
    await expect(page.locator('[data-test="cancel-broker-service-button"]')).toBeVisible();
  });

  test('saves memory changes to the cluster and returns to details', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, {
        'app.kubernetes.io/instance': EDIT_SERVICE_NAME,
      }),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    const memoryInput = page.locator('[data-test="memory-value-input"]');
    await memoryInput.fill('4');
    await page.locator('[data-test="save-broker-service-button"]').click();

    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}(?!.*/edit)`), { timeout: 30000 });

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as { resources?: { limits?: { memory?: string } } };
    expect(spec.resources?.limits?.memory).toBe('4Gi');
  });

  test('saves CPU and memory requests and CPU limit to the cluster', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, {
        'app.kubernetes.io/instance': EDIT_SERVICE_NAME,
      }),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    await page.locator('[data-test="broker-service-cpu-request"]').fill('250m');
    await page.locator('[data-test="broker-service-cpu-limit"]').fill('1');
    await page.locator('[data-test="broker-service-memory-request"]').fill('1Gi');
    await page.locator('[data-test="save-broker-service-button"]').click();

    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}(?!.*/edit)`), { timeout: 30000 });

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as {
      resources?: {
        requests?: { cpu?: string; memory?: string };
        limits?: { cpu?: string; memory?: string };
      };
    };
    expect(spec.resources?.requests?.cpu).toBe('250m');
    expect(spec.resources?.requests?.memory).toBe('1Gi');
    expect(spec.resources?.limits?.cpu).toBe('1');
    expect(spec.resources?.limits?.memory).toBe('2Gi');
  });

  test('reload discards unsaved memory edits and restores cluster values', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, {
        'app.kubernetes.io/instance': EDIT_SERVICE_NAME,
      }),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    const memoryInput = page.locator('[data-test="memory-value-input"]');
    await memoryInput.fill('8');
    await expect(memoryInput).toHaveValue('8');

    await page.locator('[data-test="reload-broker-service-button"]').click();
    await page.locator('[data-test="confirm-reload-btn"]').click();

    await expect(memoryInput).toHaveValue('2', { timeout: 30000 });

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as { resources?: { limits?: { memory?: string } } };
    expect(spec.resources?.limits?.memory).toBe('2Gi');
  });

  test('cancel with unsaved changes returns to details via returnUrl', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, {
        'app.kubernetes.io/instance': EDIT_SERVICE_NAME,
      }),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    await page.locator('[data-test="memory-value-input"]').fill('6');
    await page.locator('[data-test="cancel-broker-service-button"]').click();
    await page.locator('[data-test="confirm-cancel-btn"]').click();

    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}(?!.*/edit)`), { timeout: 30000 });
    await expect(page.locator('[data-test="broker-service-details-title"]')).toContainText(
      EDIT_SERVICE_NAME,
    );

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as { resources?: { limits?: { memory?: string } } };
    expect(spec.resources?.limits?.memory).toBe('2Gi');
  });

  test('loads existing environment variables from the cluster into the form', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(
        EDIT_SERVICE_NAME,
        EDIT_NAMESPACE,
        { 'app.kubernetes.io/instance': EDIT_SERVICE_NAME },
        [{ name: 'BROKER_MAX_CONNECTIONS', value: '500' }],
      ),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    await expect(page.locator('[data-test="env-var-name-input-0"]')).toHaveValue(
      'BROKER_MAX_CONNECTIONS',
    );
    await expect(page.locator('[data-test="env-var-value-input-0"]')).toHaveValue('500');
  });

  test('adds an environment variable and saves it to the cluster', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(EDIT_SERVICE_NAME, EDIT_NAMESPACE, {
        'app.kubernetes.io/instance': EDIT_SERVICE_NAME,
      }),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    await page.locator('[data-test="add-env-var-button"]').click();
    await page.locator('[data-test="env-var-name-input-0"]').fill('BROKER_MAX_CONNECTIONS');
    await page.locator('[data-test="env-var-value-input-0"]').fill('1000');

    await page.locator('[data-test="save-broker-service-button"]').click();
    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}(?!.*/edit)`), { timeout: 30000 });

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as { env?: { name: string; value: string }[] };
    expect(spec.env).toEqual([{ name: 'BROKER_MAX_CONNECTIONS', value: '1000' }]);
  });

  test('removes an environment variable and saves the change to the cluster', async ({ page }) => {
    applyYaml(
      brokerServiceYaml(
        EDIT_SERVICE_NAME,
        EDIT_NAMESPACE,
        { 'app.kubernetes.io/instance': EDIT_SERVICE_NAME },
        [{ name: 'BROKER_MAX_CONNECTIONS', value: '500' }],
      ),
    );
    await waitForCondition(
      'brokerservice',
      EDIT_SERVICE_NAME,
      EDIT_NAMESPACE,
      'Valid',
      'True',
      120000,
    );

    await login(page, username, password);
    await page.goto(editPath, { waitUntil: 'load' });
    await expect(page.locator('[data-test="edit-brokerservice-title"]')).toBeVisible({
      timeout: 30000,
    });

    await expect(page.locator('[data-test="env-var-name-input-0"]')).toHaveValue(
      'BROKER_MAX_CONNECTIONS',
    );

    await page.locator('[data-test="remove-env-var-0"]').click();
    await expect(page.locator('[data-test="env-var-name-input-0"]')).not.toBeVisible();

    await page.locator('[data-test="save-broker-service-button"]').click();
    await page.waitForURL(new RegExp(`${EDIT_SERVICE_NAME}(?!.*/edit)`), { timeout: 30000 });

    const resource = getResource('brokerservice', EDIT_SERVICE_NAME, EDIT_NAMESPACE);
    const spec = resource.spec as { env?: { name: string; value: string }[] };
    expect(spec.env).toBeUndefined();
  });
});
