import React from 'react';
import { motion } from 'motion/react';
import {
  Cpu,
  Lock,
  Shield,
  Server,
  Database,
  Plus,
  Trash2,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  AIConfiguration,
  AIBackendDefinition,
  AIProviderType,
  DEFAULT_AI_CONFIGURATION,
  DEFAULT_MASKED_ANALYZERS,
  DEFAULT_UNMASKED_ANALYZERS,
} from '../../types';

const PROVIDER_OPTIONS: Array<{ value: AIProviderType; label: string; isLocal: boolean }> = [
  { value: 'openai', label: 'OpenAI', isLocal: false },
  { value: 'azure-openai', label: 'Azure OpenAI Service', isLocal: false },
  { value: 'gemini', label: 'Google Gemini', isLocal: false },
  { value: 'vertex-ai', label: 'Google Vertex AI', isLocal: false },
  { value: 'cohere', label: 'Cohere', isLocal: false },
  { value: 'bedrock', label: 'Amazon Bedrock', isLocal: false },
  { value: 'bedrock-converse', label: 'Amazon Bedrock Converse', isLocal: false },
  { value: 'sagemaker', label: 'Amazon SageMaker', isLocal: false },
  { value: 'watsonx', label: 'IBM Watsonx', isLocal: false },
  { value: 'litellm', label: 'LiteLLM Proxy (:4000)', isLocal: true },
  { value: 'gpt2giga', label: 'GPT2Giga (:8090)', isLocal: true },
  { value: 'ollama', label: 'Ollama (:11434)', isLocal: true },
  { value: 'localai', label: 'LocalAI (DMZ)', isLocal: true },
  { value: 'custom-rest', label: 'Custom REST (DMZ)', isLocal: true },
];

export const AIConfigurationView: React.FC = () => {
  const [config, setConfig] = React.useState<AIConfiguration>(DEFAULT_AI_CONFIGURATION);
  const [storedRefs, setStoredRefs] = React.useState<string[]>([]);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const [newName, setNewName] = React.useState('');
  const [newProvider, setNewProvider] = React.useState<AIProviderType>('openai');
  const [newModel, setNewModel] = React.useState('gpt-4o');
  const [newEndpoint, setNewEndpoint] = React.useState('');
  const [newApiKey, setNewApiKey] = React.useState('');

  const [grpcName, setGrpcName] = React.useState('');
  const [grpcEndpoint, setGrpcEndpoint] = React.useState('localhost:50051');
  const [cacheEntries, setCacheEntries] = React.useState<string[]>([]);

  React.useEffect(() => {
    fetch('/api/ai-config')
      .then((r) => r.json())
      .then((data) => {
        if (data.config) setConfig(data.config);
        if (data.storedSecretRefs) setStoredRefs(data.storedSecretRefs);
      })
      .catch(() => {});
  }, []);

  const persistConfig = async (next: AIConfiguration, msg?: string) => {
    setConfig(next);
    const res = await fetch('/api/ai-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok && msg) setStatusMessage(msg);
  };

  const handleAddBackend = async () => {
    if (!newName.trim() || !newModel.trim()) return;
    const id = `backend-${Date.now()}`;
    const providerMeta = PROVIDER_OPTIONS.find((p) => p.value === newProvider);
    const vaultRef = newApiKey.trim() ? `secret-${id}` : undefined;

    if (vaultRef) {
      await fetch('/api/ai-config/secrets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: vaultRef, secret: newApiKey.trim() }),
      });
      setStoredRefs((prev) => Array.from(new Set([...prev, vaultRef])));
    }

    const backend: AIBackendDefinition = {
      id,
      name: newName.trim(),
      provider: newProvider,
      model: newModel.trim(),
      endpoint: newEndpoint.trim() || undefined,
      vaultSecretRef: vaultRef,
      isLocalDmz: Boolean(providerMeta?.isLocal),
      enabled: true,
    };

    await persistConfig(
      {
        ...config,
        activeBackendId: config.activeBackendId || id,
        backends: [...config.backends, backend],
      },
      `Added backend "${backend.name}".`
    );
    setNewName('');
    setNewEndpoint('');
    setNewApiKey('');
  };

  const handleTestBackend = async (backend: AIBackendDefinition) => {
    setStatusMessage(`Testing connection to ${backend.name}...`);
    const res = await fetch('/api/ai-config/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend }),
    });
    const data = await res.json();
    setStatusMessage(`${backend.name}: ${data.ok ? 'Connected' : 'Failed'} — ${data.message}`);
  };

  const handleRefreshCacheEntries = async () => {
    const res = await fetch('/api/cache/entries');
    if (res.ok) {
      const data = await res.json();
      setCacheEntries(data.entries || []);
    }
  };

  const handlePurgeCacheEntry = async (key: string) => {
    await fetch(`/api/cache/entries/${encodeURIComponent(key)}`, { method: 'DELETE' });
    setCacheEntries((prev) => prev.filter((k) => k !== key));
  };

  return (
    <motion.div
      key="ai-config"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
            Settings → AI Configuration
          </p>
          <h2 className="text-3xl font-bold text-[#1A1A1A]">AI Providers, Privacy &amp; MCP</h2>
          <p className="text-[#6C757D]">
            Configure LLM backends, AES-256 encrypted vault credentials, anonymization boundaries, MCP bridge, and remote caching.
          </p>
        </div>
        {statusMessage && (
          <div className="px-4 py-2 rounded-xl bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold">
            {statusMessage}
          </div>
        )}
      </div>

      <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-lg text-[#1A1A1A]">
            <Cpu size={20} className="text-[#0D6EFD]" /> AI Provider Registry
          </div>
          <a
            href="https://platform.openai.com/api-keys"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold text-[#0D6EFD] flex items-center gap-1 hover:underline"
          >
            OpenAI Token Portal <ExternalLink size={12} />
          </a>
        </div>

        <div className="space-y-2">
          {config.backends.map((b) => {
            const isActive = config.activeBackendId === b.id;
            return (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA]"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-[#1A1A1A]">{b.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-[#DEE2E6] text-[#495057]">
                      {b.provider} · {b.model}
                    </span>
                    {b.isLocalDmz && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                        DMZ / Local
                      </span>
                    )}
                    {b.vaultSecretRef && storedRefs.includes(b.vaultSecretRef) && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-[#0D6EFD] flex items-center gap-1">
                        <Lock size={10} /> Vaulted
                      </span>
                    )}
                  </div>
                  {b.endpoint && <p className="text-xs text-[#6C757D] mt-0.5">{b.endpoint}</p>}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleTestBackend(b)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#DEE2E6] bg-white hover:bg-[#F1F3F5]"
                  >
                    Test
                  </button>
                  <button
                    onClick={() =>
                      persistConfig({ ...config, activeBackendId: b.id }, `Switched active provider to ${b.name}`)
                    }
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1 ${
                      isActive
                        ? 'bg-[#0D6EFD] text-white'
                        : 'border border-[#DEE2E6] bg-white text-[#495057] hover:bg-[#F1F3F5]'
                    }`}
                  >
                    <CheckCircle2 size={12} /> {isActive ? 'Active' : 'Set Active'}
                  </button>
                  <button
                    onClick={() =>
                      persistConfig({
                        ...config,
                        backends: config.backends.filter((x) => x.id !== b.id),
                        activeBackendId:
                          config.activeBackendId === b.id
                            ? config.backends.find((x) => x.id !== b.id)?.id || null
                            : config.activeBackendId,
                      })
                    }
                    className="p-1.5 text-[#ADB5BD] hover:text-red-500"
                    title="Remove backend"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-3 border-t border-[#E9ECEF]">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Backend name"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
          <select
            value={newProvider}
            onChange={(e) => setNewProvider(e.target.value as AIProviderType)}
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
          >
            {PROVIDER_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <input
            value={newModel}
            onChange={(e) => setNewModel(e.target.value)}
            placeholder="Model / Profile ID"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
          <input
            value={newEndpoint}
            onChange={(e) => setNewEndpoint(e.target.value)}
            placeholder="Endpoint URL (optional)"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
          <div className="flex gap-2">
            <input
              type="password"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder="API Key (Vault)"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
            />
            <button
              onClick={handleAddBackend}
              className="px-3 py-2 rounded-xl bg-[#0D6EFD] text-white text-sm font-semibold flex items-center gap-1 shrink-0"
            >
              <Plus size={14} /> Add
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
          <div className="flex items-center gap-2 font-bold text-[#1A1A1A]">
            <Shield size={18} className="text-[#0D6EFD]" /> Data Masking &amp; DMZ Policy
          </div>
          <label className="flex items-center justify-between text-sm text-[#495057]">
            <span>Enable Deterministic Data Anonymization</span>
            <input
              type="checkbox"
              checked={config.anonymization.enabled}
              onChange={(e) =>
                persistConfig(
                  {
                    ...config,
                    anonymization: { ...config.anonymization, enabled: e.target.checked },
                  },
                  'Updated anonymization setting.'
                )
              }
            />
          </label>
          <label className="flex items-center justify-between text-sm text-[#495057]">
            <span>Enforce Local DMZ Models for Production Clusters</span>
            <input
              type="checkbox"
              checked={config.anonymization.requireLocalForProduction}
              onChange={(e) =>
                persistConfig(
                  {
                    ...config,
                    anonymization: {
                      ...config.anonymization,
                      requireLocalForProduction: e.target.checked,
                    },
                  },
                  'Updated production DMZ policy.'
                )
              }
            />
          </label>
          <div className="text-xs text-[#6C757D] space-y-1 pt-2 border-t border-[#E9ECEF]">
            <p><strong>Masked Analyzers:</strong> {DEFAULT_MASKED_ANALYZERS.join(', ')}</p>
            <p><strong>Unmasked Analyzers:</strong> {DEFAULT_UNMASKED_ANALYZERS.join(', ')}</p>
          </div>
        </div>

        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
          <div className="flex items-center gap-2 font-bold text-[#1A1A1A]">
            <Server size={18} className="text-[#0D6EFD]" /> MCP Bridge &amp; gRPC Analyzers
          </div>
          <div className="grid grid-cols-3 gap-2">
            <select
              value={config.mcp.mode}
              onChange={(e) =>
                persistConfig({
                  ...config,
                  mcp: { ...config.mcp, mode: e.target.value as 'stdio' | 'http' | 'full' },
                })
              }
              className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
            >
              <option value="stdio">Stdio Mode</option>
              <option value="http">HTTP / SSE (:8089)</option>
              <option value="full">Full Service (:8080/8081/8089)</option>
            </select>
            <input
              type="number"
              value={config.mcp.httpPort}
              onChange={(e) =>
                persistConfig({
                  ...config,
                  mcp: { ...config.mcp, httpPort: Number(e.target.value) || 8089 },
                })
              }
              className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
              title="MCP HTTP Port"
            />
            <label className="flex items-center justify-center gap-2 text-sm border border-[#DEE2E6] rounded-xl px-3">
              <input
                type="checkbox"
                checked={config.mcp.enabled}
                onChange={(e) =>
                  persistConfig({ ...config, mcp: { ...config.mcp, enabled: e.target.checked } })
                }
              />
              Enabled
            </label>
          </div>

          <div className="pt-2 border-t border-[#E9ECEF] space-y-2">
            <p className="text-xs font-bold text-[#495057]">
              Custom gRPC Analyzers ({config.customAnalyzers.length})
            </p>
            <div className="flex gap-2">
              <input
                value={grpcName}
                onChange={(e) => setGrpcName(e.target.value)}
                placeholder="Analyzer name"
                className="w-1/2 px-3 py-1.5 text-sm rounded-xl border border-[#DEE2E6]"
              />
              <input
                value={grpcEndpoint}
                onChange={(e) => setGrpcEndpoint(e.target.value)}
                placeholder="host:port"
                className="w-1/2 px-3 py-1.5 text-sm rounded-xl border border-[#DEE2E6]"
              />
              <button
                onClick={() => {
                  if (!grpcName.trim()) return;
                  persistConfig({
                    ...config,
                    customAnalyzers: [
                      ...config.customAnalyzers,
                      {
                        id: `grpc-${Date.now()}`,
                        name: grpcName.trim(),
                        endpoint: grpcEndpoint.trim(),
                        enabled: true,
                      },
                    ],
                  });
                  setGrpcName('');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
              >
                Register
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-[#1A1A1A]">
            <Database size={18} className="text-[#0D6EFD]" /> Distributed Remote Cache
          </div>
          <button
            onClick={handleRefreshCacheEntries}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#DEE2E6] flex items-center gap-1 hover:bg-[#F8F9FA]"
          >
            <RefreshCw size={12} /> List Cache Entries ({cacheEntries.length})
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            value={config.remoteCache.provider}
            onChange={(e) =>
              persistConfig({
                ...config,
                remoteCache: {
                  ...config.remoteCache,
                  provider: e.target.value as 's3' | 'azure-blob' | 'gcs',
                },
              })
            }
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
          >
            <option value="s3">AWS S3 / MinIO</option>
            <option value="azure-blob">Azure Blob Storage</option>
            <option value="gcs">Google Cloud Storage</option>
          </select>
          <input
            value={config.remoteCache.bucketOrContainer}
            onChange={(e) =>
              persistConfig({
                ...config,
                remoteCache: { ...config.remoteCache, bucketOrContainer: e.target.value },
              })
            }
            placeholder="Bucket / Container name"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
          <input
            value={config.remoteCache.endpoint || ''}
            onChange={(e) =>
              persistConfig({
                ...config,
                remoteCache: { ...config.remoteCache, endpoint: e.target.value },
              })
            }
            placeholder="Custom endpoint (e.g. MinIO)"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
          <label className="flex items-center justify-between px-3 py-2 text-sm border border-[#DEE2E6] rounded-xl">
            <span>Enable Remote Cache</span>
            <input
              type="checkbox"
              checked={config.remoteCache.enabled}
              onChange={(e) =>
                persistConfig({
                  ...config,
                  remoteCache: { ...config.remoteCache, enabled: e.target.checked },
                })
              }
            />
          </label>
        </div>

        {cacheEntries.length > 0 && (
          <div className="space-y-1 pt-2 border-t border-[#E9ECEF]">
            {cacheEntries.map((key) => (
              <div key={key} className="flex items-center justify-between text-xs py-1">
                <span className="font-mono text-[#495057]">{key}</span>
                <button onClick={() => handlePurgeCacheEntry(key)} className="text-red-500 hover:underline">
                  Purge
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
};
