import { test, expect } from '@playwright/test';
import {
  kubectl,
  yarn,
  sleep,
  waitForCondition,
  waitForPod,
  waitForJob,
  createNamespace,
  deleteNamespace,
  applyYaml,
  secretExists,
  brokerServicePodName,
  CONTROL_PLANE_CERT_SECRET,
} from '../fixtures/k8s';

const TEST_NAMESPACE = 'cert-mgmt-e2e-test';
const SERVICE_NAME = 'test-messaging-service';
const APP_NAME = 'test-app';

test.describe('Certificate Management E2E', () => {
  test.beforeAll(() => {
    console.log('\n🧪 Starting Certificate Management E2E Tests\n');
  });

  test.afterAll(async () => {
    // Cleanup test namespace
    console.log('\n🧹 Cleaning up test namespace...');
    deleteNamespace(TEST_NAMESPACE);

    console.log('\n✅ E2E Tests Complete\n');
  });

  test('complete workflow: setup, deploy, and cleanup', async () => {
    test.setTimeout(3_600_000); // 60 minutes

    // The operator cert lives in the namespace where the operator pod runs
    const operatorNamespace =
      kubectl(
        `get pods -A -l app.kubernetes.io/name=arkmq-org-broker-operator -o jsonpath='{.items[0].metadata.namespace}'`,
        { ignoreError: true },
      ).replace(/^'|'$/g, '') || 'default';

    // Step 1: Setup PKI infrastructure
    console.log('\n📦 Step 1: Setting up PKI infrastructure...');
    const setupOutput = yarn('chain-of-trust setup', { timeout: 1_200_000 });
    expect(setupOutput).toContain('Chain of Trust Setup Complete');
    expect(setupOutput).toContain('ClusterIssuer: root-issuer');
    expect(setupOutput).toContain('ClusterIssuer: broker-ca-issuer');
    expect(setupOutput).toContain('Bundle: arkmq-org-broker-manager-ca');
    expect(setupOutput).toContain('Certificate: arkmq-org-broker-manager-cert');
    expect(setupOutput).toContain(`in ${operatorNamespace} namespace`);

    // Verify ClusterIssuers are ready
    const rootIssuer = kubectl(
      `get clusterissuer root-issuer -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'`,
    );
    expect(rootIssuer).toBe('True');

    const caIssuer = kubectl(
      `get clusterissuer broker-ca-issuer -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'`,
    );
    expect(caIssuer).toBe('True');

    // Verify operator certificate was created in the operator namespace
    console.log(`  ✓ Operator certificate created in ${operatorNamespace} namespace`);
    expect(secretExists('arkmq-org-broker-manager-cert', operatorNamespace)).toBe(true);

    // Step 2: Create test namespace
    console.log('\n📦 Step 2: Creating test namespace...');
    createNamespace(TEST_NAMESPACE);

    // Step 3: Create shared control-plane certificate for BrokerServices in this namespace
    console.log('\n📦 Step 3: Creating BrokerService control-plane certificate...');
    const serviceCertOutput = yarn(
      `chain-of-trust create-service-cert --namespace ${TEST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    expect(serviceCertOutput).toContain('BrokerService Certificate Created');
    expect(serviceCertOutput).toContain(CONTROL_PLANE_CERT_SECRET);

    // Verify certificates exist
    expect(secretExists('arkmq-org-broker-manager-ca', TEST_NAMESPACE)).toBe(true);
    expect(secretExists(CONTROL_PLANE_CERT_SECRET, TEST_NAMESPACE)).toBe(true);

    // Step 4: Deploy BrokerService
    console.log('\n📦 Step 4: Deploying BrokerService...');
    const brokerServiceYaml = `
apiVersion: broker.arkmq.org/v1beta2
kind: BrokerService
metadata:
  name: ${SERVICE_NAME}
  namespace: ${TEST_NAMESPACE}
  labels:
    forWorkQueue: "true"
spec:
  resources:
    limits:
      memory: "256Mi"
  env:
    - name: JAVA_ARGS_APPEND
      value: "-Dlog4j2.level=INFO"
`;
    applyYaml(brokerServiceYaml);

    // Check BrokerService status before waiting for pod
    console.log('\n⏳ Checking BrokerService status...');
    await sleep(10000); // Wait for operator to process
    const brokerStatus = kubectl(
      `get brokerservice ${SERVICE_NAME} -n ${TEST_NAMESPACE} -o jsonpath='{.status.conditions[?(@.type=="Valid")].message}'`,
    );
    if (brokerStatus && brokerStatus.includes('failed')) {
      throw new Error(`BrokerService validation failed: ${brokerStatus}`);
    }

    // Wait for broker pod to be running (longer timeout for CI image pulls)
    console.log('\n⏳ Waiting for broker pod to be ready...');
    await waitForPod(brokerServicePodName(SERVICE_NAME), TEST_NAMESPACE, 1_800_000);

    // Wait for BrokerService to be deployed
    console.log('\n⏳ Waiting for BrokerService to be deployed...');
    await waitForCondition(
      'brokerservice',
      SERVICE_NAME,
      TEST_NAMESPACE,
      'Deployed',
      'True',
      1_800_000,
    );

    // Step 5: Create BrokerApp certificates
    console.log('\n📦 Step 5: Creating BrokerApp certificate...');
    const appCertOutput = yarn(
      `chain-of-trust create-app-cert --name ${APP_NAME} --namespace ${TEST_NAMESPACE}`,
      { timeout: 1_200_000 },
    );
    expect(appCertOutput).toContain('BrokerApp Certificate Created');
    expect(appCertOutput).toContain(`${APP_NAME}-app-cert`);

    // Verify app certificate exists
    expect(secretExists(`${APP_NAME}-app-cert`, TEST_NAMESPACE)).toBe(true);

    // Step 6: Deploy BrokerApp
    console.log('\n📦 Step 6: Deploying BrokerApp...');
    const brokerAppYaml = `
apiVersion: broker.arkmq.org/v1beta2
kind: BrokerApp
metadata:
  name: ${APP_NAME}
  namespace: ${TEST_NAMESPACE}
spec:
  serviceSelector:
    matchLabels:
      forWorkQueue: "true"
  capabilities:
  - producerOf:
    - address: "APP.JOBS"
  - consumerOf:
    - address: "APP.JOBS"
`;
    applyYaml(brokerAppYaml);

    // Wait for BrokerApp to be valid
    console.log('\n⏳ Waiting for BrokerApp to be valid...');
    await waitForCondition('brokerapp', APP_NAME, TEST_NAMESPACE, 'Valid', 'True', 120000);

    // Wait for BrokerApp to be provisioned on the broker (acceptor + JAAS config active)
    console.log('\n⏳ Waiting for BrokerApp to be provisioned on the broker...');
    await waitForCondition('brokerapp', APP_NAME, TEST_NAMESPACE, 'Deployed', 'True', 900000);

    // Verify binding secret was created
    console.log('\n✓ Verifying app binding secret...');
    expect(secretExists(`${APP_NAME}-binding-secret`, TEST_NAMESPACE)).toBe(true);

    // Step 7: Verify broker is functional
    console.log('\n📦 Step 7: Verifying broker is active...');
    const brokerLogs = kubectl(`logs ${brokerServicePodName(SERVICE_NAME)} -n ${TEST_NAMESPACE}`, {
      timeout: 30000,
    });

    // Check for broker started message
    expect(brokerLogs).toContain('AMQ221007');
    console.log('  ✓ Broker is active (AMQ221007 found in logs)');

    // Step 8: Verify all expected secrets exist
    console.log('\n📦 Step 8: Verifying all certificates and secrets...');
    const secrets = kubectl(`get secrets -n ${TEST_NAMESPACE} -o json`);
    const secretsJson = JSON.parse(secrets) as {
      items: { metadata: { name: string } }[];
    };
    const secretNames = secretsJson.items.map((s) => s.metadata.name);

    expect(secretNames).toContain('arkmq-org-broker-manager-ca');
    // Operator cert is in the operator namespace
    expect(secretExists('arkmq-org-broker-manager-cert', operatorNamespace)).toBe(true);
    expect(secretNames).toContain(CONTROL_PLANE_CERT_SECRET);
    expect(secretNames).toContain(`${APP_NAME}-app-cert`);
    expect(secretNames).toContain(`${APP_NAME}-binding-secret`);

    // Verify binding secret has correct keys
    const bindingSecret = kubectl(
      `get secret ${APP_NAME}-binding-secret -n ${TEST_NAMESPACE} -o jsonpath='{.data}'`,
    );
    const bindingData = JSON.parse(bindingSecret);
    expect(bindingData).toHaveProperty('uri');
    expect(bindingData).toHaveProperty('host');
    expect(bindingData).toHaveProperty('port');

    // Operator round-trip pattern: binding-secret host/port are env vars expanded by sh -c before java runs.
    const amqpProducerCommand =
      'exec java -classpath /opt/amq/lib/*:/opt/amq/lib/extra/* org.apache.activemq.artemis.cli.Artemis producer --protocol=AMQP --url amqps://${BROKER_SERVICE_HOST}:${BROKER_SERVICE_PORT}\\?transport.trustStoreType=PEMCA\\&transport.trustStoreLocation=/app/tls/ca/ca.pem\\&transport.keyStoreType=PEMCFG\\&transport.keyStoreLocation=/app/tls/pem/tls.pemcfg --message-count 1 --destination queue://APP.JOBS';
    const amqpConsumerCommand =
      'exec java -classpath /opt/amq/lib/*:/opt/amq/lib/extra/* org.apache.activemq.artemis.cli.Artemis consumer --protocol=AMQP --url amqps://${BROKER_SERVICE_HOST}:${BROKER_SERVICE_PORT}\\?transport.trustStoreType=PEMCA\\&transport.trustStoreLocation=/app/tls/ca/ca.pem\\&transport.keyStoreType=PEMCFG\\&transport.keyStoreLocation=/app/tls/pem/tls.pemcfg --message-count 1 --destination queue://APP.JOBS --receive-timeout 30000';
    const bindingSecretEnv = `
        - name: BROKER_SERVICE_HOST
          valueFrom:
            secretKeyRef:
              name: ${APP_NAME}-binding-secret
              key: host
        - name: BROKER_SERVICE_PORT
          valueFrom:
            secretKeyRef:
              name: ${APP_NAME}-binding-secret
              key: port`;

    console.log('\n✅ All verifications passed!');

    // Step 9: Create client PEM configuration secret
    console.log('\n📦 Step 9: Creating client PEM configuration secret...');
    const pemCfgYaml = `
apiVersion: v1
kind: Secret
metadata:
  name: cert-pemcfg
  namespace: ${TEST_NAMESPACE}
type: Opaque
stringData:
  tls.pemcfg: |
    source.key=/app/tls/client/tls.key
    source.cert=/app/tls/client/tls.crt
  java.security: security.provider.6=de.dentrassi.crypto.pem.PemKeyStoreProvider
`;
    applyYaml(pemCfgYaml);

    // Step 10: Run producer job
    console.log('\n📦 Step 10: Running producer job...');
    kubectl(`delete job ${APP_NAME}-producer -n ${TEST_NAMESPACE} --ignore-not-found=true`);
    const producerJobYaml = `
apiVersion: batch/v1
kind: Job
metadata:
  name: ${APP_NAME}-producer
  namespace: ${TEST_NAMESPACE}
spec:
  backoffLimit: 2
  template:
    spec:
      activeDeadlineSeconds: 900
      restartPolicy: Never
      containers:
      - name: producer
        image: quay.io/arkmq-org/arkmq-org-broker-kubernetes:artemis.2.40.0
        command:
        - "/bin/sh"
        - "-c"
        - ${JSON.stringify(amqpProducerCommand)}
        env:
        - name: JDK_JAVA_OPTIONS
          value: "-Djava.security.properties=/app/tls/pem/java.security"
${bindingSecretEnv}
        volumeMounts:
        - name: trust
          mountPath: /app/tls/ca
        - name: cert
          mountPath: /app/tls/client
        - name: pem
          mountPath: /app/tls/pem
      volumes:
      - name: trust
        secret:
          secretName: arkmq-org-broker-manager-ca
      - name: cert
        secret:
          secretName: ${APP_NAME}-app-cert
      - name: pem
        secret:
          secretName: cert-pemcfg
`;
    applyYaml(producerJobYaml);

    console.log('\n⏳ Waiting for producer job to complete...');
    await waitForJob(`${APP_NAME}-producer`, TEST_NAMESPACE, 900000);
    console.log('  ✓ Producer sent message successfully');

    // Step 11: Run consumer job
    console.log('\n📦 Step 11: Running consumer job...');
    kubectl(`delete job ${APP_NAME}-consumer -n ${TEST_NAMESPACE} --ignore-not-found=true`);
    const consumerJobYaml = `
apiVersion: batch/v1
kind: Job
metadata:
  name: ${APP_NAME}-consumer
  namespace: ${TEST_NAMESPACE}
spec:
  backoffLimit: 2
  template:
    spec:
      activeDeadlineSeconds: 900
      restartPolicy: Never
      containers:
      - name: consumer
        image: quay.io/arkmq-org/arkmq-org-broker-kubernetes:artemis.2.40.0
        command:
        - "/bin/sh"
        - "-c"
        - ${JSON.stringify(amqpConsumerCommand)}
        env:
        - name: JDK_JAVA_OPTIONS
          value: "-Djava.security.properties=/app/tls/pem/java.security"
${bindingSecretEnv}
        volumeMounts:
        - name: trust
          mountPath: /app/tls/ca
        - name: cert
          mountPath: /app/tls/client
        - name: pem
          mountPath: /app/tls/pem
      volumes:
      - name: trust
        secret:
          secretName: arkmq-org-broker-manager-ca
      - name: cert
        secret:
          secretName: ${APP_NAME}-app-cert
      - name: pem
        secret:
          secretName: cert-pemcfg
`;
    applyYaml(consumerJobYaml);

    // Step 12: Verify message round-trip
    console.log('\n📦 Step 12: Waiting for consumer job to complete...');
    await waitForJob(`${APP_NAME}-consumer`, TEST_NAMESPACE, 900000);
    const consumerLogs = kubectl(`logs -l job-name=${APP_NAME}-consumer -n ${TEST_NAMESPACE}`, {
      ignoreError: true,
    });
    expect(consumerLogs).toContain('Consumed: 1 messages');
    console.log('  ✓ Message round-trip complete (producer sent, consumer received)');

    console.log('\n📊 Summary:');
    console.log('  ✓ PKI infrastructure setup');
    console.log(`  ✓ Operator certificate created in ${operatorNamespace} namespace`);
    console.log('  ✓ BrokerService certificate created');
    console.log('  ✓ BrokerApp certificate created');
    console.log('  ✓ BrokerService deployed (Deployed=True)');
    console.log('  ✓ BrokerApp deployed (Valid=True)');
    console.log('  ✓ Broker pod is active (AMQ221007)');
    console.log('  ✓ All required secrets exist');
    console.log('  ✓ Binding secret contains connection details');
    console.log('  ✓ Producer sent 1 message to APP.JOBS over mTLS');
    console.log('  ✓ Consumer received 1 message from APP.JOBS over mTLS');
  });

  test('cleanup removes all PKI resources', async () => {
    console.log('\n🧹 Testing cleanup functionality...');

    // Run cleanup
    const cleanupOutput = yarn('chain-of-trust cleanup', { timeout: 180000 });
    expect(cleanupOutput).toContain('Cleanup complete');

    // Wait a bit for resources to be deleted
    await sleep(10000);

    // Verify ClusterIssuers are deleted
    const rootIssuerExists = kubectl('get clusterissuer root-issuer', { ignoreError: true });
    expect(rootIssuerExists).toBe('');

    const caIssuerExists = kubectl('get clusterissuer broker-ca-issuer', { ignoreError: true });
    expect(caIssuerExists).toBe('');

    // Verify Bundle is deleted
    const bundleExists = kubectl('get bundle arkmq-org-broker-manager-ca -n cert-manager', {
      ignoreError: true,
    });
    expect(bundleExists).toBe('');

    console.log('\n✅ Cleanup verified successfully');
  });
});
