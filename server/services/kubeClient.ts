import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import yaml from 'js-yaml';

const execFileAsync = promisify(execFile);
import { ClusterContext, CloudProviderType } from '../../src/types/analyzer';
import { defaultVault } from './vault';
import { K8sResource } from './topology';

interface KubeconfigDoc {
  clusters?: Array<{
    name: string;
    cluster?: {
      server?: string;
      'certificate-authority-data'?: string;
      'insecure-skip-tls-verify'?: boolean;
    };
  }>;
  contexts?: Array<{
    name: string;
    context?: { cluster?: string; user?: string; namespace?: string };
  }>;
  users?: Array<{
    name: string;
    user?: {
      token?: string;
      'client-certificate-data'?: string;
      'client-key-data'?: string;
      exec?: { command?: string };
      'auth-provider'?: { name?: string };
    };
  }>;
  'current-context'?: string;
}

export class ClusterRegistry {
  private readonly filePath: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk')) {
    this.filePath = path.join(storeDir, 'clusters.json');
  }

  list(): ClusterContext[] {
    if (!fs.existsSync(this.filePath)) return [];
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as ClusterContext[];
    } catch {
      return [];
    }
  }

  saveAll(clusters: ClusterContext[]): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.filePath, JSON.stringify(clusters, null, 2), { mode: 0o600 });
  }

  upsert(ctx: ClusterContext): ClusterContext[] {
    const all = this.list().filter((c) => c.id !== ctx.id);
    const next = [...all, ctx];
    this.saveAll(next);
    return next;
  }

  remove(id: string): ClusterContext[] {
    const next = this.list().filter((c) => c.id !== id);
    this.saveAll(next);
    defaultVault.deleteSecret(`cluster-token-${id}`);
    defaultVault.deleteSecret(`cluster-mtls-${id}`);
    return next;
  }
}

export const defaultClusterRegistry = new ClusterRegistry();

/**
 * Parses a kubeconfig YAML into ClusterContext entries.
 * When `persistSecrets` is true, tokens and mTLS keypairs are stored in the AES-256-GCM vault.
 */
export function parseKubeconfigYaml(kubeconfigYaml: string, persistSecrets = true): ClusterContext[] {
  const doc = yaml.load(kubeconfigYaml) as KubeconfigDoc | null;
  if (!doc || typeof doc !== 'object') {
    throw new Error('Invalid kubeconfig YAML');
  }

  const clusterMap = new Map<string, { server: string; ca?: string; insecure?: boolean }>();
  for (const c of doc.clusters || []) {
    if (c.name && c.cluster?.server) {
      clusterMap.set(c.name, {
        server: c.cluster.server,
        ca: c.cluster['certificate-authority-data'],
        insecure: c.cluster['insecure-skip-tls-verify'],
      });
    }
  }

  const userMap = new Map<string, NonNullable<KubeconfigDoc['users']>[number]['user']>();
  for (const u of doc.users || []) {
    if (u.name && u.user) userMap.set(u.name, u.user);
  }

  const contexts: ClusterContext[] = [];
  for (const ctx of doc.contexts || []) {
    const clusterName = ctx.context?.cluster || ctx.name;
    const clusterInfo = clusterMap.get(clusterName);
    const apiServerUrl = clusterInfo?.server || '';
    const id = `kubeconfig-${ctx.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const userInfo = ctx.context?.user ? userMap.get(ctx.context.user) : undefined;

    let authMethod: ClusterContext['authMethod'] = 'token';
    if (userInfo?.['client-certificate-data'] && userInfo?.['client-key-data']) {
      authMethod = 'mtls';
    } else if (userInfo?.exec || userInfo?.['auth-provider']) {
      authMethod = 'exec-oidc';
    }

    if (persistSecrets) {
      if (userInfo?.token) {
        defaultVault.setSecret(`cluster-token-${id}`, userInfo.token);
      }
      if (userInfo?.['client-certificate-data'] && userInfo?.['client-key-data']) {
        defaultVault.setSecret(
          `cluster-mtls-${id}`,
          JSON.stringify({
            cert: userInfo['client-certificate-data'],
            key: userInfo['client-key-data'],
            ca: clusterInfo?.ca,
          })
        );
      }
    }

    const isLocal =
      apiServerUrl.includes('127.0.0.1') ||
      apiServerUrl.includes('localhost') ||
      apiServerUrl.includes('0.0.0.0') ||
      ctx.name.includes('kind') ||
      ctx.name.includes('k3d') ||
      ctx.name.includes('minikube') ||
      ctx.name.includes('docker-desktop');

    contexts.push({
      id,
      name: ctx.name,
      vector: 'kubeconfig',
      apiServerUrl,
      authMethod,
      environment: isLocal ? 'local' : 'staging',
      namespaces: ctx.context?.namespace ? [ctx.context.namespace] : ['default'],
      connected: Boolean(apiServerUrl),
      lastCheckedAt: new Date().toISOString(),
    });
  }

  return contexts;
}

/**
 * Discovers cluster contexts from $KUBECONFIG or ~/.kube/config without persisting secrets until imported.
 */
export function discoverLocalKubeconfig(): {
  pathsChecked: string[];
  contexts: ClusterContext[];
} {
  const rawEnv = process.env.KUBECONFIG;
  const candidates = rawEnv
    ? rawEnv.split(path.delimiter).filter(Boolean)
    : [path.join(os.homedir(), '.kube', 'config')];

  const pathsChecked: string[] = [];
  const contexts: ClusterContext[] = [];

  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      pathsChecked.push(p);
      try {
        const content = fs.readFileSync(p, 'utf8');
        contexts.push(...parseKubeconfigYaml(content, false));
      } catch {
        // Skip malformed kubeconfig file
      }
    }
  }

  return { pathsChecked, contexts };
}

/**
 * Imports specific context names from local $KUBECONFIG / ~/.kube/config and stores their credentials in the vault.
 */
export function importLocalKubeconfigContexts(selectedNames?: string[]): ClusterContext[] {
  const rawEnv = process.env.KUBECONFIG;
  const candidates = rawEnv
    ? rawEnv.split(path.delimiter).filter(Boolean)
    : [path.join(os.homedir(), '.kube', 'config')];

  const imported: ClusterContext[] = [];
  for (const p of candidates) {
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
    try {
      const content = fs.readFileSync(p, 'utf8');
      const all = parseKubeconfigYaml(content, false);
      const wanted = selectedNames
        ? all.filter((c) => selectedNames.includes(c.name))
        : all;

      if (wanted.length > 0) {
        // Persist secrets only for the imported contexts
        const persisted = parseKubeconfigYaml(content, true).filter((c) =>
          wanted.some((w) => w.name === c.name)
        );
        for (const ctx of persisted) {
          defaultClusterRegistry.upsert(ctx);
          imported.push(ctx);
        }
      }
    } catch {
      // Skip invalid file
    }
  }
  return imported;
}

export function detectInClusterContext(): ClusterContext | null {
  const tokenPath = '/var/run/secrets/kubernetes.io/serviceaccount/token';
  const host = process.env.KUBERNETES_SERVICE_HOST;
  const port = process.env.KUBERNETES_SERVICE_PORT || '443';
  if (!host || !fs.existsSync(tokenPath)) return null;

  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  const id = 'in-cluster-sa';
  defaultVault.setSecret(`cluster-token-${id}`, token);
  return {
    id,
    name: 'in-cluster',
    vector: 'in-cluster',
    authMethod: 'in-cluster',
    apiServerUrl: `https://${host}:${port}`,
    environment: 'production',
    connected: true,
    lastCheckedAt: new Date().toISOString(),
  };
}

export function createCloudAutodiscoveryContext(params: {
  name: string;
  cloudProvider: CloudProviderType;
  region: string;
  apiServerUrl: string;
  environment?: 'local' | 'staging' | 'production';
}): ClusterContext {
  return {
    id: `cloud-${params.cloudProvider}-${params.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    name: params.name,
    vector: 'cloud-autodiscovery',
    authMethod: 'exec-oidc',
    cloudProvider: params.cloudProvider,
    region: params.region,
    apiServerUrl: params.apiServerUrl,
    environment: params.environment || 'production',
    connected: true,
    lastCheckedAt: new Date().toISOString(),
  };
}

export async function executeRbacK8sRequest(
  clusterId: string,
  apiServerUrl: string,
  apiPath: string,
  options: { method?: string; body?: unknown; contentType?: string } = {}
): Promise<unknown> {
  const token = defaultVault.getSecret(`cluster-token-${clusterId}`);
  const mtlsRaw = defaultVault.getSecret(`cluster-mtls-${clusterId}`);
  let mtls: { cert?: string; key?: string; ca?: string } | null = null;
  if (mtlsRaw) {
    try {
      mtls = JSON.parse(mtlsRaw) as { cert?: string; key?: string; ca?: string };
    } catch {
      mtls = null;
    }
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const payload = options.body
    ? typeof options.body === 'string'
      ? options.body
      : JSON.stringify(options.body)
    : undefined;

  if (options.contentType) headers['Content-Type'] = options.contentType;
  else if (payload) headers['Content-Type'] = 'application/json';
  if (payload) headers['Content-Length'] = String(Buffer.byteLength(payload));

  const fullUrl = new URL(`${apiServerUrl.replace(/\/+$/, '')}${apiPath}`);
  const isHttps = fullUrl.protocol === 'https:';

  return new Promise((resolve, reject) => {
    const reqOptions: https.RequestOptions = {
      protocol: fullUrl.protocol,
      hostname: fullUrl.hostname,
      port: fullUrl.port || (isHttps ? 443 : 80),
      path: `${fullUrl.pathname}${fullUrl.search}`,
      method: options.method || 'GET',
      headers,
      timeout: 8000,
    };

    if (isHttps) {
      if (mtls?.cert) reqOptions.cert = Buffer.from(mtls.cert, 'base64');
      if (mtls?.key) reqOptions.key = Buffer.from(mtls.key, 'base64');
      if (mtls?.ca) reqOptions.ca = Buffer.from(mtls.ca, 'base64');
      reqOptions.rejectUnauthorized = false;
    }

    const transport = isHttps ? https : http;
    const req = transport.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode || 500;
        if (status < 200 || status >= 300) {
          reject(new Error(`K8s API (${status}): ${text || res.statusMessage || 'Error'}`));
          return;
        }
        try {
          resolve(text ? JSON.parse(text) : {});
        } catch {
          resolve(text);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('K8s API request timed out'));
    });
    req.on('error', (err) => reject(err));

    if (payload) req.write(payload);
    req.end();
  });
}

export interface ClusterProbeResult {
  reachable: boolean;
  latencyMs: number;
  k8sVersion?: string;
  namespaceCount?: number;
  nodeCount?: number;
  namespaces?: string[];
  error?: string;
}

/**
 * Probes a cluster's /version, /api/v1/namespaces, and /api/v1/nodes endpoints
 * using the operator's stored RBAC credentials.
 */
export async function probeClusterHealth(cluster: ClusterContext): Promise<ClusterProbeResult> {
  const start = Date.now();
  try {
    const versionInfo = (await executeRbacK8sRequest(
      cluster.id,
      cluster.apiServerUrl,
      '/version'
    )) as { gitVersion?: string };

    let namespaces: string[] = [];
    let nodeCount = 0;

    try {
      const nsList = (await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        '/api/v1/namespaces'
      )) as { items?: Array<{ metadata?: { name?: string } }> };
      namespaces = (nsList.items || []).map((n) => n.metadata?.name || '').filter(Boolean);
    } catch {
      // RBAC may restrict cluster-wide namespace listing
    }

    try {
      const nodeList = (await executeRbacK8sRequest(
        cluster.id,
        cluster.apiServerUrl,
        '/api/v1/nodes'
      )) as { items?: unknown[] };
      nodeCount = (nodeList.items || []).length;
    } catch {
      // RBAC may restrict node listing
    }

    return {
      reachable: true,
      latencyMs: Date.now() - start,
      k8sVersion: versionInfo.gitVersion,
      namespaceCount: namespaces.length || undefined,
      nodeCount: nodeCount || undefined,
      namespaces: namespaces.length > 0 ? namespaces : undefined,
    };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Cluster unreachable',
    };
  }
}

export interface ClusterSnapshotData {
  clusterId: string;
  clusterName: string;
  fetchedAt: string;
  version: {
    gitVersion?: string;
    platform?: string;
    goVersion?: string;
  };
  nodes: K8sResource[];
  namespaces: K8sResource[];
  pods: K8sResource[];
  deployments: K8sResource[];
  statefulSets: K8sResource[];
  daemonSets: K8sResource[];
  replicaSets: K8sResource[];
  jobs: K8sResource[];
  cronJobs: K8sResource[];
  services: K8sResource[];
  ingresses: K8sResource[];
  pvcs: K8sResource[];
  storageClasses: K8sResource[];
  configMaps: K8sResource[];
  secrets: K8sResource[];
  events: K8sResource[];
}

/**
 * Fetches a comprehensive, RBAC-scoped live snapshot of all cluster resources
 * (matching Headlamp's cluster inventory) in parallel.
 * Secret data values are redacted to key names only.
 */
export async function fetchClusterSnapshot(
  cluster: ClusterContext,
  namespace?: string
): Promise<ClusterSnapshotData> {
  const nsPrefix = namespace && namespace !== 'all' ? `/namespaces/${encodeURIComponent(namespace)}` : '';

  const safeList = async (apiPath: string): Promise<K8sResource[]> => {
    try {
      const res = (await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath)) as {
        items?: K8sResource[];
      };
      return Array.isArray(res.items) ? res.items : [];
    } catch {
      return [];
    }
  };

  const safeVersion = async () => {
    try {
      return (await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, '/version')) as {
        gitVersion?: string;
        platform?: string;
        goVersion?: string;
      };
    } catch {
      return {};
    }
  };

  const [
    version,
    nodes,
    namespaces,
    pods,
    deployments,
    statefulSets,
    daemonSets,
    replicaSets,
    jobs,
    cronJobs,
    services,
    ingresses,
    pvcs,
    storageClasses,
    configMaps,
    rawSecrets,
    events,
  ] = await Promise.all([
    safeVersion(),
    safeList('/api/v1/nodes'),
    safeList('/api/v1/namespaces'),
    safeList(`/api/v1${nsPrefix}/pods`),
    safeList(`/apis/apps/v1${nsPrefix}/deployments`),
    safeList(`/apis/apps/v1${nsPrefix}/statefulsets`),
    safeList(`/apis/apps/v1${nsPrefix}/daemonsets`),
    safeList(`/apis/apps/v1${nsPrefix}/replicasets`),
    safeList(`/apis/batch/v1${nsPrefix}/jobs`),
    safeList(`/apis/batch/v1${nsPrefix}/cronjobs`),
    safeList(`/api/v1${nsPrefix}/services`),
    safeList(`/apis/networking.k8s.io/v1${nsPrefix}/ingresses`),
    safeList(`/api/v1${nsPrefix}/persistentvolumeclaims`),
    safeList('/apis/storage.k8s.io/v1/storageclasses'),
    safeList(`/api/v1${nsPrefix}/configmaps`),
    safeList(`/api/v1${nsPrefix}/secrets`),
    safeList(`/api/v1${nsPrefix}/events`),
  ]);

  // Redact secret values — expose key names only
  const secrets = rawSecrets.map((s) => {
    const keys = s.data && typeof s.data === 'object' ? Object.keys(s.data) : [];
    return {
      ...s,
      data: Object.fromEntries(keys.map((k) => [k, '<REDACTED>'])),
    };
  });

  return {
    clusterId: cluster.id,
    clusterName: cluster.name,
    fetchedAt: new Date().toISOString(),
    version,
    nodes,
    namespaces,
    pods,
    deployments,
    statefulSets,
    daemonSets,
    replicaSets,
    jobs,
    cronJobs,
    services,
    ingresses,
    pvcs,
    storageClasses,
    configMaps,
    secrets,
    events,
  };
}

export async function fetchPodLogs(
  cluster: ClusterContext,
  namespace: string,
  podName: string,
  container?: string,
  tailLines = 200
): Promise<string> {
  const params = new URLSearchParams({ tailLines: String(tailLines) });
  if (container) params.set('container', container);
  const apiPath = `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(podName)}/log?${params.toString()}`;
  const result = await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath);
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2);
}

const CORE_KINDS = new Map<string, { plural: string; namespaced: boolean }>([
  ['Namespace', { plural: 'namespaces', namespaced: false }],
  ['Node', { plural: 'nodes', namespaced: false }],
  ['Pod', { plural: 'pods', namespaced: true }],
  ['Service', { plural: 'services', namespaced: true }],
  ['ConfigMap', { plural: 'configmaps', namespaced: true }],
  ['Secret', { plural: 'secrets', namespaced: true }],
  ['PersistentVolumeClaim', { plural: 'persistentvolumeclaims', namespaced: true }],
  ['Event', { plural: 'events', namespaced: true }],
]);

const GROUPED_KINDS = new Map<string, { group: string; plural: string; namespaced: boolean }>([
  ['Deployment', { group: 'apis/apps/v1', plural: 'deployments', namespaced: true }],
  ['StatefulSet', { group: 'apis/apps/v1', plural: 'statefulsets', namespaced: true }],
  ['DaemonSet', { group: 'apis/apps/v1', plural: 'daemonsets', namespaced: true }],
  ['ReplicaSet', { group: 'apis/apps/v1', plural: 'replicasets', namespaced: true }],
  ['Job', { group: 'apis/batch/v1', plural: 'jobs', namespaced: true }],
  ['CronJob', { group: 'apis/batch/v1', plural: 'cronjobs', namespaced: true }],
  ['Ingress', { group: 'apis/networking.k8s.io/v1', plural: 'ingresses', namespaced: true }],
  ['NetworkPolicy', { group: 'apis/networking.k8s.io/v1', plural: 'networkpolicies', namespaced: true }],
  ['StorageClass', { group: 'apis/storage.k8s.io/v1', plural: 'storageclasses', namespaced: false }],
  ['HorizontalPodAutoscaler', { group: 'apis/autoscaling/v2', plural: 'horizontalpodautoscalers', namespaced: true }],
  ['PodDisruptionBudget', { group: 'apis/policy/v1', plural: 'poddisruptionbudgets', namespaced: true }],
]);

export function resolveResourceApiPath(kind: string, namespace?: string, name?: string): string {
  const ns = namespace || 'default';
  const suffix = name ? `/${encodeURIComponent(name)}` : '';

  const core = CORE_KINDS.get(kind);
  if (core) {
    return core.namespaced
      ? `/api/v1/namespaces/${encodeURIComponent(ns)}/${core.plural}${suffix}`
      : `/api/v1/${core.plural}${suffix}`;
  }

  const grouped = GROUPED_KINDS.get(kind);
  if (grouped) {
    return grouped.namespaced
      ? `/${grouped.group}/namespaces/${encodeURIComponent(ns)}/${grouped.plural}${suffix}`
      : `/${grouped.group}/${grouped.plural}${suffix}`;
  }

  throw new Error(`Unsupported Kubernetes resource kind: ${kind}`);
}

export async function applyResourceYaml(
  cluster: ClusterContext,
  yamlText: string,
  mode: 'create' | 'update'
): Promise<unknown> {
  const doc = yaml.load(yamlText) as K8sResource | null;
  if (!doc || !doc.kind || !doc.metadata?.name) {
    throw new Error('Manifest must include kind and metadata.name');
  }
  const ns = doc.metadata.namespace || 'default';
  const apiPath =
    mode === 'create'
      ? resolveResourceApiPath(doc.kind, ns)
      : resolveResourceApiPath(doc.kind, ns, doc.metadata.name);

  return executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath, {
    method: mode === 'create' ? 'POST' : 'PUT',
    body: doc,
  });
}

export async function deleteClusterResource(
  cluster: ClusterContext,
  kind: string,
  namespace: string | undefined,
  name: string
): Promise<unknown> {
  const apiPath = resolveResourceApiPath(kind, namespace, name);
  return executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath, {
    method: 'DELETE',
  });
}

export async function patchClusterResource(
  cluster: ClusterContext,
  kind: string,
  namespace: string | undefined,
  name: string,
  patchBody: Record<string, unknown>
): Promise<unknown> {
  const apiPath = resolveResourceApiPath(kind, namespace, name);
  return executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath, {
    method: 'PATCH',
    body: patchBody,
    contentType: 'application/merge-patch+json',
  });
}

/**
 * Adds agent nodes to a local k3d cluster via `k3d node create`.
 */
export async function addK3dAgentNodes(
  clusterName: string,
  count = 1
): Promise<{ stdout: string; nodeName: string }> {
  const k3dName = clusterName.replace(/^k3d-/, '');
  if (!/^[a-zA-Z0-9_-]+$/.test(k3dName)) {
    throw new Error(`Invalid k3d cluster name: ${clusterName}`);
  }
  const safeCount = Math.max(1, Math.min(5, Math.floor(count)));
  const nodeName = `${k3dName}-agent-extra-${Date.now().toString().slice(-4)}`;
  const { stdout } = await execFileAsync('k3d', [
    'node',
    'create',
    nodeName,
    '--cluster',
    k3dName,
    '--role',
    'agent',
    '--replicas',
    String(safeCount),
  ]);
  return { stdout: stdout.trim(), nodeName };
}

/**
 * Pulls live resources from a connected cluster (RBAC-scoped) for KubeView diagnostics & topology.
 */
export async function fetchLiveClusterResources(
  cluster: ClusterContext,
  namespace?: string
): Promise<K8sResource[]> {
  const nsPrefix = namespace ? `/namespaces/${encodeURIComponent(namespace)}` : '';
  const endpoints: Array<{ path: string; kind: string }> = [
    { path: `/api/v1${nsPrefix}/pods`, kind: 'Pod' },
    { path: `/api/v1${nsPrefix}/services`, kind: 'Service' },
    { path: `/api/v1${nsPrefix}/persistentvolumeclaims`, kind: 'PersistentVolumeClaim' },
    { path: `/api/v1${nsPrefix}/events`, kind: 'Event' },
    { path: `/apis/apps/v1${nsPrefix}/deployments`, kind: 'Deployment' },
    { path: `/apis/networking.k8s.io/v1${nsPrefix}/ingresses`, kind: 'Ingress' },
    { path: '/api/v1/nodes', kind: 'Node' },
  ];

  const resources: K8sResource[] = [];
  for (const ep of endpoints) {
    try {
      const list = (await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, ep.path)) as {
        items?: K8sResource[];
      };
      if (Array.isArray(list.items)) {
        for (const item of list.items) {
          resources.push(item.kind ? item : { ...item, kind: ep.kind });
        }
      }
    } catch {
      // Skip endpoints forbidden by operator RBAC
    }
  }
  return resources;
}
