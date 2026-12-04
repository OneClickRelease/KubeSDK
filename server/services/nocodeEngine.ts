import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';

export interface NoCodeNode {
  id: string;
  name: string;
  type: string;
  inputType?: string;
  outputType?: string;
  config?: Record<string, unknown>;
  position?: { x: number; y: number };
}

export interface NoCodeEdge {
  source: string;
  target: string;
}

export interface NoCodeWorkflowDefinition {
  name: string;
  description?: string;
  nodes: NoCodeNode[];
  edges: NoCodeEdge[];
}

export interface NoCodeConnectorDef {
  type: string;
  label: string;
  category: 'Storage' | 'Database' | 'Messaging' | 'Trigger' | 'Script' | 'Logic' | 'Sink';
  description: string;
  defaultInput?: string;
  defaultOutput?: string;
}

export const NOCODE_CONNECTORS: NoCodeConnectorDef[] = [
  { type: 'connector/s3', label: 'S3 / MinIO', category: 'Storage', description: 'Read or write files from S3, GCS, or MinIO object storage.', defaultOutput: 'records' },
  { type: 'connector/postgres', label: 'PostgreSQL', category: 'Database', description: 'Zero-copy Arrow IPC streaming to/from PostgreSQL.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'connector/kafka', label: 'Apache Kafka', category: 'Messaging', description: 'Consume or produce Kafka topics with SASL_SSL support.', defaultOutput: 'events' },
  { type: 'connector/nats', label: 'NATS JetStream', category: 'Messaging', description: 'Publish or subscribe to NATS JetStream subjects.', defaultInput: 'events', defaultOutput: 'events' },
  { type: 'trigger/webhook', label: 'Webhook', category: 'Trigger', description: 'Expose an HTTP endpoint with HMAC-SHA256 verification.', defaultOutput: 'events' },
  { type: 'trigger/cron', label: 'Cron Scheduler', category: 'Trigger', description: 'Trigger workflows on time-based schedules.', defaultOutput: 'tick' },
  { type: 'trigger/file-watch', label: 'File Watcher', category: 'Trigger', description: 'Watch S3 buckets or filesystem paths for file events.', defaultOutput: 'events' },
  { type: 'trigger/mqtt', label: 'MQTT / IoT', category: 'Trigger', description: 'Listen to MQTT topics from IoT devices and edge sensors.', defaultOutput: 'events' },
  { type: 'script/python', label: 'Python Script', category: 'Script', description: 'Run arbitrary Python with pandas, sklearn, or pip packages.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'script/javascript', label: 'JavaScript', category: 'Script', description: 'Execute Node.js scripts with npm package support.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'script/bash', label: 'Bash Script', category: 'Script', description: 'Run shell scripts inside an isolated Alpine container.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'script/r', label: 'R Analytics', category: 'Script', description: 'Statistical computing with R and CRAN packages.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'logic/fanout', label: 'Parallel Fan-Out', category: 'Logic', description: 'Split workflow into parallel execution branches.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'logic/barrier', label: 'Barrier / Join', category: 'Logic', description: 'Wait for all parallel branches before continuing.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'logic/branch', label: 'Branch Filter', category: 'Logic', description: 'Route data along different paths using CEL expressions.', defaultInput: 'records', defaultOutput: 'records' },
  { type: 'logic/aggregate', label: 'Micro-Batch Aggregator', category: 'Logic', description: 'Group streaming records into configurable micro-batches.', defaultInput: 'events', defaultOutput: 'records' },
  { type: 'sink/report-pdf', label: 'PDF Report', category: 'Sink', description: 'Generate structured PDF reports from processed data.', defaultInput: 'records' },
  { type: 'sink/slack', label: 'Slack Alert', category: 'Sink', description: 'Send alerts and results to Slack channels.', defaultInput: 'records' },
  { type: 'sink/email', label: 'Email', category: 'Sink', description: 'Send emails via SMTP with attachment support.', defaultInput: 'records' },
  { type: 'sink/mongodb', label: 'MongoDB', category: 'Database', description: 'Write processed data to MongoDB collections.', defaultInput: 'records' },
];

/**
 * Validates a KubeNoCode workflow DAG (ported from FlowEngine internal/workflow/graph.go):
 * - Workflow name required
 * - Unique non-empty node IDs and names
 * - Valid edge endpoints and matching input/output types
 * - Acyclic graph (DFS cycle detection)
 */
export function validateNoCodeGraph(definition: NoCodeWorkflowDefinition): { valid: boolean; error?: string } {
  if (!definition.name || !definition.name.trim()) {
    return { valid: false, error: 'workflow name is required' };
  }

  const nodes = new Map<string, NoCodeNode>();
  for (const node of definition.nodes || []) {
    if (!node.id || !node.name) {
      return { valid: false, error: 'every node requires an id and name' };
    }
    if (nodes.has(node.id)) {
      return { valid: false, error: `duplicate node id "${node.id}"` };
    }
    nodes.set(node.id, node);
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of definition.edges || []) {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) {
      return { valid: false, error: `edge "${edge.source}" -> "${edge.target}" references an unknown node` };
    }
    if (source.outputType && target.inputType && source.outputType !== target.inputType) {
      return {
        valid: false,
        error: `node "${source.id}" outputs "${source.outputType}" but node "${target.id}" expects "${target.inputType}"`,
      };
    }
    const list = adjacency.get(edge.source) || [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }

  const visited = new Set<string>();
  const active = new Set<string>();

  const visit = (id: string): string | null => {
    if (active.has(id)) return `workflow contains a cycle at node "${id}"`;
    if (visited.has(id)) return null;
    active.add(id);
    for (const next of adjacency.get(id) || []) {
      const err = visit(next);
      if (err) return err;
    }
    active.delete(id);
    visited.add(id);
    return null;
  };

  for (const id of nodes.keys()) {
    const err = visit(id);
    if (err) return { valid: false, error: err };
  }

  return { valid: true };
}

/**
 * Compiles a KubeNoCode DAG definition into a KttmApp CustomResource YAML.
 */
export function compileWorkflowToK8sYaml(definition: NoCodeWorkflowDefinition): string {
  const manifest = {
    apiVersion: 'kttm.kubeworkflow.io/v1alpha1',
    kind: 'KttmApp',
    metadata: {
      name: definition.name.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      namespace: 'default',
    },
    spec: {
      description: definition.description || 'Generated by KubeNoCode Studio',
      nodes: definition.nodes,
      edges: definition.edges,
    },
  };
  return yaml.dump(manifest, { noRefs: true });
}

export class NoCodeAppStore {
  private readonly dir: string;

  constructor(baseDir: string = path.join(process.cwd(), '.kubesdk', 'nocode-apps')) {
    this.dir = baseDir;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  private filePath(name: string): string {
    const safe = name.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `${safe}.yaml`);
  }

  listApps(): string[] {
    this.ensureDir();
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith('.yaml'))
      .map((f) => f.replace(/\.yaml$/, ''));
  }

  getApp(name: string): NoCodeWorkflowDefinition {
    const file = this.filePath(name);
    if (!fs.existsSync(file)) {
      return { name, nodes: [], edges: [] };
    }
    const parsed = yaml.load(fs.readFileSync(file, 'utf8')) as Partial<NoCodeWorkflowDefinition> | null;
    return {
      name,
      description: parsed?.description,
      nodes: parsed?.nodes || [],
      edges: parsed?.edges || [],
    };
  }

  syncApp(name: string, payload: Omit<NoCodeWorkflowDefinition, 'name'> & { name?: string }): void {
    this.ensureDir();
    const doc: NoCodeWorkflowDefinition = {
      name,
      description: payload.description,
      nodes: payload.nodes || [],
      edges: payload.edges || [],
    };
    fs.writeFileSync(this.filePath(name), yaml.dump(doc, { noRefs: true }), 'utf8');
  }

  deleteApp(name: string): void {
    const file = this.filePath(name);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}

export const defaultNoCodeAppStore = new NoCodeAppStore();
