import { Router } from 'express';
import crypto from 'crypto';
import {
  NOCODE_CONNECTORS,
  NoCodeWorkflowDefinition,
  validateNoCodeGraph,
  compileWorkflowToK8sYaml,
  defaultNoCodeAppStore,
} from '../services/nocodeEngine';
import { defaultAuditLog } from '../services/auditLog';

const router = Router();

interface UserPermissionRecord {
  username: string;
  permissions: string[];
}

interface WebhookTestRecord {
  id: string;
  protocol: string;
  port: number;
  host: string;
  path: string;
  methods: string[];
  status: 'ready' | 'passed';
  createdAt: string;
}

const usersStore: UserPermissionRecord[] = [
  { username: 'admin@example.com', permissions: ['app:create', 'app:modify', 'app:delete', 'app:execute', 'rbac:manage', 'audit:view'] },
  { username: 'developer@example.com', permissions: ['app:create', 'app:modify', 'app:execute', 'audit:view'] },
  { username: 'viewer@example.com', permissions: ['app:execute'] },
];

const webhookTests = new Map<string, WebhookTestRecord>();
const workflowRuns: Array<{ id: string; workflow: string; status: string; startedAt: string }> = [
  { id: 'kttm-etl-x7k2p', workflow: 'daily-ledger-etl', status: 'succeeded', startedAt: '2026-12-04T08:15:00Z' },
];

router.get('/connectors', (_req, res) => {
  res.json({ connectors: NOCODE_CONNECTORS });
});

router.get('/schema', (_req, res) => {
  res.json({
    workflowId: 'daily-ledger-etl',
    title: 'Order & Ledger Workflow Intake',
    description: 'Schema-driven workflow intake rendered by KubeNoCode.',
    fields: [
      { id: 'customer', label: 'Customer', type: 'text', required: true, placeholder: 'Acme Inc.' },
      { id: 'orderId', label: 'Order ID', type: 'text', required: true, placeholder: 'ORD-1042' },
      { id: 'priority', label: 'Priority', type: 'select', options: ['standard', 'expedited', 'critical'], required: true },
      { id: 'batchSize', label: 'Batch Size', type: 'number', placeholder: '5000' },
      { id: 'enableValidation', label: 'Enable Schema Validation', type: 'boolean' },
    ],
    submitLabel: 'Start Workflow',
  });
});

router.get('/runs', (_req, res) => {
  res.json({ runs: workflowRuns });
});

router.post('/workflows', (req, res) => {
  const definition = req.body as NoCodeWorkflowDefinition;
  const result = validateNoCodeGraph(definition);
  if (!result.valid) {
    return res.status(422).json({ error: result.error });
  }
  const run = {
    id: `run-${crypto.randomBytes(3).toString('hex')}`,
    workflow: definition.name,
    status: 'accepted',
    startedAt: new Date().toISOString(),
  };
  workflowRuns.unshift(run);
  defaultAuditLog.record('nocode.workflow.submit', { workflow: definition.name, runId: run.id });
  res.status(202).json({ status: 'accepted', workflow: definition.name, run });
});

router.post('/validate-graph', (req, res) => {
  const definition = req.body as NoCodeWorkflowDefinition;
  const result = validateNoCodeGraph(definition);
  if (!result.valid) {
    return res.status(422).json(result);
  }
  const k8sYaml = compileWorkflowToK8sYaml(definition);
  res.json({ valid: true, k8sYaml });
});

router.get('/apps', (_req, res) => {
  res.json({ apps: defaultNoCodeAppStore.listApps() });
});

router.get('/apps/:name', (req, res) => {
  res.json(defaultNoCodeAppStore.getApp(req.params.name));
});

router.put('/apps/:name/sync', (req, res) => {
  const name = req.params.name;
  defaultNoCodeAppStore.syncApp(name, req.body);
  defaultAuditLog.record('nocode.app.sync', { name });
  res.json({ status: 'saved', name });
});

router.delete('/apps/:name', (req, res) => {
  defaultNoCodeAppStore.deleteApp(req.params.name);
  defaultAuditLog.record('nocode.app.delete', { name: req.params.name });
  res.json({ status: 'deleted' });
});

router.get('/auth/users', (_req, res) => {
  res.json({ users: usersStore });
});

router.put('/auth/users/:username/permissions', (req, res) => {
  const { username } = req.params;
  const { permissions } = req.body as { permissions?: string[] };
  if (!Array.isArray(permissions)) {
    return res.status(400).json({ error: 'permissions array is required' });
  }
  const existing = usersStore.find((u) => u.username === username);
  if (existing) existing.permissions = permissions;
  else usersStore.push({ username, permissions });

  defaultAuditLog.record('nocode.rbac.update', { username, permissions });
  res.json({ status: 'success', username, permissions });
});

router.post('/test/webhook', (req, res) => {
  const id = `test-webhook-${crypto.randomBytes(2).toString('hex')}`;
  const body = req.body as {
    server?: { protocol?: string; port?: number; host?: string };
    endpoint?: { path?: string; methods?: string[] };
  };
  const record: WebhookTestRecord = {
    id,
    protocol: body.server?.protocol || 'http',
    port: body.server?.port || 8080,
    host: body.server?.host || 'localhost',
    path: body.endpoint?.path || '/webhook',
    methods: body.endpoint?.methods || ['POST'],
    status: 'passed',
    createdAt: new Date().toISOString(),
  };
  webhookTests.set(id, record);
  defaultAuditLog.record('nocode.webhook.test', { id, path: record.path });
  res.json(record);
});

router.get('/test/webhook/:id', (req, res) => {
  const found = webhookTests.get(req.params.id);
  if (!found) return res.status(404).json({ error: 'Webhook test not found' });
  res.json(found);
});

export default router;
