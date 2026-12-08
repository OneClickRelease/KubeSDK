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
  FileText,
  Download,
  Save,
  AlertCircle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AgentChatPanel } from './AgentChatPanel';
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
  const [newModel, setNewModel] = React.useState('gpt-4o-mini');
  const [newEndpoint, setNewEndpoint] = React.useState('https://api.openai.com/v1');
  const [newApiKey, setNewApiKey] = React.useState('');
  const [discoveredModels, setDiscoveredModels] = React.useState<
    Array<{ id: string; estimatedCost: string; tier: string }>
  >([]);
  const [discoveringModels, setDiscoveringModels] = React.useState(false);
  const [modelSourceNote, setModelSourceNote] = React.useState<string | null>(null);

  const [grpcName, setGrpcName] = React.useState('');
  const [grpcEndpoint, setGrpcEndpoint] = React.useState('localhost:50051');
  const [cacheEntries, setCacheEntries] = React.useState<string[]>([]);
  const [addingVerified, setAddingVerified] = React.useState(false);
  const [addError, setAddError] = React.useState<string | null>(null);

  // Agent Package & Context State
  const [agentPkg, setAgentPkg] = React.useState<{
    name: string;
    description: string;
    activeProfile?: 'production-strict' | 'staging-baseline' | 'local-sandbox' | 'custom';
    principles: string[];
    guidelines: string[];
    rules: Array<{
      id: string;
      title: string;
      description: string;
      kind: 'principle' | 'guideline';
      category: 'Security' | 'Reliability' | 'Maintainability' | 'Resilience' | 'Cost & Scale';
      severity: 'Blocker' | 'Critical' | 'Major' | 'Minor' | 'Info';
      severityBand?: 'S0' | 'S1' | 'S2' | 'S3';
      targetRating: 'A' | 'B' | 'C' | 'D' | 'E';
      rank: number;
      scoreWeight: number;
      criterion: string;
      remediationProposal: string;
      enabled: boolean;
      skipped?: boolean;
    }>;
    markdownFiles: Array<{ filename: string; title: string; content: string }>;
  }>({
    name: 'kubesdk-sre-agent',
    description: 'Autonomous Kubernetes SRE & Platform Engineering Agent Context',
    activeProfile: 'production-strict',
    principles: [],
    guidelines: [],
    rules: [],
    markdownFiles: [],
  });
  const [newRuleTitle, setNewRuleTitle] = React.useState('');
  const [newRuleCategory, setNewRuleCategory] = React.useState<'Security' | 'Reliability' | 'Maintainability' | 'Resilience' | 'Cost & Scale'>('Reliability');
  const [newRuleSeverity, setNewRuleSeverity] = React.useState<'Blocker' | 'Critical' | 'Major' | 'Minor' | 'Info'>('Major');
  const [newRuleWeight, setNewRuleWeight] = React.useState(15);
  const [newRuleProposal, setNewRuleProposal] = React.useState('');
  const [rulesExpanded, setRulesExpanded] = React.useState(false);
  const [loadingRules, setLoadingRules] = React.useState(false);

  const handleToggleRules = async () => {
    if (!rulesExpanded && (agentPkg.rules || []).length === 0) {
      setLoadingRules(true);
      try {
        const res = await fetch('/api/ai-config/agent-package');
        const data = await res.json();
        if (data.agentPackage) setAgentPkg(data.agentPackage);
        if (data.contextPreview) setContextPreview(data.contextPreview);
      } finally {
        setLoadingRules(false);
      }
    }
    setRulesExpanded((v) => !v);
  };
  const [contextPreview, setContextPreview] = React.useState('');
  const [markdownIndex, setMarkdownIndex] = React.useState<
    Array<{ filename: string; title: string; headings: string[]; wordCount: number; sha256: string }>
  >([]);
  const [selectedMdIndex, setSelectedMdIndex] = React.useState(0);
  const [newPrinciple, setNewPrinciple] = React.useState('');
  const [newGuideline, setNewGuideline] = React.useState('');
  const [newMdFilename, setNewMdFilename] = React.useState('');

  React.useEffect(() => {
    fetch('/api/ai-config')
      .then((r) => r.json())
      .then((data) => {
        if (data.config) setConfig(data.config);
        if (data.storedSecretRefs) setStoredRefs(data.storedSecretRefs);
      })
      .catch(() => {});

    fetch('/api/ai-config/agent-package')
      .then((r) => r.json())
      .then((data) => {
        if (data.agentPackage) setAgentPkg(data.agentPackage);
        if (data.contextPreview) setContextPreview(data.contextPreview);
        if (data.markdownIndex) setMarkdownIndex(data.markdownIndex);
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

  const handleDiscoverModels = async () => {
    setDiscoveringModels(true);
    setAddError(null);
    setModelSourceNote(null);
    const providerMeta = PROVIDER_OPTIONS.find((p) => p.value === newProvider);
    try {
      const res = await fetch('/api/ai-config/discover-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: newProvider,
          endpoint: newEndpoint.trim() || undefined,
          apiKey: newApiKey.trim() || undefined,
          isLocalDmz: Boolean(providerMeta?.isLocal),
        }),
      });
      const data = await res.json();
      const models = data.models || [];
      setDiscoveredModels(models);
      if (models[0]) setNewModel(models[0].id);
      setModelSourceNote(
        data.source === 'live'
          ? `Fetched ${models.length} live model(s) from endpoint.`
          : `Showing ${models.length} catalog model(s) with estimated cost${data.error ? ` (${data.error})` : ''}.`
      );
    } finally {
      setDiscoveringModels(false);
    }
  };

  const handleAddBackend = async () => {
    if (!newName.trim() || !newModel.trim()) {
      setAddError('Backend name and model are required.');
      return;
    }
    setAddingVerified(true);
    setAddError(null);
    setStatusMessage(`Testing connection to ${newName.trim()} before adding...`);

    const id = `backend-${Date.now()}`;
    const providerMeta = PROVIDER_OPTIONS.find((p) => p.value === newProvider);
    const backend: AIBackendDefinition = {
      id,
      name: newName.trim(),
      provider: newProvider,
      model: newModel.trim(),
      endpoint: newEndpoint.trim() || undefined,
      isLocalDmz: Boolean(providerMeta?.isLocal),
      enabled: true,
    };

    try {
      const res = await fetch('/api/ai-config/backends/verified', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backend, apiKey: newApiKey.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAddError(data.error || 'Connection test failed. Provider was not added.');
        setStatusMessage(null);
        return;
      }
      if (data.config) setConfig(data.config);
      if (data.storedSecretRefs) setStoredRefs(data.storedSecretRefs);
      // Refresh indexed .md files when a verified AI API is added
      fetch('/api/ai-config/agent-package')
        .then((r) => r.json())
        .then((pkgData) => {
          if (pkgData.markdownIndex) setMarkdownIndex(pkgData.markdownIndex);
          if (pkgData.contextPreview) setContextPreview(pkgData.contextPreview);
        })
        .catch(() => {});
      setStatusMessage(
        `Verified & added "${backend.name}" (${data.testResult?.latencyMs ?? 0}ms) and refreshed .md index.`
      );
      setNewName('');
      setNewEndpoint('');
      setNewApiKey('');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Verification request failed');
    } finally {
      setAddingVerified(false);
    }
  };

  const handleSaveAgentPackage = async () => {
    const res = await fetch('/api/ai-config/agent-package', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(agentPkg),
    });
    const data = await res.json();
    if (res.ok) {
      if (data.agentPackage) setAgentPkg(data.agentPackage);
      if (data.contextPreview) setContextPreview(data.contextPreview);
      if (data.markdownIndex) setMarkdownIndex(data.markdownIndex);
      setStatusMessage(`Saved & indexed Agent Package "${agentPkg.name}".`);
    } else {
      setStatusMessage(data.error || 'Failed to save Agent Package.');
    }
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

        <div className="space-y-3 pt-3 border-t border-[#E9ECEF]">
          <p className="text-xs font-bold text-[#495057]">
            1. Enter Endpoint URL &amp; API Key → 2. Fetch Models &amp; ~Cost → 3. Test &amp; Add
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Backend name (e.g. Prod OpenAI)"
              className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
            />
            <select
              value={newProvider}
              onChange={(e) => {
                const p = e.target.value as AIProviderType;
                setNewProvider(p);
                setDiscoveredModels([]);
                setModelSourceNote(null);
                const defaults: Partial<Record<AIProviderType, string>> = {
                  openai: 'https://api.openai.com/v1',
                  ollama: 'http://localhost:11434',
                  litellm: 'http://localhost:4000/v1',
                  gpt2giga: 'http://localhost:8090/v1',
                  localai: 'http://localhost:8080/v1',
                };
                setNewEndpoint(defaults[p] || '');
              }}
              className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
            >
              {PROVIDER_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            <input
              value={newEndpoint}
              onChange={(e) => setNewEndpoint(e.target.value)}
              placeholder="Endpoint URL (https://...)"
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
                onClick={handleDiscoverModels}
                disabled={discoveringModels}
                className="px-3 py-2 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] hover:bg-[#E7F1FF] hover:text-[#0D6EFD] text-xs font-semibold shrink-0"
              >
                {discoveringModels ? 'Fetching...' : 'Fetch Models'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
            {discoveredModels.length > 0 ? (
              <select
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
                className="md:col-span-2 px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white font-medium"
              >
                {discoveredModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} — {m.estimatedCost}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
                placeholder="Model / Profile ID (or click Fetch Models)"
                className="md:col-span-2 px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
              />
            )}
            <button
              onClick={handleAddBackend}
              disabled={addingVerified}
              className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Plus size={14} /> {addingVerified ? 'Testing Connectivity...' : 'Test Connectivity & Add'}
            </button>
          </div>
          {modelSourceNote && (
            <p className="text-[11px] text-[#6C757D]">{modelSourceNote}</p>
          )}
        </div>
        {addError && (
          <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle size={14} /> {addError}
          </div>
        )}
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

      {/* 5. Agent Package (.md files) & Agent Context (Principles & Guidelines) */}
      <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-bold text-lg text-[#1A1A1A]">
              <FileText size={20} className="text-[#0D6EFD]" /> Agent Package &amp; Context Builder
            </div>
            <p className="text-xs text-[#6C757D]">
              Bundle principles, guidelines, and reference <code>.md</code> files for your autonomous agent.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSaveAgentPackage}
              className="px-3 py-2 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#F8F9FA]"
            >
              <Save size={14} /> Save Package
            </button>
            <a
              href="/api/ai-config/agent-package/export"
              className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Download size={14} /> Export Package (.zip)
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            value={agentPkg.name}
            onChange={(e) => setAgentPkg({ ...agentPkg, name: e.target.value })}
            placeholder="Agent Package Name"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] font-semibold"
          />
          <input
            value={agentPkg.description}
            onChange={(e) => setAgentPkg({ ...agentPkg, description: e.target.value })}
            placeholder="Agent Package Description"
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
          />
        </div>

        {/* Quality Profile & Gate Rules Matrix (Collapsed by Default, Load on Click) */}
        <div className="space-y-3 pt-2 border-t border-[#E9ECEF]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[#495057]">
                Quality Profile &amp; Gate Rules ({agentPkg.rules?.length || 0})
              </p>
              <select
                value={agentPkg.activeProfile || 'production-strict'}
                onChange={(e) => {
                  const profile = e.target.value as
                    | 'production-strict'
                    | 'staging-baseline'
                    | 'local-sandbox'
                    | 'custom';
                  const updatedRules = (agentPkg.rules || []).map((r) => {
                    const band = r.severityBand || 'S2';
                    if (profile === 'production-strict') return { ...r, skipped: false };
                    if (profile === 'staging-baseline') return { ...r, skipped: band === 'S2' || band === 'S3' };
                    if (profile === 'local-sandbox') return { ...r, skipped: band !== 'S0' };
                    return r;
                  });
                  setAgentPkg({ ...agentPkg, activeProfile: profile, rules: updatedRules });
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-[#DEE2E6] bg-white font-semibold"
              >
                <option value="production-strict">Profile: Production Strict (S0–S3)</option>
                <option value="staging-baseline">Profile: Staging Baseline (S0–S1)</option>
                <option value="local-sandbox">Profile: Local Sandbox (S0 Critical Only)</option>
                <option value="custom">Profile: Custom</option>
              </select>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[#6C757D]">
                Active Weight: {(agentPkg.rules || []).filter((r) => r.enabled && !r.skipped).reduce((s, r) => s + r.scoreWeight, 0)} pts
                {' · '}Skipped (N/A): {(agentPkg.rules || []).filter((r) => r.skipped || !r.enabled).length}
              </span>
              <button
                onClick={handleToggleRules}
                className="px-3 py-1.5 rounded-lg border border-[#DEE2E6] bg-[#F8F9FA] hover:bg-[#E7F1FF] hover:text-[#0D6EFD] text-xs font-semibold flex items-center gap-1.5"
              >
                {loadingRules ? 'Loading...' : rulesExpanded ? 'Hide Rules' : 'Expand & Load Rules'}
                {rulesExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>
          </div>

          {rulesExpanded && (
            <>
              <div className="overflow-x-auto border border-[#E9ECEF] rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
                <tr className="text-left">
                  <th className="p-2.5">Rank</th>
                  <th className="p-2.5">Rule ID</th>
                  <th className="p-2.5">Principle / Guideline</th>
                  <th className="p-2.5">Band</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5">Severity</th>
                  <th className="p-2.5">Rating</th>
                  <th className="p-2.5">Score (pts)</th>
                  <th className="p-2.5">Skip / N/A</th>
                  <th className="p-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {(agentPkg.rules || []).map((r, idx) => (
                  <tr key={r.id} className={`border-b border-[#F1F3F5] ${r.skipped ? 'opacity-50' : ''}`}>
                    <td className="p-2.5 font-mono font-bold text-[#0D6EFD]">#{r.rank}</td>
                    <td className="p-2.5 font-mono text-[#495057]">{r.id}</td>
                    <td className="p-2.5">
                      <p className="font-semibold text-[#1A1A1A]">{r.title}</p>
                      <p className="text-[11px] text-[#6C757D]">{r.remediationProposal}</p>
                    </td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.severityBand === 'S0'
                          ? 'bg-red-100 text-red-700'
                          : r.severityBand === 'S1'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-blue-50 text-[#0D6EFD]'
                      }`}>
                        {r.severityBand || 'S2'}
                      </span>
                    </td>
                    <td className="p-2.5">{r.category}</td>
                    <td className="p-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.severity === 'Blocker'
                          ? 'bg-red-100 text-red-700'
                          : r.severity === 'Critical'
                          ? 'bg-orange-100 text-orange-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}>
                        {r.severity}
                      </span>
                    </td>
                    <td className="p-2.5">
                      <select
                        value={r.targetRating}
                        onChange={(e) => {
                          const next = agentPkg.rules.map((x, i) =>
                            i === idx ? { ...x, targetRating: e.target.value as 'A' | 'B' | 'C' | 'D' | 'E' } : x
                          );
                          setAgentPkg({ ...agentPkg, rules: next });
                        }}
                        className="px-2 py-1 rounded-lg border border-[#DEE2E6] bg-white font-bold"
                      >
                        {(['A', 'B', 'C', 'D', 'E'] as const).map((g) => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2.5">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={r.scoreWeight}
                        onChange={(e) => {
                          const next = agentPkg.rules.map((x, i) =>
                            i === idx ? { ...x, scoreWeight: Math.max(1, Math.min(100, Number(e.target.value) || 1)) } : x
                          );
                          setAgentPkg({ ...agentPkg, rules: next });
                        }}
                        className="w-16 px-2 py-1 rounded-lg border border-[#DEE2E6] font-mono text-xs"
                      />
                    </td>
                    <td className="p-2.5">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(r.skipped)}
                          onChange={(e) => {
                            const next = agentPkg.rules.map((x, i) =>
                              i === idx ? { ...x, skipped: e.target.checked } : x
                            );
                            setAgentPkg({ ...agentPkg, rules: next });
                          }}
                        />
                        <span className="text-[11px]">{r.skipped ? 'N/A' : 'Active'}</span>
                      </label>
                    </td>
                    <td className="p-2.5">
                      <button
                        onClick={() =>
                          setAgentPkg({
                            ...agentPkg,
                            rules: agentPkg.rules.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-[#ADB5BD] hover:text-red-500"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
            <input
              value={newRuleTitle}
              onChange={(e) => setNewRuleTitle(e.target.value)}
              placeholder="Rule / Principle title"
              className="md:col-span-2 px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6]"
            />
            <select
              value={newRuleCategory}
              onChange={(e) => setNewRuleCategory(e.target.value as typeof newRuleCategory)}
              className="px-2.5 py-1.5 text-xs rounded-xl border border-[#DEE2E6] bg-white"
            >
              <option value="Reliability">Reliability</option>
              <option value="Security">Security</option>
              <option value="Maintainability">Maintainability</option>
              <option value="Resilience">Resilience</option>
              <option value="Cost & Scale">Cost &amp; Scale</option>
            </select>
            <select
              value={newRuleSeverity}
              onChange={(e) => setNewRuleSeverity(e.target.value as typeof newRuleSeverity)}
              className="px-2.5 py-1.5 text-xs rounded-xl border border-[#DEE2E6] bg-white"
            >
              <option value="Blocker">Blocker</option>
              <option value="Critical">Critical</option>
              <option value="Major">Major</option>
              <option value="Minor">Minor</option>
              <option value="Info">Info</option>
            </select>
            <input
              type="number"
              min={1}
              max={100}
              value={newRuleWeight}
              onChange={(e) => setNewRuleWeight(Number(e.target.value) || 10)}
              placeholder="Score pts"
              className="px-2.5 py-1.5 text-xs rounded-xl border border-[#DEE2E6]"
            />
            <div className="flex gap-1.5">
              <input
                value={newRuleProposal}
                onChange={(e) => setNewRuleProposal(e.target.value)}
                placeholder="Improvement proposal"
                className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-[#DEE2E6]"
              />
              <button
                onClick={() => {
                  if (!newRuleTitle.trim()) return;
                  const nextRank = (agentPkg.rules?.length || 0) + 1;
                  setAgentPkg({
                    ...agentPkg,
                    rules: [
                      ...(agentPkg.rules || []),
                      {
                        id: `KUBE-CUS-${String(nextRank).padStart(2, '0')}`,
                        title: newRuleTitle.trim(),
                        description: '',
                        kind: 'principle',
                        category: newRuleCategory,
                        severity: newRuleSeverity,
                        targetRating: 'A',
                        rank: nextRank,
                        scoreWeight: newRuleWeight,
                        criterion: 'custom',
                        remediationProposal:
                          newRuleProposal.trim() || 'Align configuration with cluster maturity rule.',
                        enabled: true,
                      },
                    ],
                  });
                  setNewRuleTitle('');
                  setNewRuleProposal('');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold shrink-0"
              >
                + Rule
              </button>
            </div>
          </div>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Principles */}
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#495057]">
              Core Principles ({agentPkg.principles.length})
            </p>
            <div className="space-y-1.5">
              {agentPkg.principles.map((p, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-xs p-2.5 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF]">
                  <span>{p}</span>
                  <button
                    onClick={() =>
                      setAgentPkg({
                        ...agentPkg,
                        principles: agentPkg.principles.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-[#ADB5BD] hover:text-red-500 shrink-0"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-1">
              <input
                value={newPrinciple}
                onChange={(e) => setNewPrinciple(e.target.value)}
                placeholder="Add agent principle..."
                className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6]"
              />
              <button
                onClick={() => {
                  if (!newPrinciple.trim()) return;
                  setAgentPkg({ ...agentPkg, principles: [...agentPkg.principles, newPrinciple.trim()] });
                  setNewPrinciple('');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold"
              >
                Add
              </button>
            </div>
          </div>

          {/* Guidelines */}
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#495057]">
              Operational Guidelines ({agentPkg.guidelines.length})
            </p>
            <div className="space-y-1.5">
              {agentPkg.guidelines.map((g, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-xs p-2.5 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF]">
                  <span>{g}</span>
                  <button
                    onClick={() =>
                      setAgentPkg({
                        ...agentPkg,
                        guidelines: agentPkg.guidelines.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-[#ADB5BD] hover:text-red-500 shrink-0"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-1">
              <input
                value={newGuideline}
                onChange={(e) => setNewGuideline(e.target.value)}
                placeholder="Add operational guideline..."
                className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6]"
              />
              <button
                onClick={() => {
                  if (!newGuideline.trim()) return;
                  setAgentPkg({ ...agentPkg, guidelines: [...agentPkg.guidelines, newGuideline.trim()] });
                  setNewGuideline('');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold"
              >
                Add
              </button>
            </div>
          </div>
        </div>

        {/* Markdown Files + Context Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-[#E9ECEF]">
          <div className="lg:col-span-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[#495057]">Markdown Files (.md)</p>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                Indexed: {markdownIndex.length}
              </span>
            </div>
            <div className="space-y-1">
              {agentPkg.markdownFiles.map((f, idx) => {
                const idxEntry = markdownIndex.find((m) => m.filename === f.filename);
                return (
                <div
                  key={f.filename}
                  onClick={() => setSelectedMdIndex(idx)}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl border cursor-pointer text-xs ${
                    selectedMdIndex === idx
                      ? 'border-[#0D6EFD] bg-[#E7F1FF] text-[#0D6EFD] font-bold'
                      : 'border-[#E9ECEF] bg-[#F8F9FA]'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-mono block truncate">{f.filename}</span>
                    {idxEntry && (
                      <span className="text-[10px] text-[#6C757D] font-normal">
                        {idxEntry.wordCount} words · #{idxEntry.sha256}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAgentPkg({
                        ...agentPkg,
                        markdownFiles: agentPkg.markdownFiles.filter((_, i) => i !== idx),
                      });
                      setSelectedMdIndex(0);
                    }}
                    className="text-[#ADB5BD] hover:text-red-500"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                );
              })}
            </div>
            <div className="flex gap-2 pt-1">
              <input
                value={newMdFilename}
                onChange={(e) => setNewMdFilename(e.target.value)}
                placeholder="RUNBOOK.md"
                className="flex-1 px-2.5 py-1.5 text-xs rounded-xl border border-[#DEE2E6] font-mono"
              />
              <button
                onClick={() => {
                  const raw = newMdFilename.trim();
                  if (!raw) return;
                  const filename = raw.endsWith('.md') ? raw : `${raw}.md`;
                  setAgentPkg({
                    ...agentPkg,
                    markdownFiles: [
                      ...agentPkg.markdownFiles,
                      { filename, title: filename.replace(/\.md$/, ''), content: `# ${filename}\n\n` },
                    ],
                  });
                  setSelectedMdIndex(agentPkg.markdownFiles.length);
                  setNewMdFilename('');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
              >
                + .md
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-2">
            <p className="text-xs font-bold text-[#495057]">
              Edit {agentPkg.markdownFiles[selectedMdIndex]?.filename || 'Markdown'}
            </p>
            <textarea
              rows={9}
              value={agentPkg.markdownFiles[selectedMdIndex]?.content || ''}
              onChange={(e) => {
                const updated = agentPkg.markdownFiles.map((f, i) =>
                  i === selectedMdIndex ? { ...f, content: e.target.value } : f
                );
                setAgentPkg({ ...agentPkg, markdownFiles: updated });
              }}
              className="w-full p-3 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] font-mono text-xs"
            />
          </div>

          <div className="lg:col-span-4 space-y-2">
            <p className="text-xs font-bold text-[#495057]">Generated AGENT_CONTEXT.md Preview</p>
            <pre className="p-3 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] font-mono text-[11px] h-[206px] overflow-auto whitespace-pre-wrap">
              {contextPreview || 'Save package to refresh AGENT_CONTEXT.md preview.'}
            </pre>
          </div>
        </div>
      </div>

      {/* 6. Antigravity-Style Agent Chat & Knowledge Verification */}
      <AgentChatPanel
        activeBackend={config.backends.find((b) => b.id === config.activeBackendId)}
        indexedFiles={markdownIndex}
      />
    </motion.div>
  );
};
