import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { EncryptedVault } from '../vault';
import { createAnonymizationSession } from '../anonymizer';
import { assertDmzPolicy } from '../aiProviders';
import { parseKubeconfigYaml, createCloudAutodiscoveryContext } from '../kubeClient';
import { parseManifestsYaml, buildTopologyAndValidate } from '../topology';
import { runDiagnosticScan } from '../analyzers';
import { RemoteCacheManager } from '../remoteCache';
import { TamperEvidentAuditLog } from '../auditLog';
import { handleMcpJsonRpc, MCP_TOOLS, MCP_RESOURCES, MCP_PROMPTS } from '../../mcp/mcpServer';
import { DEFAULT_AI_CONFIGURATION, AIConfiguration } from '../../../src/types/aiConfig';
import { CORE_ANALYZERS } from '../../../src/types/analyzer';

describe('Technical Requirements Specification Verification', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubesdk-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Sec 3.2: EncryptedVault stores secrets encrypted at rest with AES-256-GCM', () => {
    const vault = new EncryptedVault(tmpDir);
    const secretVal = 'sk-super-secret-token-12345';
    vault.setSecret('openai-key', secretVal);

    expect(vault.hasSecret('openai-key')).toBe(true);
    expect(vault.listSecretRefs()).toEqual(['openai-key']);
    expect(vault.getSecret('openai-key')).toBe(secretVal);

    const rawFile = fs.readFileSync(path.join(tmpDir, 'vault.enc.json'), 'utf8');
    expect(rawFile).not.toContain(secretVal);

    expect(vault.deleteSecret('openai-key')).toBe(true);
    expect(vault.getSecret('openai-key')).toBeNull();
  });

  it('Sec 3.4: Anonymizer masks sensitive analyzers and preserves unmasked analyzers', () => {
    const session = createAnonymizationSession();

    const maskedDeploy = session.maskFinding(
      {
        id: 'f1',
        analyzer: 'deploymentAnalyzer',
        severity: 'error',
        resourceId: 'Deployment/payments-prod/checkout-api',
        kind: 'Deployment',
        namespace: 'payments-prod',
        rawError: 'Deployment checkout-api failed connecting to api.internal.acme.com (10.24.8.15)',
      },
      true
    );

    expect(maskedDeploy.sanitizedPayload).not.toContain('10.24.8.15');
    expect(maskedDeploy.sanitizedPayload).not.toContain('api.internal.acme.com');

    const restored = session.unmaskText(maskedDeploy.sanitizedPayload!);
    expect(restored).toContain('10.24.8.15');
    expect(restored).toContain('api.internal.acme.com');

    const unmaskedPod = session.maskFinding(
      {
        id: 'f2',
        analyzer: 'podAnalyzer',
        severity: 'error',
        resourceId: 'Pod/payments-prod/checkout-api-abc',
        kind: 'Pod',
        namespace: 'payments-prod',
        rawError: 'Pod checkout-api-abc CrashLoopBackOff on 10.24.8.15',
      },
      true
    );

    expect(unmaskedPod.sanitizedPayload).toBe(unmaskedPod.rawError);
  });

  it('Sec 3.1 & 5.2: DMZ policy blocks external AI backends on production clusters', () => {
    const aiConfig: AIConfiguration = {
      ...DEFAULT_AI_CONFIGURATION,
      anonymization: {
        ...DEFAULT_AI_CONFIGURATION.anonymization,
        requireLocalForProduction: true,
      },
    };

    const externalBackend = {
      id: 'ext-openai',
      name: 'OpenAI Cloud',
      provider: 'openai' as const,
      model: 'gpt-4o',
      isLocalDmz: false,
      enabled: true,
    };

    const localBackend = DEFAULT_AI_CONFIGURATION.backends[0];

    expect(() => assertDmzPolicy(aiConfig, externalBackend, 'production')).toThrow(/DMZ Policy Violation/);
    expect(() => assertDmzPolicy(aiConfig, localBackend, 'production')).not.toThrow();
  });

  it('Sec 2.1: Multi-cluster ingestion parses kubeconfig YAML and cloud autodiscovery contexts', () => {
    const kubeconfig = `
apiVersion: v1
kind: Config
clusters:
  - name: local-kind
    cluster:
      server: https://127.0.0.1:6443
contexts:
  - name: kind-dev
    context:
      cluster: local-kind
      user: dev-user
      namespace: apps
users:
  - name: dev-user
    user:
      token: kind-bearer-token
`;
    const parsed = parseKubeconfigYaml(kubeconfig);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].name).toBe('kind-dev');
    expect(parsed[0].vector).toBe('kubeconfig');
    expect(parsed[0].apiServerUrl).toBe('https://127.0.0.1:6443');

    const eks = createCloudAutodiscoveryContext({
      name: 'prod-eks',
      cloudProvider: 'eks',
      region: 'us-east-1',
      apiServerUrl: 'https://eks.us-east-1.amazonaws.com',
    });
    expect(eks.vector).toBe('cloud-autodiscovery');
    expect(eks.cloudProvider).toBe('eks');
  });

  it('Sec 2.2: Cross-manifest validation detects selector, port, ConfigMap, StorageClass, and Ingress conflicts', () => {
    const yamlText = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: prod
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          ports:
            - containerPort: 8080
      volumes:
        - name: cfg
          configMap:
            name: missing-cm
---
apiVersion: v1
kind: Service
metadata:
  name: web-svc
  namespace: prod
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 9090
---
apiVersion: v1
kind: Service
metadata:
  name: orphan-svc
  namespace: prod
spec:
  selector:
    app: nonexistent
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ing-a
  namespace: prod
spec:
  rules:
    - host: app.example.com
      http:
        paths:
          - path: /api
            backend:
              service:
                name: web-svc
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ing-b
  namespace: prod
spec:
  rules:
    - host: app.example.com
      http:
        paths:
          - path: /api
            backend:
              service:
                name: orphan-svc
---
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast-ssd
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data-pvc
  namespace: prod
spec:
  storageClassName: typo-ssd
`;

    const resources = parseManifestsYaml(yamlText);
    const topo = buildTopologyAndValidate(resources);

    const messages = topo.crossManifestIssues.map((i) => i.rawError);
    expect(messages.some((m) => m.includes('missing ConfigMap "missing-cm"'))).toBe(true);
    expect(messages.some((m) => m.includes('targetPort 9090 does not match'))).toBe(true);
    expect(messages.some((m) => m.includes('orphan-svc selector'))).toBe(true);
    expect(messages.some((m) => m.includes('Ingress host/path collision'))).toBe(true);
    expect(messages.some((m) => m.includes('unknown StorageClass "typo-ssd"'))).toBe(true);
  });

  it('Sec 2.3 & 4.2: Diagnostic engine executes all 14 core analyzers with millisecond profiling', async () => {
    const scan = await runDiagnosticScan({
      clusterName: 'test-cluster',
      aiConfig: DEFAULT_AI_CONFIGURATION,
      enableAiEnrichment: false,
      resources: [
        {
          kind: 'Pod',
          metadata: { name: 'api-pod', namespace: 'default' },
          status: {
            containerStatuses: [
              { name: 'api', state: { waiting: { reason: 'CrashLoopBackOff', message: 'exit 1' } } },
            ],
          },
        },
        {
          kind: 'Node',
          metadata: { name: 'worker-1' },
          status: { conditions: [{ type: 'MemoryPressure', status: 'True', message: 'OOM risk' }] },
        },
      ],
    });

    expect(scan.analyzerStats).toHaveLength(CORE_ANALYZERS.length);
    expect(scan.totalDurationMs).toBeGreaterThanOrEqual(0);
    expect(scan.findings.some((f) => f.analyzer === 'podAnalyzer')).toBe(true);
    expect(scan.findings.some((f) => f.analyzer === 'nodeAnalyzer')).toBe(true);
  });

  it('Sec 3.3: MCP Server exposes 12 tools, 3 resources, 3 prompts and executes scan_manifests_yaml', async () => {
    expect(MCP_TOOLS).toHaveLength(12);
    expect(MCP_RESOURCES).toHaveLength(3);
    expect(MCP_PROMPTS).toHaveLength(3);

    const toolsRes = await handleMcpJsonRpc({ id: 1, method: 'tools/list' });
    expect((toolsRes as { result: { tools: unknown[] } }).result.tools).toHaveLength(12);

    const scanRes = await handleMcpJsonRpc({
      id: 2,
      method: 'tools/call',
      params: {
        name: 'scan_manifests_yaml',
        arguments: {
          yaml: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: s1\nspec:\n  selector:\n    app: missing',
        },
      },
    });
    const content = (scanRes as { result: { content: { findings: unknown[] } } }).result.content;
    expect(content.findings.length).toBeGreaterThan(0);
  });

  it('Sec 3.5 & 5.3: RemoteCacheManager and TamperEvidentAuditLog integrity checks', () => {
    const cache = new RemoteCacheManager(path.join(tmpDir, 'cache'));
    cache.put('scan-abc', { ok: true }, DEFAULT_AI_CONFIGURATION.remoteCache);
    expect(cache.listKeys()).toEqual(['scan-abc']);
    expect(cache.get('scan-abc')).toEqual({ ok: true });
    expect(cache.purgeKey('scan-abc')).toBe(true);
    expect(cache.listKeys()).toEqual([]);

    const audit = new TamperEvidentAuditLog(tmpDir);
    audit.record('scan.run', { cluster: 'prod' });
    audit.record('workload.cordon', { node: 'n1' });
    expect(audit.verifyChain().valid).toBe(true);

    const auditFile = path.join(tmpDir, 'audit.jsonl');
    const lines = fs.readFileSync(auditFile, 'utf8').split('\n');
    lines[0] = lines[0].replace('prod', 'tampered');
    fs.writeFileSync(auditFile, lines.join('\n'));
    expect(audit.verifyChain().valid).toBe(false);
  });
});
