import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { ClusterContext, CloudProviderType } from '../../src/types/analyzer';
import { defaultVault } from './vault';

interface KubeconfigDoc {
  clusters?: Array<{ name: string; cluster?: { server?: string } }>;
  contexts?: Array<{ name: string; context?: { cluster?: string; user?: string; namespace?: string } }>;
  users?: Array<{ name: string; user?: { token?: string; 'client-certificate-data'?: string } }>;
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
    return next;
  }
}

export const defaultClusterRegistry = new ClusterRegistry();

export function parseKubeconfigYaml(kubeconfigYaml: string): ClusterContext[] {
  const doc = yaml.load(kubeconfigYaml) as KubeconfigDoc | null;
  if (!doc || typeof doc !== 'object') {
    throw new Error('Invalid kubeconfig YAML');
  }

  const clusterMap = new Map<string, string>();
  for (const c of doc.clusters || []) {
    if (c.name && c.cluster?.server) clusterMap.set(c.name, c.cluster.server);
  }

  const userTokenMap = new Map<string, string>();
  for (const u of doc.users || []) {
    if (u.name && u.user?.token) userTokenMap.set(u.name, u.user.token);
  }

  const contexts: ClusterContext[] = [];
  for (const ctx of doc.contexts || []) {
    const clusterName = ctx.context?.cluster || ctx.name;
    const apiServerUrl = clusterMap.get(clusterName) || '';
    const id = `kubeconfig-${ctx.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const token = ctx.context?.user ? userTokenMap.get(ctx.context.user) : undefined;
    if (token) {
      defaultVault.setSecret(`cluster-token-${id}`, token);
    }

    contexts.push({
      id,
      name: ctx.name,
      vector: 'kubeconfig',
      apiServerUrl,
      environment:
        apiServerUrl.includes('127.0.0.1') || apiServerUrl.includes('localhost') ? 'local' : 'staging',
      namespaces: ctx.context?.namespace ? [ctx.context.namespace] : ['default'],
      connected: Boolean(apiServerUrl),
      lastCheckedAt: new Date().toISOString(),
    });
  }

  return contexts;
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
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (options.contentType) headers['Content-Type'] = options.contentType;
  else if (options.body) headers['Content-Type'] = 'application/json';

  const url = `${apiServerUrl.replace(/\/+$/, '')}${apiPath}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body
      ? typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
      : undefined,
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`K8s API (${res.status}): ${text || res.statusText}`);
  }
  return res.json();
}
