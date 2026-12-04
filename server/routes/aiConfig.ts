import { Router } from 'express';
import { AIConfigurationSchema, AIBackendDefinitionSchema } from '../../src/types/aiConfig';
import { defaultConfigStore } from '../services/configStore';
import { defaultVault } from '../services/vault';
import { testBackendConnection } from '../services/aiProviders';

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

export default router;
