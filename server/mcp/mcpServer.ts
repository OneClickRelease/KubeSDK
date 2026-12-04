import { CORE_ANALYZERS, OPTIONAL_ANALYZERS } from '../../src/types/analyzer';
import { defaultClusterRegistry } from '../services/kubeClient';
import { defaultConfigStore } from '../services/configStore';
import { runDiagnosticScan } from '../services/analyzers';
import { parseManifestsYaml, buildTopologyAndValidate } from '../services/topology';

export const MCP_TOOLS = [
  { name: 'scan_cluster', description: 'Run automated diagnostic scan across core and optional analyzers.' },
  { name: 'scan_manifests_yaml', description: 'Validate and diagnose raw Kubernetes YAML manifests.' },
  { name: 'get_topology_graph', description: 'Build app-centric relational topology graph.' },
  { name: 'list_clusters', description: 'List registered cluster contexts.' },
  { name: 'get_pod_status', description: 'Inspect Pod container statuses and restart reasons.' },
  { name: 'get_resource_yaml', description: 'Retrieve sanitized resource YAML manifest.' },
  { name: 'extract_pod_logs', description: 'Extract container stdout/stderr logs.' },
  { name: 'diff_manifests', description: 'Compare two Kubernetes manifest states.' },
  { name: 'dry_run_manifest', description: 'Perform server-side dry-run validation against K8s API.' },
  { name: 'list_analyzers', description: 'List core, optional, and custom gRPC analyzers.' },
  { name: 'get_ai_config', description: 'Inspect active AI backend and anonymization policy.' },
  { name: 'export_diagnostic_dump', description: 'Generate timestamped JSON diagnostic dump.' },
] as const;

export const MCP_RESOURCES = [
  { uri: 'kubesdk://cluster/health-summary', name: 'Cluster Health Summary' },
  { uri: 'kubesdk://analyzers/matrix', name: 'Active Analyzer Matrix' },
  { uri: 'kubesdk://cluster/node-topology', name: 'Node Topology Description' },
] as const;

export const MCP_PROMPTS = [
  {
    name: 'diagnose_workload_startup',
    description: 'Guided troubleshooting for CrashLoopBackOff, ImagePullBackOff, and probe failures.',
  },
  {
    name: 'diagnose_ingress_routing',
    description: 'Guided troubleshooting for Ingress/Gateway host collisions and missing Services.',
  },
  {
    name: 'diagnose_storage_mount',
    description: 'Guided troubleshooting for unbound PVCs and StorageClass mismatches.',
  },
] as const;

export async function handleMcpJsonRpc(request: {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}) {
  const { id = null, method, params = {} } = request;

  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  if (method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES } };
  if (method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: MCP_PROMPTS } };

  if (method === 'resources/read') {
    const uri = String(params.uri || '');
    if (uri === 'kubesdk://analyzers/matrix') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ core: CORE_ANALYZERS, optional: OPTIONAL_ANALYZERS }) }],
        },
      };
    }
    if (uri === 'kubesdk://cluster/health-summary') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ clusters: defaultClusterRegistry.list() }) }],
        },
      };
    }
  }

  if (method === 'tools/call') {
    const name = String(params.name || '');
    const args = (params.arguments || {}) as Record<string, unknown>;
    if (name === 'list_clusters') {
      return { jsonrpc: '2.0', id, result: { content: defaultClusterRegistry.list() } };
    }
    if (name === 'list_analyzers') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: {
            core: CORE_ANALYZERS,
            optional: OPTIONAL_ANALYZERS,
            custom: defaultConfigStore.load().customAnalyzers,
          },
        },
      };
    }
    if (name === 'scan_manifests_yaml') {
      const resources = parseManifestsYaml(String(args.yaml || ''));
      const scan = await runDiagnosticScan({
        clusterName: String(args.clusterName || 'mcp-manifests'),
        resources,
        aiConfig: defaultConfigStore.load(),
        enableAiEnrichment: false,
      });
      return { jsonrpc: '2.0', id, result: { content: scan } };
    }
    if (name === 'get_topology_graph') {
      const resources = parseManifestsYaml(String(args.yaml || ''));
      return { jsonrpc: '2.0', id, result: { content: buildTopologyAndValidate(resources) } };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported MCP method or parameters: ${method}` },
  };
}
