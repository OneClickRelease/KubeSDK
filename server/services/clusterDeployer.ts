import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import yaml from 'js-yaml';
import {
  ClusterContext,
  createCloudAutodiscoveryContext,
  defaultClusterRegistry,
  discoverLocalKubeconfig,
  executeRbacK8sRequest,
  fetchClusterSnapshot,
  importLocalKubeconfigContexts,
  probeClusterHealth,
} from './kubeClient.js';
import { defaultAuditLog } from './auditLog.js';

const execFileAsync = promisify(execFile);

export type DeployRuntime = 'docker-desktop' | 'rancher-desktop' | 'oracle-vm' | 'online-api';

export interface DeployComponentInput {
  layerId: string;
  layerName: string;
  platformGroup?: string;
  name: string;
  namespace?: string;
  image?: string;
  version?: string;
  replicas?: number;
  port?: number;
  tags?: Record<string, string>;
}

export interface ComponentDeployStatus {
  layerId: string;
  layerName: string;
  name: string;
  namespace: string;
  status: 'pending' | 'deploying' | 'running' | 'failed';
  message: string;
  readyPods?: number;
  totalPods?: number;
}

export interface DeploymentLogEntry {
  ts: string;
  step: string;
  status: 'info' | 'ok' | 'error';
  message: string;
}

export interface TestAppInterfaceInput {
  id: string;
  name: string;
  layerId: string;
  layerName: string;
  platformGroup: string;
  namespace: string;
  serviceName: string;
  dnsName: string;
  port: number;
  version?: string;
}

export interface TestAppInterfaceLiveStatus {
  name: string;
  layerName: string;
  platformGroup: string;
  serviceName: string;
  namespace: string;
  dnsName: string;
  port: number;
  status: 'up' | 'down';
  readyEndpoints: number;
}

export interface TestAppStatus {
  deployed: boolean;
  namespace: string;
  deploymentName: string;
  serviceName: string;
  readyPods: number;
  totalPods: number;
  message: string;
  interfaces: TestAppInterfaceLiveStatus[];
}

export interface DeploymentJob {
  id: string;
  runtime: DeployRuntime;
  clusterName: string;
  clusterId?: string;
  status: 'running' | 'completed' | 'failed';
  phase: string;
  error?: string;
  clusterInfo?: {
    id: string;
    name: string;
    version?: string;
    nodes?: number;
    namespaces?: number;
    apiServerUrl?: string;
  };
  components: ComponentDeployStatus[];
  testAppStatus?: TestAppStatus;
  logs: DeploymentLogEntry[];
  startedAt: string;
  finishedAt?: string;
}

export interface StartDeploymentInput {
  runtime: DeployRuntime;
  clusterName: string;
  contextName?: string;
  createNewK3d?: boolean;
  apiServerUrl?: string;
  token?: string;
  cloudProvider?: string;
  region?: string;
  components: DeployComponentInput[];
  deployTestApp?: boolean;
  testNamespace?: string;
  testInterfaces?: TestAppInterfaceInput[];
  testAppHtml?: string;
  testSampleCode?: string;
  testLanguage?: string;
}

const deploymentJobs = new Map<string, DeploymentJob>();

async function checkBinary(bin: string, args: string[] = ['--version']): Promise<boolean> {
  try {
    await execFileAsync(bin, args, { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function detectDeployRuntimes(): Promise<{
  tools: {
    docker: boolean;
    kubectl: boolean;
    k3d: boolean;
    rancherDesktop: boolean;
    virtualbox: boolean;
  };
  contexts: Array<{ name: string; cluster: string; server: string; runtimeGuess: DeployRuntime }>;
}> {
  const [docker, kubectl, k3d, rancherDesktop, virtualbox] = await Promise.all([
    checkBinary('docker', ['--version']),
    checkBinary('kubectl', ['version', '--client']),
    checkBinary('k3d', ['version']),
    checkBinary('rdctl', ['version']),
    checkBinary('VBoxManage', ['--version']),
  ]);

  const discovered = discoverLocalKubeconfig();
  const contexts = (discovered.contexts || []).map((c) => {
    const lower = `${c.name} ${c.cluster}`.toLowerCase();
    let runtimeGuess: DeployRuntime = 'docker-desktop';
    if (lower.includes('rancher')) runtimeGuess = 'rancher-desktop';
    else if (lower.includes('vbox') || lower.includes('oracle') || lower.includes('minikube')) runtimeGuess = 'oracle-vm';
    return {
      name: c.name,
      cluster: c.cluster,
      server: c.server,
      runtimeGuess,
    };
  });

  return {
    tools: { docker, kubectl, k3d, rancherDesktop, virtualbox },
    contexts,
  };
}

function addJobLog(job: DeploymentJob, step: string, status: 'info' | 'ok' | 'error', message: string) {
  job.logs.push({
    ts: new Date().toLocaleTimeString(),
    step,
    status,
    message,
  });
}

function sanitizeK8sName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'kubesdk-item';
}

function sanitizeLabelValue(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
    .slice(0, 63) || 'default';
}

function buildComponentLabels(comp: DeployComponentInput, deployName: string): Record<string, string> {
  const base: Record<string, string> = {
    'app.kubernetes.io/name': sanitizeLabelValue(comp.name),
    'app.kubernetes.io/part-of': 'kubesdk-platform',
    'app.kubernetes.io/managed-by': 'kubesdk',
    'app.kubernetes.io/version': sanitizeLabelValue(comp.version || 'v1.0.0'),
    'kubesdk.dev/platform-group': sanitizeLabelValue(comp.platformGroup || 'foundation'),
    'kubesdk.dev/capability': sanitizeLabelValue(comp.layerId),
    'kubesdk.dev/component': sanitizeLabelValue(comp.name),
    'kubesdk.dev/deployment': deployName,
  };
  if (comp.tags) {
    for (const [k, v] of Object.entries(comp.tags)) {
      if (v) base[k] = sanitizeLabelValue(v);
    }
  }
  return base;
}

async function ensureNamespace(
  cluster: ClusterContext,
  namespace: string,
  platformGroup?: string
): Promise<void> {
  if (namespace === 'default' || namespace === 'kube-system') return;
  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(namespace)}`,
      { method: 'GET' }
    );
  } catch {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, '/api/v1/namespaces', {
      method: 'POST',
      body: {
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: {
          name: namespace,
          labels: {
            'app.kubernetes.io/managed-by': 'kubesdk',
            'app.kubernetes.io/part-of': 'kubesdk-platform',
            'kubesdk.dev/platform-group': sanitizeLabelValue(platformGroup || 'foundation'),
          },
        },
      },
    });
  }
}

async function upsertComponentConfigMap(
  cluster: ClusterContext,
  namespace: string,
  comp: DeployComponentInput,
  labels: Record<string, string>
): Promise<void> {
  const cmName = `kubesdk-${sanitizeK8sName(comp.layerId)}-${sanitizeK8sName(comp.name)}`.slice(0, 63);
  const body = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: cmName,
      namespace,
      labels,
    },
    data: {
      componentName: comp.name,
      platformGroup: comp.platformGroup || 'Foundation',
      layerId: comp.layerId,
      layerName: comp.layerName,
      version: comp.version || 'latest',
      image: comp.image || '',
      replicas: String(comp.replicas ?? 1),
      tags: JSON.stringify(labels),
      deployedAt: new Date().toISOString(),
    },
  };

  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${encodeURIComponent(cmName)}`,
      { method: 'PUT', body }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps`,
      { method: 'POST', body }
    );
  }
}

async function upsertComponentDeployment(
  cluster: ClusterContext,
  namespace: string,
  comp: DeployComponentInput,
  deployName: string,
  labels: Record<string, string>
): Promise<void> {
  const useHttpContainer = Boolean(comp.port);
  const uid = useHttpContainer ? 101 : 1000;
  const containerPort = 8080;
  const baseEnv = [
    { name: 'KUBESDK_COMPONENT', value: comp.name },
    { name: 'KUBESDK_CAPABILITY', value: comp.layerName },
    { name: 'KUBESDK_PLATFORM_GROUP', value: comp.platformGroup || 'Foundation' },
    { name: 'KUBESDK_TARGET_IMAGE', value: comp.image || '' },
    { name: 'KUBESDK_TARGET_VERSION', value: comp.version || 'latest' },
  ];
  const standardResources = {
    requests: { cpu: '10m', memory: '16Mi' },
    limits: { cpu: '100m', memory: '64Mi' },
  };
  const containerSecurityContext = {
    runAsNonRoot: true,
    runAsUser: uid,
    allowPrivilegeEscalation: false,
    capabilities: { drop: ['ALL'] },
  };

  const containerSpec = useHttpContainer
    ? {
        name: sanitizeK8sName(comp.name).slice(0, 40),
        image: 'nginxinc/nginx-unprivileged:1.27-alpine',
        imagePullPolicy: 'IfNotPresent',
        ports: [{ containerPort }],
        env: baseEnv,
        resources: standardResources,
        securityContext: containerSecurityContext,
        readinessProbe: {
          tcpSocket: { port: containerPort },
          initialDelaySeconds: 2,
          periodSeconds: 3,
        },
        livenessProbe: {
          tcpSocket: { port: containerPort },
          initialDelaySeconds: 5,
          periodSeconds: 10,
        },
      }
    : {
        name: sanitizeK8sName(comp.name).slice(0, 40),
        image: 'busybox:1.36',
        imagePullPolicy: 'IfNotPresent',
        command: ['sh', '-c', `touch /tmp/healthy && echo "KubeSDK capability ready: ${comp.name}"; while true; do sleep 3600; done`],
        env: baseEnv,
        resources: standardResources,
        securityContext: containerSecurityContext,
        readinessProbe: {
          exec: { command: ['test', '-f', '/tmp/healthy'] },
          initialDelaySeconds: 1,
          periodSeconds: 3,
        },
        livenessProbe: {
          exec: { command: ['test', '-f', '/tmp/healthy'] },
          initialDelaySeconds: 5,
          periodSeconds: 10,
        },
      };

  const body = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: deployName,
      namespace,
      labels,
      annotations: {
        'kubesdk.dev/target-image': comp.image || '',
        'kubesdk.dev/capability-layer': comp.layerName,
        'kubesdk.dev/platform-group': comp.platformGroup || 'Foundation',
      },
    },
    spec: {
      replicas: Math.max(2, comp.replicas ?? 2),
      selector: {
        matchLabels: {
          'kubesdk.dev/deployment': deployName,
        },
      },
      template: {
        metadata: {
          labels,
        },
        spec: {
          securityContext: {
            runAsNonRoot: true,
            runAsUser: uid,
            fsGroup: uid,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [containerSpec],
        },
      },
    },
  };

  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/apis/apps/v1/namespaces/${encodeURIComponent(namespace)}/deployments/${encodeURIComponent(deployName)}`,
      { method: 'PUT', body }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/apis/apps/v1/namespaces/${encodeURIComponent(namespace)}/deployments`,
      { method: 'POST', body }
    );
  }
}

async function upsertComponentService(
  cluster: ClusterContext,
  namespace: string,
  comp: DeployComponentInput,
  deployName: string,
  labels: Record<string, string>
): Promise<void> {
  const svcName = `${deployName}-svc`.slice(0, 63);
  const servicePort = comp.port || 8080;
  const targetPort = 8080;
  const body = {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: {
      name: svcName,
      namespace,
      labels,
    },
    spec: {
      type: 'ClusterIP',
      selector: {
        'kubesdk.dev/deployment': deployName,
      },
      ports: [
        {
          name: 'http',
          port: servicePort,
          targetPort,
        },
      ],
    },
  };

  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/services/${encodeURIComponent(svcName)}`,
      { method: 'PUT', body }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/services`,
      { method: 'POST', body }
    );
  }
}

export async function verifyTestAppInterfaces(
  cluster: ClusterContext,
  testNamespace: string,
  interfaces: TestAppInterfaceInput[]
): Promise<TestAppStatus> {
  const deployName = 'kubesdk-test-app';
  const svcName = 'kubesdk-test-app-svc';
  const podStats = await waitForComponentPodReady(cluster, testNamespace, deployName, 1500);

  const ifaceStatuses: TestAppInterfaceLiveStatus[] = [];
  for (const iface of interfaces) {
    let readyEndpoints = 0;
    try {
      const ep = (await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        `/api/v1/namespaces/${encodeURIComponent(iface.namespace)}/endpoints/${encodeURIComponent(iface.serviceName)}`,
        { method: 'GET' }
      )) as { subsets?: Array<{ addresses?: Array<unknown> }> };
      readyEndpoints = (ep.subsets || []).reduce((acc, s) => acc + (s.addresses?.length || 0), 0);
    } catch {
      readyEndpoints = 0;
    }
    ifaceStatuses.push({
      name: iface.name,
      layerName: iface.layerName,
      platformGroup: iface.platformGroup,
      serviceName: iface.serviceName,
      namespace: iface.namespace,
      dnsName: iface.dnsName,
      port: iface.port,
      status: readyEndpoints > 0 ? 'up' : 'down',
      readyEndpoints,
    });
  }

  return {
    deployed: podStats.readyPods > 0,
    namespace: testNamespace,
    deploymentName: deployName,
    serviceName: svcName,
    readyPods: podStats.readyPods,
    totalPods: podStats.totalPods,
    message:
      podStats.readyPods > 0
        ? `Test App Up & Running (${podStats.readyPods}/${podStats.totalPods} pods ready in ns/${testNamespace})`
        : `Test App Pod status: ${podStats.phase}`,
    interfaces: ifaceStatuses,
  };
}

async function deployTestAppInCluster(
  cluster: ClusterContext,
  testNamespace: string,
  interfaces: TestAppInterfaceInput[],
  testAppHtml?: string,
  testSampleCode?: string,
  testLanguage?: string
): Promise<TestAppStatus> {
  const deployName = 'kubesdk-test-app';
  const svcName = 'kubesdk-test-app-svc';
  const htmlCmName = 'kubesdk-test-app-web';
  const labels: Record<string, string> = {
    'app.kubernetes.io/name': 'kubesdk-test-app',
    'app.kubernetes.io/part-of': 'kubesdk-platform',
    'app.kubernetes.io/managed-by': 'kubesdk',
    'app.kubernetes.io/version': 'v1.0.0',
    'kubesdk.dev/platform-group': 'test',
    'kubesdk.dev/capability': 'test-app',
    'kubesdk.dev/component': 'kubesdk-test-app',
    'kubesdk.dev/deployment': deployName,
  };

  await ensureNamespace(cluster, testNamespace, 'test');

  const cmBody = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: htmlCmName, namespace: testNamespace, labels },
    data: {
      'index.html':
        testAppHtml ||
        `<html><body><h1>KubeSDK Test App (${testNamespace})</h1><p>Configured interfaces: ${interfaces.length}</p></body></html>`,
      'interfaces.json': JSON.stringify(interfaces, null, 2),
      'sample-code.txt': testSampleCode || '',
      'language.txt': testLanguage || 'python',
    },
  };
  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(testNamespace)}/configmaps/${htmlCmName}`,
      { method: 'PUT', body: cmBody }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(testNamespace)}/configmaps`,
      { method: 'POST', body: cmBody }
    );
  }

  const deployBody = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: deployName, namespace: testNamespace, labels },
    spec: {
      replicas: 2,
      selector: { matchLabels: { 'kubesdk.dev/deployment': deployName } },
      template: {
        metadata: { labels },
        spec: {
          securityContext: {
            runAsNonRoot: true,
            runAsUser: 101,
            fsGroup: 101,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [
            {
              name: 'test-app',
              image: 'nginxinc/nginx-unprivileged:1.27-alpine',
              imagePullPolicy: 'IfNotPresent',
              ports: [{ containerPort: 8080 }],
              resources: {
                requests: { cpu: '10m', memory: '16Mi' },
                limits: { cpu: '100m', memory: '64Mi' },
              },
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 101,
                allowPrivilegeEscalation: false,
                capabilities: { drop: ['ALL'] },
              },
              readinessProbe: {
                httpGet: { path: '/', port: 8080 },
                initialDelaySeconds: 2,
                periodSeconds: 3,
              },
              livenessProbe: {
                httpGet: { path: '/', port: 8080 },
                initialDelaySeconds: 5,
                periodSeconds: 10,
              },
              volumeMounts: [
                {
                  name: 'web-content',
                  mountPath: '/usr/share/nginx/html',
                  readOnly: true,
                },
              ],
            },
          ],
          volumes: [
            {
              name: 'web-content',
              configMap: { name: htmlCmName },
            },
          ],
        },
      },
    },
  };

  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/apis/apps/v1/namespaces/${encodeURIComponent(testNamespace)}/deployments/${deployName}`,
      { method: 'PUT', body: deployBody }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/apis/apps/v1/namespaces/${encodeURIComponent(testNamespace)}/deployments`,
      { method: 'POST', body: deployBody }
    );
  }

  const svcBody = {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: svcName, namespace: testNamespace, labels },
    spec: {
      type: 'ClusterIP',
      selector: { 'kubesdk.dev/deployment': deployName },
      ports: [{ name: 'http', port: 8080, targetPort: 8080 }],
    },
  };
  try {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(testNamespace)}/services/${svcName}`,
      { method: 'PUT', body: svcBody }
    );
  } catch {
    await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(testNamespace)}/services`,
      { method: 'POST', body: svcBody }
    );
  }

  await waitForComponentPodReady(cluster, testNamespace, deployName, 60000);
  return verifyTestAppInterfaces(cluster, testNamespace, interfaces);
}

async function waitForComponentPodReady(
  cluster: ClusterContext,
  namespace: string,
  deployName: string,
  timeoutMs = 60000,
  onProgress?: (status: { totalPods: number; readyPods: number; phase: string; detail?: string; elapsedSec: number }) => void
): Promise<{ totalPods: number; readyPods: number; phase: string; detail?: string }> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastResult = { totalPods: 0, readyPods: 0, phase: 'Pending', detail: 'Waiting for pod scheduling...' };

  while (Date.now() < deadline) {
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    try {
      const res = (await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods?labelSelector=${encodeURIComponent(`kubesdk.dev/deployment=${deployName}`)}`,
        { method: 'GET' }
      )) as {
        items?: Array<{
          metadata?: { name?: string };
          status?: {
            phase?: string;
            containerStatuses?: Array<{
              ready?: boolean;
              state?: { waiting?: { reason?: string; message?: string } };
            }>;
          };
        }>;
      };

      const items = res.items || [];
      const ready = items.filter(
        (p) =>
          p.status?.phase === 'Running' &&
          (p.status.containerStatuses ? p.status.containerStatuses.every((c) => c.ready) : true)
      ).length;

      const first = items[0];
      const waiting = first?.status?.containerStatuses?.[0]?.state?.waiting;
      const waitingDetail = waiting?.reason ? `${waiting.reason}${waiting.message ? ` (${waiting.message})` : ''}` : undefined;
      lastResult = {
        totalPods: items.length,
        readyPods: ready,
        phase: first?.status?.phase || 'Pending',
        detail: waitingDetail,
      };

      if (onProgress) {
        onProgress({ ...lastResult, elapsedSec });
      }

      if (items.length > 0 && ready > 0) {
        return lastResult;
      }
    } catch {
      // Keep polling until deadline
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  return lastResult;
}

async function resolveTargetCluster(job: DeploymentJob, input: StartDeploymentInput): Promise<ClusterContext> {
  const targetName = input.clusterName.trim() || 'kubesdk-cluster';

  if (input.runtime === 'docker-desktop') {
    if (input.createNewK3d) {
      const slug = sanitizeK8sName(targetName);
      job.phase = `Creating k3d cluster "${slug}" on Docker Desktop...`;
      addJobLog(job, 'Provision Runtime', 'info', `Running k3d cluster create ${slug} --wait...`);
      try {
        await execFileAsync('k3d', ['cluster', 'create', slug, '--wait'], { timeout: 120000 });
        addJobLog(job, 'Provision Runtime', 'ok', `Created k3d cluster "${slug}" on Docker Desktop.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes('already exists')) {
          throw new Error(`k3d cluster create failed: ${msg}`);
        }
        addJobLog(job, 'Provision Runtime', 'info', `k3d cluster "${slug}" already exists; connecting to it.`);
      }
      const imported = importLocalKubeconfigContexts([`k3d-${slug}`]);
      if (imported[0]) return imported[0];
    }

    const wantedContexts = input.contextName ? [input.contextName] : undefined;
    const imported = importLocalKubeconfigContexts(wantedContexts);
    const match =
      imported.find((c) => c.name === input.contextName) ||
      imported.find((c) => c.name === 'docker-desktop') ||
      imported.find((c) => c.name.startsWith('k3d-')) ||
      imported[0];
    if (!match) {
      throw new Error(
        'No Docker Desktop or k3d Kubernetes context found in ~/.kube/config. Enable Kubernetes in Docker Desktop or select "Create new k3d cluster".'
      );
    }
    return match;
  }

  if (input.runtime === 'rancher-desktop') {
    const wanted = input.contextName || 'rancher-desktop';
    const imported = importLocalKubeconfigContexts([wanted]);
    const match = imported.find((c) => c.name === wanted) || imported[0];
    if (!match) {
      throw new Error(
        `Rancher Desktop context "${wanted}" not found in ~/.kube/config. Ensure Rancher Desktop Kubernetes is enabled and running.`
      );
    }
    return match;
  }

  if (input.runtime === 'oracle-vm') {
    if (input.apiServerUrl?.trim()) {
      const id = `oracle-vm-${sanitizeK8sName(targetName)}`;
      const ctx: ClusterContext = {
        id,
        name: targetName,
        source: 'token',
        apiServerUrl: input.apiServerUrl.trim(),
        environment: 'local',
        connected: false,
      };
      defaultClusterRegistry.upsert(ctx, input.token?.trim() ? { token: input.token.trim() } : undefined);
      return ctx;
    }
    const imported = importLocalKubeconfigContexts(input.contextName ? [input.contextName] : undefined);
    const match =
      imported.find((c) => c.name === input.contextName) ||
      imported.find((c) => /vbox|oracle|minikube/i.test(c.name));
    if (!match) {
      throw new Error(
        'No Oracle VM / VirtualBox Kubernetes context found. Provide the VM Kubernetes API Server URL & Bearer Token or select a valid local context.'
      );
    }
    return match;
  }

  // online-api
  const endpoint = input.apiServerUrl?.trim();
  if (!endpoint) {
    throw new Error('Kubernetes API Server URL is required for Online / Remote API deployment.');
  }
  if (input.cloudProvider && !input.token?.trim()) {
    const ctx = createCloudAutodiscoveryContext({
      name: targetName,
      cloudProvider: input.cloudProvider,
      region: input.region || 'us-east-1',
      apiServerUrl: endpoint,
      environment: 'online',
    });
    defaultClusterRegistry.upsert(ctx);
    return ctx;
  }
  const id = `online-${sanitizeK8sName(targetName)}-${Date.now()}`;
  const ctx: ClusterContext = {
    id,
    name: targetName,
    source: 'token',
    apiServerUrl: endpoint,
    environment: 'online',
    connected: false,
  };
  defaultClusterRegistry.upsert(ctx, input.token?.trim() ? { token: input.token.trim() } : undefined);
  return ctx;
}

async function runDeploymentJob(job: DeploymentJob, input: StartDeploymentInput): Promise<void> {
  try {
    job.phase = `Connecting to ${input.runtime}...`;
    addJobLog(job, 'Runtime Target', 'info', `Initializing deployment on ${input.runtime}...`);

    const cluster = await resolveTargetCluster(job, input);
    job.clusterId = cluster.id;
    addJobLog(job, 'Cluster Context', 'ok', `Selected cluster "${cluster.name}" (${cluster.apiServerUrl})`);

    job.phase = `Probing live Kubernetes API on ${cluster.name}...`;
    addJobLog(job, 'API Probe', 'info', `Verifying connectivity to ${cluster.apiServerUrl}...`);

    const probe = await probeClusterHealth(cluster);
    const updated: ClusterContext = {
      ...cluster,
      connected: probe.reachable,
      latencyMs: probe.latencyMs,
      k8sVersion: probe.k8sVersion || cluster.k8sVersion,
      nodeCount: probe.nodeCount ?? cluster.nodeCount,
      namespaceCount: probe.namespaceCount ?? cluster.namespaceCount,
      namespaces: probe.namespaces || cluster.namespaces,
      lastError: probe.error,
      lastCheckedAt: new Date().toISOString(),
    };
    defaultClusterRegistry.upsert(updated);

    if (!probe.reachable) {
      throw new Error(
        probe.error ||
          `Cluster "${cluster.name}" is unreachable at ${cluster.apiServerUrl}. Make sure ${input.runtime} is running.`
      );
    }

    job.clusterInfo = {
      id: updated.id,
      name: updated.name,
      version: updated.k8sVersion,
      nodes: updated.nodeCount,
      namespaces: updated.namespaceCount,
      apiServerUrl: updated.apiServerUrl,
    };

    addJobLog(
      job,
      'API Probe',
      'ok',
      `Cluster reachable! Kubernetes ${updated.k8sVersion || 'live'} • ${updated.nodeCount ?? 0} nodes • ${updated.namespaceCount ?? 0} namespaces (${probe.latencyMs}ms)`
    );

    // Deploy & verify each selected platform component
    for (let i = 0; i < job.components.length; i++) {
      const compStatus = job.components[i];
      const compInput = input.components[i];
      const deployName = `kubesdk-${sanitizeK8sName(compInput.layerId)}-${sanitizeK8sName(compInput.name)}`.slice(0, 56);
      const labels = buildComponentLabels(compInput, deployName);

      compStatus.status = 'deploying';
      compStatus.message = `Creating Pod & Service in ns/${compStatus.namespace}...`;
      job.phase = `Deploying ${compStatus.name} (${i + 1}/${job.components.length})...`;
      addJobLog(
        job,
        compStatus.layerName,
        'info',
        `Deploying ${compStatus.name} [${compInput.platformGroup || 'Foundation'}] into ns/${compStatus.namespace}...`
      );

      try {
        await ensureNamespace(updated, compStatus.namespace, compInput.platformGroup);
        await upsertComponentConfigMap(updated, compStatus.namespace, compInput, labels);
        await upsertComponentDeployment(updated, compStatus.namespace, compInput, deployName, labels);
        await upsertComponentService(updated, compStatus.namespace, compInput, deployName, labels);

        compStatus.message = `Waiting for Pod to become Running & Ready in ns/${compStatus.namespace}...`;
        const podStats = await waitForComponentPodReady(
          updated,
          compStatus.namespace,
          deployName,
          60000,
          (prog) => {
            compStatus.totalPods = prog.totalPods;
            compStatus.readyPods = prog.readyPods;
            compStatus.message = `Pod ${prog.phase} (${prog.readyPods}/${prog.totalPods} ready, ${prog.elapsedSec}s)${prog.detail ? ` — ${prog.detail}` : ''}`;
          }
        );
        compStatus.totalPods = podStats.totalPods;
        compStatus.readyPods = podStats.readyPods;

        if (podStats.readyPods > 0) {
          compStatus.status = 'running';
          compStatus.message = `Up & Running (${podStats.readyPods}/${podStats.totalPods} pods ready in ns/${compStatus.namespace})`;
          addJobLog(job, compStatus.name, 'ok', compStatus.message);
        } else {
          compStatus.status = 'failed';
          compStatus.message = `Pod not ready (${podStats.phase}${podStats.detail ? `: ${podStats.detail}` : ''})`;
          addJobLog(job, compStatus.name, 'error', compStatus.message);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        compStatus.status = 'failed';
        compStatus.message = msg;
        addJobLog(job, compStatus.name, 'error', `Failed: ${msg}`);
      }
    }

    const anyFailed = job.components.some((c) => c.status === 'failed');
    if (!anyFailed && input.deployTestApp) {
      const testNs = sanitizeK8sName(input.testNamespace || 'test');
      const testIfaces = input.testInterfaces || [];
      job.phase = `Deploying Test App in ns/${testNs} (${testIfaces.length} interfaces)...`;
      addJobLog(job, 'Test App', 'info', `Deploying kubesdk-test-app in namespace "${testNs}" wired to ${testIfaces.length} platform interface(s)...`);
      try {
        const testStatus = await deployTestAppInCluster(
          updated,
          testNs,
          testIfaces,
          input.testAppHtml,
          input.testSampleCode,
          input.testLanguage
        );
        job.testAppStatus = testStatus;
        addJobLog(job, 'Test App', testStatus.deployed ? 'ok' : 'error', testStatus.message);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        addJobLog(job, 'Test App', 'error', `Test App deployment failed: ${msg}`);
      }
    }

    if (anyFailed) {
      job.status = 'failed';
      job.phase = 'One or more platform components failed to deploy.';
      job.error = 'Some platform components failed during deployment. Check component logs above.';
    } else {
      job.status = 'completed';
      job.phase = 'All components deployed and running.';
      addJobLog(
        job,
        'Deployment Complete',
        'ok',
        `All ${job.components.length} platform component(s) verified up & running on "${updated.name}". Click "Open in KubeView" to inspect.`
      );
    }

    defaultAuditLog.record('cluster.deploy.complete', {
      clusterId: updated.id,
      runtime: input.runtime,
      status: job.status,
      componentCount: job.components.length,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    job.status = 'failed';
    job.phase = 'Deployment failed';
    job.error = msg;
    addJobLog(job, 'Deployment Error', 'error', msg);
  } finally {
    job.finishedAt = new Date().toISOString();
  }
}

export function startClusterDeployment(input: StartDeploymentInput): DeploymentJob {
  const id = `deploy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const job: DeploymentJob = {
    id,
    runtime: input.runtime,
    clusterName: input.clusterName || 'kubesdk-cluster',
    status: 'running',
    phase: 'Initializing deployment...',
    components: (input.components || []).map((c) => ({
      layerId: c.layerId,
      layerName: c.layerName,
      name: c.name,
      namespace: c.namespace?.trim() || 'default',
      status: 'pending',
      message: 'Waiting in deployment queue...',
    })),
    logs: [],
    startedAt: new Date().toISOString(),
  };

  deploymentJobs.set(id, job);
  void runDeploymentJob(job, input);
  return job;
}

export function getDeploymentStatus(id: string): DeploymentJob | undefined {
  return deploymentJobs.get(id);
}

export async function generateClusterBackup(cluster: ClusterContext): Promise<{
  filename: string;
  yamlFilename: string;
  localRunYaml: string;
  zipBase64: string;
  componentCount: number;
  namespaceCount: number;
  k8sVersion?: string;
}> {
  const safeName = sanitizeK8sName(cluster.name);
  const components: Array<{
    id: string;
    name: string;
    namespace: string;
    category: string;
    kind: string;
    properties: Record<string, unknown>;
  }> = [];
  const rawDocsByNs = new Map<string, unknown[]>();
  const namespaces = new Set<string>(cluster.namespaces || ['default']);
  let k8sVersion = cluster.k8sVersion;

  try {
    const snapshot = await fetchClusterSnapshot(cluster);
    if (snapshot.k8sVersion) k8sVersion = snapshot.k8sVersion;
    snapshot.namespaces.forEach((ns) => namespaces.add(ns.name));

    for (const d of snapshot.deployments) {
      namespaces.add(d.namespace);
      components.push({
        id: d.name,
        name: d.name,
        namespace: d.namespace,
        category: 'application',
        kind: 'Deployment',
        properties: { replicas: d.replicas, readyReplicas: d.readyReplicas },
      });
      const list = rawDocsByNs.get(d.namespace) || [];
      list.push({
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: { name: d.name, namespace: d.namespace },
        spec: {
          replicas: d.replicas,
          selector: { matchLabels: { app: d.name } },
          template: {
            metadata: { labels: { app: d.name } },
            spec: { containers: [{ name: d.name, image: 'nginx:alpine' }] },
          },
        },
      });
      rawDocsByNs.set(d.namespace, list);
    }

    for (const s of snapshot.services) {
      namespaces.add(s.namespace);
      components.push({
        id: `${s.name}-svc`,
        name: s.name,
        namespace: s.namespace,
        category: 'service',
        kind: 'Service',
        properties: { serviceType: s.type, clusterIP: s.clusterIP, ports: s.ports },
      });
      const list = rawDocsByNs.get(s.namespace) || [];
      list.push({
        apiVersion: 'v1',
        kind: 'Service',
        metadata: { name: s.name, namespace: s.namespace },
        spec: { type: s.type || 'ClusterIP', selector: { app: s.name } },
      });
      rawDocsByNs.set(s.namespace, list);
    }

    for (const cm of snapshot.configMaps) {
      if (cm.namespace === 'kube-system' || cm.namespace === 'kube-public') continue;
      namespaces.add(cm.namespace);
      components.push({
        id: `${cm.name}-cm`,
        name: cm.name,
        namespace: cm.namespace,
        category: 'configuration',
        kind: 'ConfigMap',
        properties: { keys: cm.keys },
      });
    }
  } catch {
    // Cluster may already be unreachable; still emit a valid LocalRunDefinition backup from registry metadata.
  }

  const localRunDoc = {
    apiVersion: 'kubesdk.dev/v1alpha1',
    kind: 'LocalRunDefinition',
    metadata: {
      name: `${safeName}-backup`,
      sourceClusterId: cluster.id,
      sourceClusterName: cluster.name,
      k8sVersion: k8sVersion || 'v1.31.0',
      exportedAt: new Date().toISOString(),
    },
    spec: {
      wizard: {
        source: 'snapshot_yaml',
        runtime: {
          type: 'inbuild-k3s',
          versionConstraint: '>=1.0.0',
        },
        connectivity: {
          apiServerUrl: cluster.apiServerUrl,
        },
      },
      components,
      dependencyGraph: { edges: [] },
    },
  };

  const localRunYaml = yaml.dump(localRunDoc, { indent: 2, lineWidth: -1 });

  const zip = new AdmZip();
  zip.addFile('local-run-definition.yaml', Buffer.from(localRunYaml, 'utf8'));

  const respinScript = `#!/usr/bin/env bash
set -euo pipefail
# KubeSDK Cluster Re-Spin Backup Script
# Source Cluster: ${cluster.name} (${cluster.apiServerUrl})
# Exported: ${new Date().toISOString()}

CLUSTER_NAME="${safeName}"
echo "Creating fresh k3d cluster: \${CLUSTER_NAME}..."
k3d cluster create "\${CLUSTER_NAME}" --wait

echo "Applying exported namespace manifests..."
for f in export/namespaces/*/all.yaml; do
  [ -f "\$f" ] && kubectl apply -f "\$f" || true
done

echo "Cluster \${CLUSTER_NAME} is ready! Import local-run-definition.yaml in KubeSDK -> Define Local Run."
`;
  zip.addFile('respin-cluster.sh', Buffer.from(respinScript, 'utf8'));

  for (const [ns, docs] of rawDocsByNs.entries()) {
    if (ns === 'kube-system' || ns === 'kube-public' || ns === 'kube-node-lease') continue;
    const nsYaml = docs.map((d) => yaml.dump(d, { indent: 2, lineWidth: -1 })).join('---\n');
    zip.addFile(`export/namespaces/${ns}/all.yaml`, Buffer.from(nsYaml, 'utf8'));
  }

  // Ensure at least one manifest exists in export/namespaces/default/all.yaml for Upload Export ZIP compatibility
  if (!rawDocsByNs.has('default')) {
    zip.addFile('export/namespaces/default/all.yaml', Buffer.from(localRunYaml, 'utf8'));
  }

  defaultAuditLog.record('cluster.backup.generated', {
    clusterId: cluster.id,
    name: cluster.name,
    componentCount: components.length,
    namespaceCount: namespaces.size,
  });

  return {
    filename: `${safeName}-respin-backup.zip`,
    yamlFilename: `${safeName}-local-run.yaml`,
    localRunYaml,
    zipBase64: zip.toBuffer().toString('base64'),
    componentCount: components.length,
    namespaceCount: namespaces.size,
    k8sVersion,
  };
}

export async function destroyCluster(
  cluster: ClusterContext,
  options: { reason: string; comments?: string; deleteLocalRuntime?: boolean }
): Promise<{
  clusters: ClusterContext[];
  destroyed: {
    id: string;
    name: string;
    runtimeDeleted: boolean;
    details: string[];
  };
}> {
  const details: string[] = [];
  let runtimeDeleted = false;

  if (options.deleteLocalRuntime !== false) {
    const rawName = cluster.name;
    if (rawName.startsWith('k3d-')) {
      const k3dName = rawName.slice(4);
      try {
        await execFileAsync('k3d', ['cluster', 'delete', k3dName], { timeout: 30000 });
        runtimeDeleted = true;
        details.push(`Deleted k3d cluster "${k3dName}"`);
      } catch (err) {
        details.push(`k3d delete skipped/failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (rawName.startsWith('kind-')) {
      const kindName = rawName.slice(5);
      try {
        await execFileAsync('kind', ['delete', 'cluster', '--name', kindName], { timeout: 30000 });
        runtimeDeleted = true;
        details.push(`Deleted kind cluster "${kindName}"`);
      } catch (err) {
        details.push(`kind delete skipped/failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (rawName.toLowerCase().includes('minikube')) {
      try {
        await execFileAsync('minikube', ['delete', '-p', rawName], { timeout: 30000 });
        runtimeDeleted = true;
        details.push(`Deleted minikube profile "${rawName}"`);
      } catch (err) {
        details.push(`minikube delete skipped/failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (rawName === 'docker-desktop') {
      // Clean up KubeSDK-managed namespaces inside Docker Desktop K8s before unregistering
      try {
        const nsRes = (await executeRbacK8sRequest(
          cluster.id,
          cluster.apiServerUrl,
          '/api/v1/namespaces?labelSelector=app.kubernetes.io%2Fmanaged-by%3Dkubesdk',
          { method: 'GET' }
        )) as { items?: Array<{ metadata?: { name?: string } }> };
        const managedNs = (nsRes.items || [])
          .map((n) => n.metadata?.name)
          .filter((n): n is string => Boolean(n && n !== 'default' && !n.startsWith('kube-')));
        for (const ns of managedNs) {
          await executeRbacK8sRequest(
            cluster.id,
            cluster.apiServerUrl,
            `/api/v1/namespaces/${encodeURIComponent(ns)}`,
            { method: 'DELETE' }
          );
        }
        if (managedNs.length > 0) {
          details.push(`Deleted ${managedNs.length} KubeSDK namespace(s): ${managedNs.join(', ')}`);
        }
      } catch {
        // Cluster may already be unreachable
      }
      details.push(
        'Note: Docker Desktop built-in kube-system pods (apiserver, etcd, coredns, vpnkit) are managed by Docker Desktop itself. Disable or Reset Kubernetes in Docker Desktop → Settings → Kubernetes to stop them.'
      );
    }

    // Best-effort kubeconfig context cleanup
    try {
      await execFileAsync('kubectl', ['config', 'delete-context', rawName], { timeout: 5000 });
      details.push(`Removed kubeconfig context "${rawName}"`);
    } catch {
      // Ignore if context didn't exist in ~/.kube/config
    }
  }

  const clusters = defaultClusterRegistry.remove(cluster.id);
  details.push(`Unregistered "${cluster.name}" from KubeSDK cluster registry`);

  defaultAuditLog.record('cluster.destroy', {
    clusterId: cluster.id,
    clusterName: cluster.name,
    reason: options.reason,
    comments: options.comments || '',
    deleteLocalRuntime: options.deleteLocalRuntime !== false,
    runtimeDeleted,
    details,
  });

  return {
    clusters,
    destroyed: {
      id: cluster.id,
      name: cluster.name,
      runtimeDeleted,
      details,
    },
  };
}
