import { Router } from 'express';
import crypto from 'crypto';
import yaml from 'js-yaml';
import { ClusterContext, CloudProviderType, AnalyzerId } from '../../src/types/analyzer';
import {
  defaultClusterRegistry,
  parseKubeconfigYaml,
  discoverLocalKubeconfig,
  importLocalKubeconfigContexts,
  detectInClusterContext,
  createCloudAutodiscoveryContext,
  executeRbacK8sRequest,
  probeClusterHealth,
  fetchLiveClusterResources,
  fetchClusterSnapshot,
  fetchPodLogs,
  applyResourceYaml,
  deleteClusterResource,
  patchClusterResource,
  resolveResourceApiPath,
  addK3dAgentNodes,
} from '../services/kubeClient';
import { generateK8sFixPatch } from '../services/aiProviders';
import { defaultVault } from '../services/vault';
import { defaultConfigStore } from '../services/configStore';
import { parseManifestsYaml, buildTopologyAndValidate, K8sResource } from '../services/topology';
import { runDiagnosticScan } from '../services/analyzers';
import { defaultRemoteCache } from '../services/remoteCache';
import { defaultAuditLog } from '../services/auditLog';
import { defaultReportStore } from '../services/reportStore';
import {
  DeployRuntime,
  destroyCluster,
  detectDeployRuntimes,
  execKubectlCommand,
  generateClusterBackup,
  getDeploymentStatus,
  getGatewayRegisteredServices,
  registerServicesToApiGateway,
  startClusterDeployment,
  TestAppInterfaceInput,
  unregisterServicesFromApiGateway,
  verifyTestAppInterfaces,
} from '../services/clusterDeployer';

const router = Router();

router.get('/kubeview/clusters', (_req, res) => {
  res.json({ clusters: defaultClusterRegistry.list() });
});

router.get('/kubeview/deploy/runtimes', async (_req, res) => {
  try {
    const data = await detectDeployRuntimes();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to detect runtimes' });
  }
});

router.post('/kubeview/deploy/start', (req, res) => {
  const body = req.body as {
    runtime?: DeployRuntime;
    clusterName?: string;
    contextName?: string;
    createNewK3d?: boolean;
    apiServerUrl?: string;
    token?: string;
    cloudProvider?: string;
    region?: string;
    topology?: string;
    nodesCount?: number;
    components?: Array<{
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
    }>;
    deployTestApp?: boolean;
    testNamespace?: string;
    testInterfaces?: TestAppInterfaceInput[];
    testAppHtml?: string;
    testSampleCode?: string;
    testLanguage?: string;
  };
  if (!body.runtime) {
    return res.status(400).json({ error: 'runtime is required (docker-desktop | rancher-desktop | oracle-vm | online-api)' });
  }
  const job = startClusterDeployment({
    runtime: body.runtime,
    clusterName: body.clusterName || 'kubesdk-cluster',
    contextName: body.contextName,
    createNewK3d: body.createNewK3d,
    apiServerUrl: body.apiServerUrl,
    token: body.token,
    cloudProvider: body.cloudProvider,
    region: body.region,
    topology: body.topology,
    nodesCount: body.nodesCount,
    components: body.components || [],
    deployTestApp: body.deployTestApp,
    testNamespace: body.testNamespace,
    testInterfaces: body.testInterfaces,
    testAppHtml: body.testAppHtml,
    testSampleCode: body.testSampleCode,
    testLanguage: body.testLanguage,
  });
  res.json({ deployment: job });
});

router.post('/kubeview/deploy/test-app/verify', async (req, res) => {
  const { clusterId, testNamespace, interfaces } = req.body as {
    clusterId?: string;
    testNamespace?: string;
    interfaces?: TestAppInterfaceInput[];
  };
  const cluster = defaultClusterRegistry.list().find((c) => c.id === clusterId);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  try {
    const status = await verifyTestAppInterfaces(cluster, testNamespace || 'test', interfaces || []);
    res.json({ testAppStatus: status });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to verify Test App interfaces' });
  }
});

router.get('/kubeview/clusters/:id/gateway', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  try {
    const data = await getGatewayRegisteredServices(cluster);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch gateway services' });
  }
});

router.post('/kubeview/clusters/:id/gateway/register', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  const { services } = req.body as {
    services?: Array<{ name: string; namespace: string; port?: number; creationTimestamp?: string }>;
  };
  if (!Array.isArray(services) || services.length === 0) {
    return res.status(400).json({ error: 'Select at least one service to register to API Gateway' });
  }
  try {
    const result = await registerServicesToApiGateway(cluster, services);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to register services to API Gateway' });
  }
});

router.post('/kubeview/clusters/:id/gateway/unregister', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  const { serviceNames } = req.body as { serviceNames?: string[] };
  if (!Array.isArray(serviceNames) || serviceNames.length === 0) {
    return res.status(400).json({ error: 'Select at least one service to unregister' });
  }
  try {
    const result = await unregisterServicesFromApiGateway(cluster, serviceNames);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to unregister services' });
  }
});

router.post('/kubeview/clusters/:id/kubectl', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  const { command } = req.body as { command?: string };
  if (!command || !command.trim()) {
    return res.status(400).json({ error: 'command is required' });
  }
  const result = await execKubectlCommand(cluster, command);
  res.json(result);
});

router.get('/kubeview/deploy/status/:id', (req, res) => {
  const job = getDeploymentStatus(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Deployment job not found' });
  }
  res.json({ deployment: job });
});

router.get('/kubeview/clusters/discover-local', (_req, res) => {
  const discovered = discoverLocalKubeconfig();
  res.json(discovered);
});

router.post('/kubeview/clusters/import-local', async (req, res) => {
  const { contextNames } = req.body as { contextNames?: string[] };
  const added = importLocalKubeconfigContexts(contextNames);
  const probedAdded: ClusterContext[] = [];
  for (const ctx of added) {
    const probe = await probeClusterHealth(ctx);
    const updated: ClusterContext = {
      ...ctx,
      connected: probe.reachable,
      latencyMs: probe.latencyMs,
      k8sVersion: probe.k8sVersion,
      nodeCount: probe.nodeCount,
      namespaceCount: probe.namespaceCount,
      namespaces: probe.namespaces || ctx.namespaces,
      lastError: probe.error,
      lastCheckedAt: new Date().toISOString(),
    };
    defaultClusterRegistry.upsert(updated);
    probedAdded.push(updated);
  }
  defaultAuditLog.record('cluster.ingest.local_kubeconfig', {
    count: probedAdded.length,
    contexts: probedAdded.map((c) => c.name),
  });
  res.json({ clusters: defaultClusterRegistry.list(), added: probedAdded });
});

router.post('/kubeview/clusters/preview-kubeconfig', (req, res) => {
  const { kubeconfigYaml } = req.body as { kubeconfigYaml?: string };
  if (!kubeconfigYaml) return res.status(400).json({ error: 'kubeconfigYaml is required' });
  try {
    const contexts = parseKubeconfigYaml(kubeconfigYaml, false);
    res.json({ contexts });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid kubeconfig' });
  }
});

router.post('/kubeview/clusters/:id/probe', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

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
  const clusters = defaultClusterRegistry.upsert(updated);
  defaultAuditLog.record('cluster.probe', {
    clusterId: cluster.id,
    reachable: probe.reachable,
    latencyMs: probe.latencyMs,
  });
  res.json({ probe, cluster: updated, clusters });
});

router.get('/kubeview/clusters/:id/snapshot', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const namespace = typeof req.query.namespace === 'string' ? req.query.namespace : undefined;
  const snapshot = await fetchClusterSnapshot(cluster, namespace);
  res.json({ snapshot });
});

router.get('/kubeview/clusters/:id/pod-logs', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const namespace = String(req.query.namespace || 'default');
  const pod = String(req.query.pod || '');
  const container = typeof req.query.container === 'string' ? req.query.container : undefined;
  if (!pod) return res.status(400).json({ error: 'pod query parameter is required' });

  try {
    const logs = await fetchPodLogs(cluster, namespace, pod, container);
    res.json({ logs });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to fetch pod logs' });
  }
});

router.post('/kubeview/clusters/:id/resources', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const { yamlText } = req.body as { yamlText?: string };
  if (!yamlText) return res.status(400).json({ error: 'yamlText is required' });

  try {
    const created = await applyResourceYaml(cluster, yamlText, 'create');
    defaultAuditLog.record('cluster.resource.create', { clusterId: cluster.id });
    res.json({ ok: true, resource: created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create resource' });
  }
});

router.put('/kubeview/clusters/:id/resources', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const { yamlText, auditReason } = req.body as { yamlText?: string; auditReason?: string };
  if (!yamlText) return res.status(400).json({ error: 'yamlText is required' });

  try {
    const updated = await applyResourceYaml(cluster, yamlText, 'update');
    defaultAuditLog.record('cluster.resource.update', { clusterId: cluster.id, reason: auditReason || 'user-update' });
    res.json({ ok: true, resource: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update resource' });
  }
});

router.delete('/kubeview/clusters/:id/resources', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const { kind, namespace, name, auditReason } = req.body as {
    kind?: string;
    namespace?: string;
    name?: string;
    auditReason?: string;
  };
  if (!kind || !name) return res.status(400).json({ error: 'kind and name are required' });

  try {
    const result = await deleteClusterResource(cluster, kind, namespace, name);
    defaultAuditLog.record('cluster.resource.delete', {
      clusterId: cluster.id,
      kind,
      namespace: namespace || 'cluster',
      name,
      reason: auditReason || 'user-delete',
    });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete resource' });
  }
});

router.post('/kubeview/clusters/:id/nodes/add', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const { count = 1 } = req.body as { count?: number };
  if (!cluster.name.startsWith('k3d-') && cluster.environment !== 'local') {
    return res.status(400).json({
      error: `Direct node provisioning is supported for local k3d clusters. For ${cluster.name}, use your cloud provider autoscaler or NodePool.`,
    });
  }

  try {
    const result = await addK3dAgentNodes(cluster.name, count);
    defaultAuditLog.record('cluster.node.add', {
      clusterId: cluster.id,
      nodeName: result.nodeName,
      count,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add k3d node' });
  }
});

router.post('/kubeview/clusters/:id/propose-fix', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  const { kind, namespace = 'default', name, issue } = req.body as {
    kind?: string;
    namespace?: string;
    name?: string;
    issue?: string;
  };
  if (!kind || !name || !issue) {
    return res.status(400).json({ error: 'kind, name, and issue are required' });
  }

  let resourceSnippet = `kind: ${kind}\nmetadata:\n  name: ${name}\n  namespace: ${namespace}`;
  try {
    const apiPath = resolveResourceApiPath(kind, namespace, name);
    const liveObj = await executeRbacK8sRequest(cluster.id, cluster.apiServerUrl, apiPath);
    resourceSnippet = yaml.dump(liveObj, { noRefs: true }).slice(0, 2200);
  } catch {
    // Use minimal identifier snippet if GET is restricted
  }

  const aiConfig = defaultConfigStore.load();
  const activeBackend = aiConfig.backends.find((b) => b.id === aiConfig.activeBackendId && b.enabled);
  const apiKey = activeBackend?.vaultSecretRef
    ? defaultVault.getSecret(activeBackend.vaultSecretRef)
    : null;

  const proposal = await generateK8sFixPatch(activeBackend, apiKey, {
    kind,
    namespace,
    name,
    issue,
    resourceSnippet,
  });

  res.json({
    kind,
    namespace,
    name,
    issue,
    ...proposal,
  });
});

router.post('/kubeview/clusters/:id/apply-fix', async (req, res) => {
  const { kind, namespace = 'default', name, patchYaml, approved, auditReason } = req.body as {
    kind?: string;
    namespace?: string;
    name?: string;
    patchYaml?: string;
    approved?: boolean;
    auditReason?: string;
  };

  if (approved !== true) {
    return res.status(400).json({ error: 'Explicit user approval (approved: true) is required before applying changes to the cluster.' });
  }
  if (!kind || !name || !patchYaml) {
    return res.status(400).json({ error: 'kind, name, and patchYaml are required' });
  }

  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });

  try {
    const patchObj = yaml.load(patchYaml) as Record<string, unknown> | null;
    if (!patchObj || typeof patchObj !== 'object') {
      return res.status(400).json({ error: 'Invalid patch YAML object' });
    }
    await patchClusterResource(cluster, kind, namespace, name, patchObj);
    defaultAuditLog.record('cluster.ai_fix.approved_apply', {
      clusterId: cluster.id,
      kind,
      namespace,
      name,
      reason: auditReason || 'user-approved-fix',
    });
    res.json({ ok: true, message: `Approved fix applied to ${kind}/${namespace}/${name}.` });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to apply fix' });
  }
});

router.post('/kubeview/clusters/kubeconfig', async (req, res) => {
  const { kubeconfigYaml } = req.body as { kubeconfigYaml?: string };
  if (!kubeconfigYaml) return res.status(400).json({ error: 'kubeconfigYaml is required' });
  try {
    const parsed = parseKubeconfigYaml(kubeconfigYaml);
    const probed: ClusterContext[] = [];
    for (const ctx of parsed) {
      const probe = await probeClusterHealth(ctx);
      const updated: ClusterContext = {
        ...ctx,
        connected: probe.reachable,
        latencyMs: probe.latencyMs,
        k8sVersion: probe.k8sVersion,
        nodeCount: probe.nodeCount,
        namespaceCount: probe.namespaceCount,
        namespaces: probe.namespaces || ctx.namespaces,
        lastError: probe.error,
        lastCheckedAt: new Date().toISOString(),
      };
      defaultClusterRegistry.upsert(updated);
      probed.push(updated);
    }
    defaultAuditLog.record('cluster.ingest.kubeconfig', { count: probed.length });
    res.json({ clusters: defaultClusterRegistry.list(), added: probed });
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
  const { auditReason } = (req.body || {}) as { auditReason?: string };
  const clusters = defaultClusterRegistry.remove(req.params.id);
  defaultAuditLog.record('cluster.disconnect', { clusterId: req.params.id, reason: auditReason || 'user-initiated' });
  res.json({ clusters });
});

router.post('/kubeview/clusters/:id/backup', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  try {
    const backup = await generateClusterBackup(cluster);
    res.json({ backup });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate cluster backup' });
  }
});

router.post('/kubeview/clusters/:id/destroy', async (req, res) => {
  const cluster = defaultClusterRegistry.list().find((c) => c.id === req.params.id);
  if (!cluster) return res.status(404).json({ error: 'Cluster context not found' });
  const { reason, comments, deleteLocalRuntime } = (req.body || {}) as {
    reason?: string;
    comments?: string;
    deleteLocalRuntime?: boolean;
  };
  if (!reason || !reason.trim()) {
    return res.status(400).json({ error: 'Destruction reason is required for audit compliance' });
  }
  try {
    const result = await destroyCluster(cluster, {
      reason: reason.trim(),
      comments: comments?.trim(),
      deleteLocalRuntime,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to destroy cluster' });
  }
});

router.post('/kubeview/topology', async (req, res) => {
  const { yamlText, resources, clusterId } = req.body as {
    yamlText?: string;
    resources?: K8sResource[];
    clusterId?: string;
  };
  let parsedResources: K8sResource[] = [];
  if (yamlText) {
    parsedResources = parseManifestsYaml(yamlText);
  } else if (resources && resources.length > 0) {
    parsedResources = resources;
  } else if (clusterId) {
    const cluster = defaultClusterRegistry.list().find((c) => c.id === clusterId);
    if (cluster) {
      parsedResources = await fetchLiveClusterResources(cluster);
    }
  }
  const topology = buildTopologyAndValidate(parsedResources);
  res.json({ topology, resourceCount: parsedResources.length });
});

router.post('/kubeview/scan', async (req, res) => {
  const {
    clusterId,
    clusterName = 'local-manifests',
    clusterEnvironment = 'local',
    yamlText,
    resources,
    namespaceFilter,
    resourceFilter,
    enabledAnalyzers,
    enableAiEnrichment = false,
  } = req.body as {
    clusterId?: string;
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
    let parsedResources: K8sResource[] = [];
    if (yamlText) {
      parsedResources = parseManifestsYaml(yamlText);
    } else if (resources && resources.length > 0) {
      parsedResources = resources;
    } else if (clusterId) {
      const cluster = defaultClusterRegistry.list().find((c) => c.id === clusterId);
      if (cluster) {
        parsedResources = await fetchLiveClusterResources(cluster, namespaceFilter?.[0]);
      }
    }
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

    const savedReport = defaultReportStore.saveScan(scan);

    res.json({
      scan,
      reportMeta: savedReport.meta,
      cached: false,
      topology: buildTopologyAndValidate(parsedResources),
    });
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
  const { clusterId, action, targetKind = 'Deployment', targetName, namespace = 'default', replicas, auditReason } = req.body as {
    clusterId?: string;
    action?:
      | 'cordon'
      | 'uncordon'
      | 'restart-deployment'
      | 'pause-deployment'
      | 'resume-deployment'
      | 'scale-deployment';
    targetKind?: string;
    targetName?: string;
    namespace?: string;
    replicas?: number;
    auditReason?: string;
  };
  if (!action || !targetName) return res.status(400).json({ error: 'action and targetName are required' });

  const cluster = clusterId ? defaultClusterRegistry.list().find((c) => c.id === clusterId) : undefined;

  try {
    if (cluster) {
      if (action === 'cordon' || action === 'uncordon') {
        await patchClusterResource(cluster, 'Node', undefined, targetName, {
          spec: { unschedulable: action === 'cordon' },
        });
      } else if (action === 'restart-deployment') {
        await patchClusterResource(cluster, targetKind, namespace, targetName, {
          spec: {
            template: {
              metadata: {
                annotations: { 'kubesdk.dev/restartedAt': new Date().toISOString() },
              },
            },
          },
        });
      } else if (action === 'pause-deployment' || action === 'resume-deployment') {
        await patchClusterResource(cluster, targetKind, namespace, targetName, {
          spec: { paused: action === 'pause-deployment' },
        });
      } else if (action === 'scale-deployment' && typeof replicas === 'number') {
        await patchClusterResource(cluster, targetKind, namespace, targetName, {
          spec: { replicas: Math.max(0, Math.floor(replicas)) },
        });
      }
    }

    defaultAuditLog.record('workload.action', {
      clusterId: clusterId || 'local',
      action,
      targetKind,
      targetName,
      namespace,
      replicas,
      reason: auditReason || 'user-action',
    });

    res.json({
      ok: true,
      message: `Executed "${action}" on ${targetKind}/${namespace}/${targetName}.`,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Action failed' });
  }
});

router.get('/kubeview/audit', (_req, res) => {
  res.json({ entries: defaultAuditLog.list(100), integrity: defaultAuditLog.verifyChain() });
});

router.get('/kubeview/reports', (req, res) => {
  const clusterName = typeof req.query.clusterName === 'string' ? req.query.clusterName : undefined;
  res.json({ reports: defaultReportStore.list(clusterName) });
});

router.get('/kubeview/reports/compare', (req, res) => {
  const baseId = String(req.query.baseId || '');
  const targetId = String(req.query.targetId || '');
  if (!baseId || !targetId) {
    return res.status(400).json({ error: 'baseId and targetId are required' });
  }
  const comparison = defaultReportStore.compare(baseId, targetId);
  if (!comparison) return res.status(404).json({ error: 'One or both reports not found' });
  res.json({ comparison });
});

router.get('/kubeview/reports/:id', (req, res) => {
  const record = defaultReportStore.get(req.params.id);
  if (!record) return res.status(404).json({ error: 'Report not found' });
  res.json({ report: record });
});

router.get('/kubeview/reports/:id/download', (req, res) => {
  const record = defaultReportStore.get(req.params.id);
  if (!record) return res.status(404).json({ error: 'Report not found' });
  res.setHeader('Content-Type', 'application/json');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="kubesdk-report-${record.meta.clusterName}-v${record.meta.version}.json"`
  );
  res.send(JSON.stringify(record, null, 2));
});

router.delete('/kubeview/reports/:id', (req, res) => {
  const { auditReason } = (req.body || {}) as { auditReason?: string };
  const deleted = defaultReportStore.delete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Report not found' });
  defaultAuditLog.record('report.delete', { reportId: req.params.id, reason: auditReason || 'user-delete' });
  res.json({ ok: true });
});

router.post('/kubeview/reports/:id/ignore', (req, res) => {
  const { findingId, ignored = true } = req.body as { findingId?: string; ignored?: boolean };
  if (!findingId) return res.status(400).json({ error: 'findingId is required' });
  const updated = defaultReportStore.setFindingIgnored(req.params.id, findingId, Boolean(ignored));
  if (!updated) return res.status(404).json({ error: 'Report not found' });
  defaultAuditLog.record('report.finding.ignore', { reportId: req.params.id, findingId, ignored });
  res.json({ report: updated });
});

export default router;
