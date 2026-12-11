import { ChildProcess, execFile, spawn } from 'node:child_process';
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
import {
  generateSampleCodeForLanguage,
  generateTestAppServerJs,
  inferHasWebUi,
  inferInterfaceProtocol,
  IntegrationLinkSpec,
  TestInterfaceSpec,
} from '../../src/lib/test-app-generator.js';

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
  topology?: string;
  nodesCount?: number;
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
  const uid = 1000;
  const servicePort = comp.port || 8080;
  const listenPort = servicePort < 1024 ? 8080 : servicePort;
  const baseEnv = [
    { name: 'KUBESDK_COMPONENT', value: comp.name },
    { name: 'KUBESDK_CAPABILITY', value: comp.layerName },
    { name: 'KUBESDK_PLATFORM_GROUP', value: comp.platformGroup || 'Foundation' },
    { name: 'KUBESDK_TARGET_IMAGE', value: comp.image || '' },
    { name: 'KUBESDK_TARGET_VERSION', value: comp.version || 'latest' },
    { name: 'LISTEN_PORT', value: String(listenPort) },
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

  const lowerName = comp.name.toLowerCase();
  const isPrometheus = lowerName.includes('prometheus');
  const isTraefik = lowerName.includes('traefik');
  const isArgo = lowerName.includes('argo');

  // Install real upstream ArgoCD when ArgoCD is selected
  if (isArgo) {
    try {
      await execFileAsync(
        'kubectl',
        ['--context', cluster.name, 'apply', '--server-side', '--force-conflicts', '-n', namespace, '-f', 'https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml'],
        { timeout: 90000 }
      );
      await execFileAsync(
        'kubectl',
        [
          '--context',
          cluster.name,
          'patch',
          'configmap',
          'argocd-cmd-params-cm',
          '-n',
          namespace,
          '--type=merge',
          '-p',
          '{"data":{"server.insecure":"true","server.rootpath":"/gw/kubesdk-gitops-argocd-gitops-engine-svc","server.basehref":"/gw/kubesdk-gitops-argocd-gitops-engine-svc/"}}',
        ],
        { timeout: 15000 }
      ).catch(() => {});
      await execFileAsync(
        'kubectl',
        ['--context', cluster.name, 'rollout', 'restart', 'deployment/argocd-server', '-n', namespace],
        { timeout: 15000 }
      ).catch(() => {});
      return;
    } catch {
      // Fallback to container deployment below if offline
    }
  }

  // Real lightweight TCP+HTTP responder for protocol services (DB, Messaging, etc.)
  const inlineServerScript = [
    "const net=require('net'),p=Number(process.env.LISTEN_PORT||8080);",
    "const name=process.env.KUBESDK_COMPONENT||'service';",
    "const s=net.createServer((c)=>{c.once('data',(d)=>{const t=d.toString();if(t.startsWith('GET ')||t.startsWith('HEAD ')){c.end('HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nConnection: close\\r\\n\\r\\n'+JSON.stringify({ok:true,component:name,port:p}));}else{c.end('OK:'+name+'\\n');}});});",
    "s.listen(p,'0.0.0.0',()=>console.log(name+' listening on '+p));"
  ].join('');

  const promPrefix = '/gw/kubesdk-monitoring-prometheus-grafana-stack-svc';
  const containerSpec = isPrometheus
    ? {
        name: 'prometheus',
        image: 'prom/prometheus:v2.50.0',
        imagePullPolicy: 'IfNotPresent',
        args: ['--config.file=/etc/prometheus/prometheus.yml', `--web.external-url=${promPrefix}/`, `--web.route-prefix=${promPrefix}/`],
        ports: [{ containerPort: 9090 }],
        env: baseEnv,
        resources: { requests: { cpu: '50m', memory: '128Mi' }, limits: { cpu: '300m', memory: '512Mi' } },
        securityContext: { runAsNonRoot: true, runAsUser: 65534, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
        readinessProbe: { httpGet: { path: `${promPrefix}/-/ready`, port: 9090 }, initialDelaySeconds: 3, periodSeconds: 5 },
        livenessProbe: { httpGet: { path: `${promPrefix}/-/healthy`, port: 9090 }, initialDelaySeconds: 10, periodSeconds: 10 },
        volumeMounts: [{ name: 'prom-config', mountPath: '/etc/prometheus', readOnly: true }],
      }
    : isTraefik
      ? {
          name: 'traefik',
          image: 'traefik:v3.0.0',
          imagePullPolicy: 'IfNotPresent',
          args: ['--api.insecure=true', '--api.dashboard=true'],
          ports: [{ containerPort: 8080 }],
          env: baseEnv,
          resources: standardResources,
          securityContext: containerSecurityContext,
          readinessProbe: { httpGet: { path: '/api/overview', port: 8080 }, initialDelaySeconds: 2, periodSeconds: 5 },
          livenessProbe: { httpGet: { path: '/ping', port: 8080 }, initialDelaySeconds: 5, periodSeconds: 10 },
        }
      : {
          name: sanitizeK8sName(comp.name).slice(0, 40),
          image: 'node:20-alpine',
          imagePullPolicy: 'IfNotPresent',
          command: ['node', '-e', inlineServerScript],
          ports: [{ containerPort: listenPort }],
          env: baseEnv,
          resources: standardResources,
          securityContext: containerSecurityContext,
          readinessProbe: {
            tcpSocket: { port: listenPort },
            initialDelaySeconds: 2,
            periodSeconds: 3,
          },
          livenessProbe: {
            tcpSocket: { port: listenPort },
            initialDelaySeconds: 5,
            periodSeconds: 10,
          },
        };

  const podUid = isPrometheus ? 65534 : uid;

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
            runAsUser: podUid,
            fsGroup: podUid,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [containerSpec],
          ...(isPrometheus ? { volumes: [{ name: 'prom-config', configMap: { name: 'kubesdk-prometheus-config' } }] } : {}),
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
  const targetPort = servicePort < 1024 ? 8080 : servicePort;
  const isArgo = comp.name.toLowerCase().includes('argo');
  const selector = isArgo
    ? { 'app.kubernetes.io/name': 'argocd-server' }
    : { 'kubesdk.dev/deployment': deployName };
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
      selector,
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

export async function registerServicesToApiGateway(
  cluster: ClusterContext,
  services: Array<{ name: string; namespace: string; port?: number; creationTimestamp?: string }>
): Promise<{
  testAppStatus: TestAppStatus;
  gatewayPortForwardCmd: string;
  gatewayUrl: string;
  ingressCreated: boolean;
}> {
  const testNamespace = 'test';
  const specs: TestInterfaceSpec[] = services.map((s) => {
    const port = s.port || 8080;
    return {
      id: `${s.namespace}:${s.name}`,
      name: s.name,
      layerId: s.namespace,
      layerName: s.namespace,
      platformGroup: s.namespace,
      namespace: s.namespace,
      serviceName: s.name,
      dnsName: `${s.name}.${s.namespace}.svc.cluster.local`,
      port,
      protocol: inferInterfaceProtocol(s.namespace, s.name),
      hasWebUi: inferHasWebUi(s.namespace, s.name),
      startedAt: s.creationTimestamp,
    };
  });

  const sampleCode = generateSampleCodeForLanguage('python', specs, testNamespace);
  const serverJs = generateTestAppServerJs(specs, testNamespace, sampleCode, 'python');
  const testAppStatus = await deployTestAppInCluster(
    cluster,
    testNamespace,
    specs,
    serverJs,
    sampleCode,
    'python'
  );

  // Also ensure Traefik Ingress route exists for /gw -> kubesdk-test-app-svc:8080
  let ingressCreated = false;
  try {
    const ingBody = {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: {
        name: 'kubesdk-api-gateway',
        namespace: testNamespace,
        labels: { 'app.kubernetes.io/managed-by': 'kubesdk' },
      },
      spec: {
        rules: [
          {
            http: {
              paths: [
                {
                  path: '/',
                  pathType: 'Prefix',
                  backend: {
                    service: {
                      name: 'kubesdk-test-app-svc',
                      port: { number: 8080 },
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    };
    try {
      await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        `/apis/networking.k8s.io/v1/namespaces/${testNamespace}/ingresses/kubesdk-api-gateway`,
        { method: 'PUT', body: ingBody }
      );
    } catch {
      await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        `/apis/networking.k8s.io/v1/namespaces/${testNamespace}/ingresses`,
        { method: 'POST', body: ingBody }
      );
    }
    ingressCreated = true;
  } catch {
    ingressCreated = false;
  }

  defaultAuditLog.record('cluster.gateway.register', {
    clusterId: cluster.id,
    serviceCount: specs.length,
    services: specs.map((s) => `${s.namespace}/${s.name}`),
    ingressCreated,
  });

  return {
    testAppStatus,
    gatewayPortForwardCmd: 'kubectl port-forward -n test svc/kubesdk-test-app-svc 8088:8080',
    gatewayUrl: 'http://127.0.0.1:8088',
    ingressCreated,
  };
}

const activeGatewayPortForwards = new Map<string, ChildProcess>();

export async function ensureGatewayPortForward(
  cluster: ClusterContext,
  testNamespace = 'test',
  localPort = 8088
): Promise<{ active: boolean; url: string }> {
  const url = `http://127.0.0.1:${localPort}`;
  const existing = activeGatewayPortForwards.get(cluster.id);
  if (existing && !existing.killed && existing.exitCode === null) {
    existing.kill();
  }
  try {
    const args = [
      ...(cluster.name ? ['--context', cluster.name] : []),
      'port-forward',
      '-n',
      testNamespace,
      'svc/kubesdk-test-app-svc',
      `${localPort}:8080`,
    ];
    const child = spawn('kubectl', args, { stdio: 'ignore', detached: false });
    child.unref();
    activeGatewayPortForwards.set(cluster.id, child);
    await new Promise((r) => setTimeout(r, 900));
    return { active: child.exitCode === null, url };
  } catch {
    return { active: false, url };
  }
}

export async function getGatewayRegisteredServices(
  cluster: ClusterContext,
  testNamespace = 'test'
): Promise<{ services: TestInterfaceSpec[]; gatewayUrl: string }> {
  try {
    const cm = (await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      `/api/v1/namespaces/${encodeURIComponent(testNamespace)}/configmaps/kubesdk-test-app-web`,
      { method: 'GET' }
    )) as { data?: { 'interfaces.json'?: string } };
    const raw = cm.data?.['interfaces.json'];
    const parsed = raw ? (JSON.parse(raw) as TestInterfaceSpec[]) : [];
    return { services: Array.isArray(parsed) ? parsed : [], gatewayUrl: 'http://127.0.0.1:8088' };
  } catch {
    return { services: [], gatewayUrl: 'http://127.0.0.1:8088' };
  }
}

export async function unregisterServicesFromApiGateway(
  cluster: ClusterContext,
  serviceNames: string[]
): Promise<{
  testAppStatus: TestAppStatus;
  remainingServices: TestInterfaceSpec[];
  gatewayUrl: string;
}> {
  const testNamespace = 'test';
  const current = await getGatewayRegisteredServices(cluster, testNamespace);
  const removeSet = new Set(serviceNames);
  const remaining = current.services.filter((s) => !removeSet.has(s.serviceName));
  const sampleCode = generateSampleCodeForLanguage('python', remaining, testNamespace);
  const serverJs = generateTestAppServerJs(remaining, testNamespace, sampleCode, 'python');
  const testAppStatus = await deployTestAppInCluster(
    cluster,
    testNamespace,
    remaining,
    serverJs,
    sampleCode,
    'python'
  );
  defaultAuditLog.record('cluster.gateway.unregister', {
    clusterId: cluster.id,
    removed: serviceNames,
    remainingCount: remaining.length,
  });
  return {
    testAppStatus,
    remainingServices: remaining,
    gatewayUrl: 'http://127.0.0.1:8088',
  };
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

async function ensureTestAppRbac(cluster: ClusterContext, testNamespace: string): Promise<void> {
  const saName = 'kubesdk-test-app-sa';
  const rbName = 'kubesdk-test-app-rb';
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${testNamespace}/serviceaccounts`, {
      method: 'POST',
      body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: saName, namespace: testNamespace } },
    });
  } catch { /* already exists */ }
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, '/apis/rbac.authorization.k8s.io/v1/clusterrolebindings', {
      method: 'POST',
      body: {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'ClusterRoleBinding',
        metadata: { name: rbName },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' },
        subjects: [{ kind: 'ServiceAccount', name: saName, namespace: testNamespace }],
      },
    });
  } catch { /* already exists */ }
}

async function deployK8sAdminUi(cluster: ClusterContext): Promise<void> {
  const ns = 'kube-system';
  const deployName = 'kubesdk-admin-ui';
  const svcName = 'kubesdk-admin-ui-svc';
  const saName = 'kubesdk-admin-ui-sa';
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${ns}/serviceaccounts`, {
      method: 'POST',
      body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: saName, namespace: ns } },
    });
  } catch { /* exists */ }
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, '/apis/rbac.authorization.k8s.io/v1/clusterrolebindings', {
      method: 'POST',
      body: {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'ClusterRoleBinding',
        metadata: { name: 'kubesdk-admin-ui-rb' },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' },
        subjects: [{ kind: 'ServiceAccount', name: saName, namespace: ns }],
      },
    });
  } catch { /* exists */ }

  const deployBody = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: deployName, namespace: ns, labels: { 'app.kubernetes.io/managed-by': 'kubesdk', app: deployName } },
    spec: {
      replicas: 1,
      selector: { matchLabels: { app: deployName } },
      template: {
        metadata: { labels: { app: deployName } },
        spec: {
          serviceAccountName: saName,
          containers: [{
            name: 'headlamp',
            image: 'ghcr.io/headlamp-k8s/headlamp:v0.25.0',
            imagePullPolicy: 'IfNotPresent',
            args: ['-in-cluster', '-base-url=/gw/kubesdk-admin-ui-svc'],
            ports: [{ containerPort: 4466 }],
            resources: { requests: { cpu: '25m', memory: '64Mi' }, limits: { cpu: '200m', memory: '256Mi' } },
          }],
        },
      },
    },
  };
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/apis/apps/v1/namespaces/${ns}/deployments/${deployName}`, { method: 'PUT', body: deployBody });
  } catch {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/apis/apps/v1/namespaces/${ns}/deployments`, { method: 'POST', body: deployBody });
  }
  const svcBody = {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: svcName, namespace: ns, labels: { 'app.kubernetes.io/managed-by': 'kubesdk' } },
    spec: { type: 'ClusterIP', selector: { app: deployName }, ports: [{ name: 'http', port: 80, targetPort: 4466 }] },
  };
  try {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${ns}/services/${svcName}`, { method: 'PUT', body: svcBody });
  } catch {
    await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${ns}/services`, { method: 'POST', body: svcBody });
  }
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
  await ensureTestAppRbac(cluster, testNamespace);
  await deployK8sAdminUi(cluster).catch(() => {});

  const cmBody = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: htmlCmName, namespace: testNamespace, labels },
    data: {
      'server.js':
        testAppHtml ||
        `const http=require('http');http.createServer((req,res)=>{res.end('KubeSDK Test App (${testNamespace})');}).listen(8080);`,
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
          serviceAccountName: 'kubesdk-test-app-sa',
          securityContext: {
            runAsNonRoot: true,
            runAsUser: 1000,
            fsGroup: 1000,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [
            {
              name: 'test-app',
              image: 'node:20-alpine',
              imagePullPolicy: 'IfNotPresent',
              command: ['node', '/app/server.js'],
              ports: [{ containerPort: 8080 }],
              resources: {
                requests: { cpu: '10m', memory: '24Mi' },
                limits: { cpu: '150m', memory: '128Mi' },
              },
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 1000,
                allowPrivilegeEscalation: false,
                capabilities: { drop: ['ALL'] },
              },
              readinessProbe: {
                httpGet: { path: '/api/live-check', port: 8080 },
                initialDelaySeconds: 2,
                periodSeconds: 3,
              },
              livenessProbe: {
                httpGet: { path: '/api/live-check', port: 8080 },
                initialDelaySeconds: 5,
                periodSeconds: 10,
              },
              volumeMounts: [
                {
                  name: 'web-content',
                  mountPath: '/app',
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
  await ensureGatewayPortForward(cluster, testNamespace, 8088);
  return verifyTestAppInterfaces(cluster, testNamespace, interfaces);
}

async function waitForComponentPodReady(
  cluster: ClusterContext,
  namespace: string,
  deployName: string,
  timeoutMs = 60000,
  onProgress?: (status: { totalPods: number; readyPods: number; phase: string; detail?: string; elapsedSec: number }) => void,
  labelSelectorOverride?: string
): Promise<{ totalPods: number; readyPods: number; phase: string; detail?: string }> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  const selector = labelSelectorOverride || `kubesdk.dev/deployment=${deployName}`;
  let lastResult = { totalPods: 0, readyPods: 0, phase: 'Pending', detail: 'Waiting for pod scheduling...' };

  while (Date.now() < deadline) {
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    try {
      const res = (await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods?labelSelector=${encodeURIComponent(selector)}`,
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
      const totalNodes = Math.max(1, Number(input.nodesCount || 1));
      const isHa = input.topology === 'multi-zone' || input.topology === 'multi-zone-quorum';
      const servers = isHa && totalNodes >= 3 ? 3 : 1;
      const agents = input.topology === 'single-node' ? 0 : Math.max(1, totalNodes - servers);

      job.phase = `Creating k3d cluster "${slug}" (${servers} server, ${agents} agent nodes)...`;
      addJobLog(job, 'Provision Runtime', 'info', `Running k3d cluster create ${slug} --servers ${servers} --agents ${agents} --wait...`);
      try {
        await execFileAsync('k3d', ['cluster', 'create', slug, '--servers', String(servers), '--agents', String(agents), '--wait'], { timeout: 180000 });
        addJobLog(job, 'Provision Runtime', 'ok', `Created k3d cluster "${slug}" (${servers} server, ${agents} agent nodes) on Docker Desktop.`);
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

async function planAndApplyIntegrations(
  cluster: ClusterContext,
  components: DeployComponentInput[],
  job: DeploymentJob
): Promise<IntegrationLinkSpec[]> {
  const links: IntegrationLinkSpec[] = [];
  const promComp = components.find((c) => c.name.toLowerCase().includes('prometheus'));

  if (promComp) {
    const promNs = promComp.namespace?.trim() || 'platform-infra';
    await ensureNamespace(cluster, promNs, promComp.platformGroup);

    const scrapeTargets = components.map((c) => {
      const deployName = `kubesdk-${sanitizeK8sName(c.layerId)}-${sanitizeK8sName(c.name)}`.slice(0, 56);
      const svcName = `${deployName}-svc`.slice(0, 63);
      const ns = c.namespace?.trim() || 'platform-foundation';
      const port = c.port || 8080;
      return `${svcName}.${ns}.svc.cluster.local:${port}`;
    });

    const promYaml = [
      'global:',
      '  scrape_interval: 15s',
      'scrape_configs:',
      '  - job_name: prometheus',
      '    metrics_path: /gw/kubesdk-monitoring-prometheus-grafana-stack-svc/metrics',
      '    static_configs:',
      '      - targets: ["localhost:9090"]',
      '  - job_name: kubesdk-platform-components',
      '    static_configs:',
      `      - targets: ${JSON.stringify(scrapeTargets)}`,
    ].join('\n');

    const promCmBody = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'kubesdk-prometheus-config', namespace: promNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk' } },
      data: { 'prometheus.yml': promYaml },
    };
    try {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/configmaps/kubesdk-prometheus-config`, { method: 'PUT', body: promCmBody });
    } catch {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/configmaps`, { method: 'POST', body: promCmBody });
    }

    // Provision Grafana pre-wired to Prometheus datasource
    const promUrl = `http://kubesdk-monitoring-prometheus-grafana-stack-svc.${promNs}.svc.cluster.local:9090/gw/kubesdk-monitoring-prometheus-grafana-stack-svc`;
    const dsYaml = [
      'apiVersion: 1',
      'datasources:',
      '  - name: KubeSDK-Prometheus',
      '    type: prometheus',
      '    access: proxy',
      `    url: ${promUrl}`,
      '    isDefault: true',
    ].join('\n');
    const dsCm = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'kubesdk-grafana-datasource', namespace: promNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk' } },
      data: { 'prometheus.yaml': dsYaml },
    };
    try {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/configmaps/kubesdk-grafana-datasource`, { method: 'PUT', body: dsCm });
    } catch {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/configmaps`, { method: 'POST', body: dsCm });
    }

    const grafDeploy = {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'kubesdk-grafana', namespace: promNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk', app: 'kubesdk-grafana' } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: 'kubesdk-grafana' } },
        template: {
          metadata: { labels: { app: 'kubesdk-grafana' } },
          spec: {
            securityContext: { runAsNonRoot: true, runAsUser: 472, fsGroup: 472, seccompProfile: { type: 'RuntimeDefault' } },
            containers: [{
              name: 'grafana',
              image: 'grafana/grafana:10.4.0',
              imagePullPolicy: 'IfNotPresent',
              ports: [{ containerPort: 3000 }],
              env: [
                { name: 'GF_SERVER_ROOT_URL', value: '%(protocol)s://%(domain)s/gw/kubesdk-grafana-svc/' },
                { name: 'GF_SERVER_SERVE_FROM_SUB_PATH', value: 'true' },
                { name: 'GF_AUTH_ANONYMOUS_ENABLED', value: 'true' },
                { name: 'GF_AUTH_ANONYMOUS_ORG_ROLE', value: 'Admin' },
              ],
              resources: { requests: { cpu: '50m', memory: '128Mi' }, limits: { cpu: '250m', memory: '256Mi' } },
              securityContext: { runAsNonRoot: true, runAsUser: 472, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
              volumeMounts: [{ name: 'ds', mountPath: '/etc/grafana/provisioning/datasources', readOnly: true }],
            }],
            volumes: [{ name: 'ds', configMap: { name: 'kubesdk-grafana-datasource' } }],
          },
        },
      },
    };
    try {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/apis/apps/v1/namespaces/${promNs}/deployments/kubesdk-grafana`, { method: 'PUT', body: grafDeploy });
    } catch {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/apis/apps/v1/namespaces/${promNs}/deployments`, { method: 'POST', body: grafDeploy });
    }
    const grafSvc = {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'kubesdk-grafana-svc', namespace: promNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk' } },
      spec: { type: 'ClusterIP', selector: { app: 'kubesdk-grafana' }, ports: [{ name: 'http', port: 3000, targetPort: 3000 }] },
    };
    try {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/services/kubesdk-grafana-svc`, { method: 'PUT', body: grafSvc });
    } catch {
      await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, `/api/v1/namespaces/${promNs}/services`, { method: 'POST', body: grafSvc });
    }

    links.push({
      id: 'grafana-to-prom',
      source: 'Grafana UI (kubesdk-grafana-svc)',
      target: 'Prometheus',
      type: 'Provisioned Datasource (KubeSDK-Prometheus)',
      endpoint: `kubesdk-monitoring-prometheus-grafana-stack-svc.${promNs}.svc.cluster.local:9090`,
    });
    for (const target of scrapeTargets) {
      links.push({
        id: `prom-scrape-${target}`,
        source: 'Prometheus',
        target,
        type: 'Scrape Target (/metrics)',
        endpoint: target,
      });
    }
    addJobLog(job, 'Integration Plan', 'ok', `Planned & provisioned Prometheus (${scrapeTargets.length} scrape targets) + Grafana datasource integration.`);
  }

  return links;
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

    // Analyze & plan cross-component background integrations before deploying components
    job.phase = 'Planning cross-component integrations...';
    const integrationLinks = await planAndApplyIntegrations(updated, input.components, job).catch(() => [] as IntegrationLinkSpec[]);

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
        const isArgoComp = compInput.name.toLowerCase().includes('argo');
        const podStats = await waitForComponentPodReady(
          updated,
          compStatus.namespace,
          deployName,
          isArgoComp ? 90000 : 60000,
          (prog) => {
            compStatus.totalPods = prog.totalPods;
            compStatus.readyPods = prog.readyPods;
            compStatus.message = `Pod ${prog.phase} (${prog.readyPods}/${prog.totalPods} ready, ${prog.elapsedSec}s)${prog.detail ? ` — ${prog.detail}` : ''}`;
          },
          isArgoComp ? 'app.kubernetes.io/name=argocd-server' : undefined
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
      const testIfaces = [...(input.testInterfaces || [])];
      const hasProm = input.components.some((c) => c.name.toLowerCase().includes('prometheus'));
      if (hasProm && !testIfaces.some((i) => i.serviceName === 'kubesdk-grafana-svc')) {
        const promComp = input.components.find((c) => c.name.toLowerCase().includes('prometheus'));
        const promNs = promComp?.namespace?.trim() || 'platform-infra';
        testIfaces.push({
          id: 'monitoring:grafana',
          name: 'Grafana Dashboard (Integrated)',
          layerId: 'monitoring',
          layerName: 'Observability & Monitoring',
          platformGroup: 'Infra',
          namespace: promNs,
          serviceName: 'kubesdk-grafana-svc',
          dnsName: `kubesdk-grafana-svc.${promNs}.svc.cluster.local`,
          port: 3000,
          protocol: 'http',
          hasWebUi: true,
        });
      }
      job.phase = `Deploying Test App in ns/${testNs} (${testIfaces.length} interfaces)...`;
      addJobLog(job, 'Test App', 'info', `Deploying kubesdk-test-app in namespace "${testNs}" wired to ${testIfaces.length} platform interface(s)...`);
      try {
        const sampleCode = input.testSampleCode || generateSampleCodeForLanguage(input.testLanguage || 'python', testIfaces, testNs);
        const serverJs = generateTestAppServerJs(testIfaces, testNs, sampleCode, input.testLanguage || 'python', integrationLinks);
        const testStatus = await deployTestAppInCluster(
          updated,
          testNs,
          testIfaces,
          serverJs,
          sampleCode,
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

export async function execKubectlCommand(
  cluster: ClusterContext,
  rawCommand: string
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return { ok: false, stdout: '', stderr: 'Empty command', exitCode: 1 };
  }
  if (/[;&|`$<>]/.test(trimmed)) {
    return { ok: false, stdout: '', stderr: 'Shell metacharacters (;, &, |, `, $, <, >) are not allowed.', exitCode: 1 };
  }
  const tokens = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((t) => t.replace(/^["']|["']$/g, '')) || [];
  const args = tokens[0] === 'kubectl' ? tokens.slice(1) : tokens;
  if (args.length === 0) {
    return { ok: false, stdout: '', stderr: 'Provide a kubectl subcommand (e.g. get pods -A)', exitCode: 1 };
  }
  const hasContext = args.some((a) => a === '--context' || a.startsWith('--context='));
  const finalArgs = !hasContext && cluster.name ? ['--context', cluster.name, ...args] : args;
  try {
    const { stdout, stderr } = await execFileAsync('kubectl', finalArgs, { timeout: 15000, maxBuffer: 1024 * 1024 });
    defaultAuditLog.record('cluster.kubectl.console', { clusterId: cluster.id, command: `kubectl ${finalArgs.join(' ')}` });
    return { ok: true, stdout: stdout || '(no output)', stderr: stderr || '', exitCode: 0 };
  } catch (err: any) {
    return {
      ok: false,
      stdout: err?.stdout || '',
      stderr: err?.stderr || err?.message || 'kubectl failed',
      exitCode: typeof err?.code === 'number' ? err.code : 1,
    };
  }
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
