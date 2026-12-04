import { Router } from 'express';
import { defaultRemoteCache } from '../services/remoteCache';
import { handleMcpJsonRpc } from '../mcp/mcpServer';

const router = Router();

router.get('/cache/entries', (_req, res) => {
  res.json({ entries: defaultRemoteCache.listKeys() });
});

router.delete('/cache/entries/:key', (req, res) => {
  res.json({ removed: defaultRemoteCache.purgeKey(req.params.key) });
});

router.delete('/cache/entries', (_req, res) => {
  res.json({ purgedCount: defaultRemoteCache.purgeAll() });
});

router.post('/mcp', async (req, res) => {
  const response = await handleMcpJsonRpc(req.body);
  res.json(response);
});

export default router;
