import { Router } from 'express';
import crypto from 'crypto';
import yaml from 'js-yaml';
import { ClusterContext, CloudProviderType, AnalyzerId } from '../../src/types/analyzer';
import {
  defaultClusterRegistry,
  parseKubeconfigYaml,
  detectInClusterContext,
  createCloudAutodiscoveryContext,
  executeRbacK8sRequest,
} from '../services/kubeClient';
import { defaultVault } from '../services/vault';
import { defaultConfigStore } from '../services/configStore';
import { parseManifestsYaml, buildTopologyAndValidate, K8sResource } from '../services/topology';
import { runDiagnosticScan } from '../services/analyzers';
import { defaultRemoteCache } from '../services/remoteCache';
import { defaultAuditLog } from '../services/auditLog';

const router = Router();

router.get('/kubeview/clusters', (_req, res) => {
  res.json({ clusters: defaultClusterRegistry.list() });
});

router.post('/kubeview/clusters/kubeconfig', (req, res) => {
  const { kubeconfigYaml } = req.body as { kubeconfigYaml?: string };
  if (!kubeconfigYaml) return res.status(400).json({ error: 'kubeconfigYaml is required' });
  try {
    const parsed = parseKubeconfigYaml(kubeconfigYaml);
    for (const ctx of parsed) defaultClusterRegistry.upsert(ctx);
    defaultAuditLog.record('cluster.ingest.kubeconfig', { count: parsed.length });
    res.json({ clusters: defaultClusterRegistry.list(), added: parsed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid kubeconfig' });
  }
});

router.post('/kubeview/clusters/token', (req, res) => {
  const { name, apiServerUrl, token, environment } = req.body as {
    name?: string;
    apiServerUrl?: string;
    token?: string;
    environment?: 'local' | 'staging' | 'production';
  };
  if (!name || !apiServerUrl || !token) {
    return res.status(400).json({ error: 'name, apiServerUrl, and token are required' });
  }
  const id = `token-${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  defaultVault.setSecret(`cluster-token-${id}`, token);
  const ctx: ClusterContext = {
    id,
    name,
    vector: 'explicit-token',
    apiServerUrl,
    environment: environment || 'staging',
    connected: true,
    lastCheckedAt: new Date().toISOString(),
  };
  const clusters = defaultClusterRegistry.upsert(ctx);
  defaultAuditLog.record('cluster.ingest.token', { id, name, apiServerUrl });
  res.json({ clusters, added: ctx });
});

router.post('/kubeview/clusters/cloud', (req, res) => {
  const { name, cloudProvider, region, apiServerUrl, environment } = req.body as {
    name?: string;
    cloudProvider?: CloudProviderType;
    region?: string;
    apiServerUrl?: string;
    environment?: 'local' | 'staging' | 'production';
  };
  if (!name || !cloudProvider || !region || !apiServerUrl) {
    return res.status(400).json({ error: 'name, cloudProvider, region, and apiServerUrl are required' });
  }
  const ctx = createCloudAutodiscoveryContext({ name, cloudProvider, region, apiServerUrl, environment });
  const clusters = defaultClusterRegistry.upsert(ctx);
  defaultAuditLog.record('cluster.ingest.cloud', { id: ctx.id, cloudProvider, region });
  res.json({ clusters, added: ctx });
});

router.post('/kubeview/clusters/in-cluster', (_req, res) => {
  const ctx = detectInClusterContext();
  if (!ctx) return res.status(404).json({ error: 'In-cluster ServiceAccount environment not detected' });
  const clusters = defaultClusterRegistry.upsert(ctx);
  res.json({ clusters, added: ctx });
});

router.delete('/kubeview/clusters/:id', (req, res) => {
  const clusters = defaultClusterRegistry.remove(req.params.id);
  res.json({ clusters });
});

router.post('/kubeview/topology', (req, res) => {
  const { yamlText, resources } = req.body as { yamlText?: string; resources?: K8sResource[] };
  const parsedResources = yamlText ? parseManifestsYaml(yamlText) : resources || [];
  const topology = buildTopologyAndValidate(parsedResources);
  res.json({ topology, resourceCount: parsedResources.length });
});

router.post('/kubeview/scan', async (req, res) => {
  const {
    clusterName = 'local-manifests',
    clusterEnvironment = 'local',
    yamlText,
    resources,
    namespaceFilter,
    resourceFilter,
    enabledAnalyzers,
    enableAiEnrichment = false,
  } = req.body as {
    clusterName?: string;
    clusterEnvironment?: 'local' | 'staging' | 'production';
    yamlText?: string;
    resources?: K8sResource[];
    namespaceFilter?: string[];
    resourceFilter?: string[];
    enabledAnalyzers?: AnalyzerId[];
    enableAiEnrichment?: boolean;
  };

  try {
    const parsedResources = yamlText ? parseManifestsYaml(yamlText) : resources || [];
    const aiConfig = defaultConfigStore.load();
    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify({ clusterName, parsedResources, namespaceFilter, resourceFilter, enabledAnalyzers }))
      .digest('hex')
      .slice(0, 16);

    if (aiConfig.remoteCache.enabled) {
      const cached = defaultRemoteCache.get(cacheKey);
      if (cached) {
        return res.json({ scan: cached, cached: true, topology: buildTopologyAndValidate(parsedResources) });
      }
    }

    const scan = await runDiagnosticScan({
      clusterName,
      clusterEnvironment,
      resources: parsedResources,
      namespaceFilter,
      resourceFilter,
      enabledAnalyzers,
      aiConfig,
      enableAiEnrichment,
    });

    if (aiConfig.remoteCache.enabled) {
      defaultRemoteCache.put(cacheKey, scan, aiConfig.remoteCache);
    }

    res.json({ scan, cached: false, topology: buildTopologyAndValidate(parsedResources) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Diagnostic scan failed' });
  }
});

router.post('/kubeview/dry-run', async (req, res) => {
  const { manifestYaml, clusterId } = req.body as { manifestYaml?: string; clusterId?: string };
  if (!manifestYaml) return res.status(400).json({ error: 'manifestYaml is required' });
  try {
    const doc = yaml.load(manifestYaml) as K8sResource | null;
    if (!doc || !doc.kind || !doc.metadata?.name) {
      return res.status(400).json({ valid: false, error: 'Manifest must include kind and metadata.name' });
    }
    if (clusterId) {
      const cluster = defaultClusterRegistry.list().find((c) => c.id === clusterId);
      if (cluster?.apiServerUrl) {
        const ns = doc.metadata.namespace || 'default';
        const plural = `${doc.kind.toLowerCase()}s`;
        const apiPath = `/apis/apps/v1/namespaces/${ns}/${plural}?dryRun=All`;
        await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath, { method: 'POST', body: doc });
      }
    }
    defaultAuditLog.record('manifest.dry_run', { kind: doc.kind, name: doc.metadata.name });
    res.json({ valid: true, kind: doc.kind, name: doc.metadata.name });
  } catch (err) {
    res.status(400).json({ valid: false, error: err instanceof Error ? err.message : 'Dry-run failed' });
  }
});

router.post('/kubeview/actions', async (req, res) => {
  const { clusterId, action, targetKind, targetName, namespace = 'default' } = req.body as {
    clusterId?: string;
    action?: 'cordon' | 'uncordon' | 'restart-deployment' | 'pause-deployment';
    targetKind?: string;
    targetName?: string;
    namespace?: string;
  };
  if (!action || !targetName) return res.status(400).json({ error: 'action and targetName are required' });

  defaultAuditLog.record('workload.action', {
    clusterId: clusterId || 'local',
    action,
    targetKind: targetKind || 'Deployment',
    targetName,
    namespace,
  });

  res.json({
    ok: true,
    message: `Action "${action}" recorded for ${targetKind || 'Deployment'}/${namespace}/${targetName}.`,
  });
});

router.get('/kubeview/audit', (_req, res) => {
  res.json({ entries: defaultAuditLog.list(100), integrity: defaultAuditLog.verifyChain() });
});

export default router;
