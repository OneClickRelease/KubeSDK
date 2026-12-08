import { Router } from 'express';
import { AIConfigurationSchema, AIBackendDefinitionSchema, AIProviderTypeSchema } from '../../src/types/aiConfig';
import { defaultConfigStore } from '../services/configStore';
import { defaultVault } from '../services/vault';
import { testBackendConnection, discoverProviderModels, generateAgentChatReply } from '../services/aiProviders';
import {
  AgentPackageSchema,
  defaultAgentPackageStore,
  renderAgentContextMarkdown,
  buildMarkdownIndex,
  searchIndexedMarkdown,
} from '../services/agentPackage';
import { defaultAuditLog } from '../services/auditLog';

const router = Router();

router.get('/ai-config', (_req, res) => {
  const config = defaultConfigStore.load();
  res.json({ config, storedSecretRefs: defaultVault.listSecretRefs() });
});

router.put('/ai-config', (req, res) => {
  const parsed = AIConfigurationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid AI configuration', details: parsed.error.issues });
  }
  const saved = defaultConfigStore.save(parsed.data);
  res.json({ config: saved });
});

router.post('/ai-config/active', (req, res) => {
  const { backendId } = req.body as { backendId?: string };
  const current = defaultConfigStore.load();
  if (!backendId || !current.backends.some((b) => b.id === backendId)) {
    return res.status(404).json({ error: 'Backend ID not found' });
  }
  const saved = defaultConfigStore.save({ ...current, activeBackendId: backendId });
  res.json({ config: saved });
});

router.post('/ai-config/secrets', (req, res) => {
  const { ref, secret } = req.body as { ref?: string; secret?: string };
  if (!ref || !secret) {
    return res.status(400).json({ error: 'Both ref and secret are required' });
  }
  defaultVault.setSecret(ref, secret);
  res.json({ ok: true, ref });
});

router.post('/ai-config/discover-models', async (req, res) => {
  const { provider, endpoint, apiKey, isLocalDmz = false } = req.body as {
    provider?: string;
    endpoint?: string;
    apiKey?: string;
    isLocalDmz?: boolean;
  };
  const parsedProvider = AIProviderTypeSchema.safeParse(provider);
  if (!parsedProvider.success) {
    return res.status(400).json({ error: 'Invalid AI provider' });
  }
  const result = await discoverProviderModels(
    parsedProvider.data,
    endpoint,
    apiKey || null,
    Boolean(isLocalDmz)
  );
  res.json(result);
});

router.post('/ai-config/test-connection', async (req, res) => {
  const { backend, apiKey } = req.body as { backend?: unknown; apiKey?: string };
  const parsed = AIBackendDefinitionSchema.safeParse(backend);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid backend definition' });
  }
  const resolvedKey =
    apiKey ||
    (parsed.data.vaultSecretRef ? defaultVault.getSecret(parsed.data.vaultSecretRef) : null);
  const result = await testBackendConnection(parsed.data, resolvedKey);
  res.json(result);
});

/**
 * Enforces that only tested & verified AI backends can be added to the registry.
 */
router.post('/ai-config/backends/verified', async (req, res) => {
  const { backend, apiKey } = req.body as { backend?: unknown; apiKey?: string };
  const parsed = AIBackendDefinitionSchema.safeParse(backend);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid backend definition', details: parsed.error.issues });
  }

  const testResult = await testBackendConnection(parsed.data, apiKey || null);
  if (!testResult.ok) {
    return res.status(422).json({
      error: `Connection test failed: ${testResult.message}`,
      testResult,
    });
  }

  const nextBackend = { ...parsed.data };
  if (apiKey && apiKey.trim()) {
    const ref = nextBackend.vaultSecretRef || `secret-${nextBackend.id}`;
    defaultVault.setSecret(ref, apiKey.trim());
    nextBackend.vaultSecretRef = ref;
  }

  const current = defaultConfigStore.load();
  const filtered = current.backends.filter((b) => b.id !== nextBackend.id);
  const saved = defaultConfigStore.save({
    ...current,
    activeBackendId: current.activeBackendId || nextBackend.id,
    backends: [...filtered, nextBackend],
  });

  defaultAuditLog.record('ai.backend.verified_add', {
    id: nextBackend.id,
    provider: nextBackend.provider,
    model: nextBackend.model,
    latencyMs: testResult.latencyMs,
  });

  res.json({
    config: saved,
    storedSecretRefs: defaultVault.listSecretRefs(),
    testResult,
  });
});

router.get('/ai-config/agent-package', (_req, res) => {
  const pkg = defaultAgentPackageStore.load();
  const aiConfig = defaultConfigStore.load();
  res.json({
    agentPackage: pkg,
    contextPreview: renderAgentContextMarkdown(pkg, aiConfig),
    markdownIndex: buildMarkdownIndex(pkg),
  });
});

router.put('/ai-config/agent-package', (req, res) => {
  const parsed = AgentPackageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid agent package', details: parsed.error.issues });
  }
  const saved = defaultAgentPackageStore.save(parsed.data);
  const aiConfig = defaultConfigStore.load();
  defaultAuditLog.record('ai.agent_package.save', {
    name: saved.name,
    files: saved.markdownFiles.map((f) => f.filename),
  });
  res.json({
    agentPackage: saved,
    contextPreview: renderAgentContextMarkdown(saved, aiConfig),
    markdownIndex: buildMarkdownIndex(saved),
  });
});

router.get('/ai-config/agent-package/export', (_req, res) => {
  const pkg = defaultAgentPackageStore.load();
  const aiConfig = defaultConfigStore.load();
  const zipBuffer = defaultAgentPackageStore.buildZipBuffer(pkg, aiConfig);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${pkg.name}-package.zip"`);
  res.send(zipBuffer);
});

router.post('/ai-config/agent-chat', async (req, res) => {
  const { message, history = [] } = req.body as {
    message?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  };
  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'message is required' });
  }

  const aiConfig = defaultConfigStore.load();
  const pkg = defaultAgentPackageStore.load();
  const markdownIndex = buildMarkdownIndex(pkg);
  const cited = searchIndexedMarkdown(pkg, message);
  const contextMd = renderAgentContextMarkdown(pkg, aiConfig);

  const systemContext = [
    'You are the KubeSDK SRE Agent. Answer using ONLY the indexed Markdown standards, principles, and guidelines below.',
    '',
    contextMd,
    '',
    'Indexed Markdown Excerpts:',
    ...cited.map((c) => `--- ${c.filename} (${c.title}) ---\n${c.excerpt}`),
  ].join('\n');

  const activeBackend = aiConfig.backends.find((b) => b.id === aiConfig.activeBackendId);
  if (!activeBackend) {
    return res.json({
      reply: `No active AI backend configured, but ${markdownIndex.length} Markdown files are indexed (${markdownIndex.map((m) => m.filename).join(', ')}).`,
      citedFiles: cited.map((c) => c.filename),
      markdownIndex,
      liveConnected: false,
      provider: 'none',
      model: 'none',
      latencyMs: 0,
    });
  }

  const apiKey = activeBackend.vaultSecretRef
    ? defaultVault.getSecret(activeBackend.vaultSecretRef)
    : null;
  const chatResult = await generateAgentChatReply(activeBackend, apiKey, systemContext, [
    ...history.slice(-8),
    { role: 'user', content: message.trim() },
  ]);

  defaultAuditLog.record('ai.agent_chat', {
    provider: chatResult.provider,
    model: chatResult.model,
    liveConnected: chatResult.liveConnected,
    citedCount: cited.length,
  });

  res.json({
    ...chatResult,
    citedFiles: cited.map((c) => c.filename),
    markdownIndex,
  });
});

export default router;
