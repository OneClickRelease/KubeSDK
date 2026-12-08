import React from 'react';
import {
  X,
  Laptop,
  Upload,
  KeyRound,
  Cloud,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { ClusterContext, CloudProviderType } from '../../types';

interface ConnectClusterModalProps {
  open: boolean;
  onClose: () => void;
  onConnected: (clusters: ClusterContext[], selectedId?: string) => void;
}

type OnboardingTab = 'local' | 'kubeconfig' | 'token' | 'cloud';

export const ConnectClusterModal: React.FC<ConnectClusterModalProps> = ({
  open,
  onClose,
  onConnected,
}) => {
  const [tab, setTab] = React.useState<OnboardingTab>('local');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // 1. Local ~/.kube/config discovery
  const [pathsChecked, setPathsChecked] = React.useState<string[]>([]);
  const [discovered, setDiscovered] = React.useState<ClusterContext[]>([]);
  const [selectedNames, setSelectedNames] = React.useState<Set<string>>(new Set());

  // 2. Upload / Paste Kubeconfig
  const [kubeconfigYaml, setKubeconfigYaml] = React.useState('');
  const [previewContexts, setPreviewContexts] = React.useState<ClusterContext[]>([]);

  // 3. Explicit Token
  const [tokenName, setTokenName] = React.useState('');
  const [tokenUrl, setTokenUrl] = React.useState('');
  const [tokenValue, setTokenValue] = React.useState('');
  const [tokenEnv, setTokenEnv] = React.useState<'local' | 'staging' | 'production'>('staging');

  // 4. Cloud / In-Cluster
  const [cloudProvider, setCloudProvider] = React.useState<CloudProviderType>('eks');
  const [cloudName, setCloudName] = React.useState('');
  const [cloudRegion, setCloudRegion] = React.useState('us-east-1');
  const [cloudUrl, setCloudUrl] = React.useState('');

  const scanLocalKubeconfig = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/discover-local');
      const data = await res.json();
      setPathsChecked(data.pathsChecked || []);
      const ctxs: ClusterContext[] = data.contexts || [];
      setDiscovered(ctxs);
      setSelectedNames(new Set(ctxs.map((c) => c.name)));
    } catch {
      setError('Failed to scan local kubeconfig.');
    } finally {
      setBusy(false);
    }
  }, []);

  React.useEffect(() => {
    if (open && tab === 'local') {
      scanLocalKubeconfig();
    }
  }, [open, tab, scanLocalKubeconfig]);

  if (!open) return null;

  const handleImportLocal = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/import-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contextNames: Array.from(selectedNames) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      onConnected(data.clusters || [], data.added?.[0]?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import local contexts');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewKubeconfig = async (text: string) => {
    setKubeconfigYaml(text);
    setError(null);
    if (!text.trim()) {
      setPreviewContexts([]);
      return;
    }
    try {
      const res = await fetch('/api/kubeview/clusters/preview-kubeconfig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kubeconfigYaml: text }),
      });
      const data = await res.json();
      if (res.ok) setPreviewContexts(data.contexts || []);
      else setPreviewContexts([]);
    } catch {
      setPreviewContexts([]);
    }
  };

  const handleImportKubeconfig = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/kubeconfig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kubeconfigYaml }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to parse kubeconfig');
      onConnected(data.clusters || [], data.added?.[0]?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid kubeconfig YAML');
    } finally {
      setBusy(false);
    }
  };

  const handleConnectToken = async () => {
    if (!tokenName.trim() || !tokenUrl.trim() || !tokenValue.trim()) {
      setError('Cluster name, API Server URL, and Bearer Token are required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tokenName.trim(),
          apiServerUrl: tokenUrl.trim(),
          token: tokenValue.trim(),
          environment: tokenEnv,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to connect');
      onConnected(data.clusters || [], data.added?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConnectCloud = async () => {
    if (!cloudName.trim() || !cloudUrl.trim()) {
      setError('Cluster name and API Server URL are required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/cloud', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cloudName.trim(),
          cloudProvider,
          region: cloudRegion.trim(),
          apiServerUrl: cloudUrl.trim(),
          environment: 'production',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Cloud registration failed');
      onConnected(data.clusters || [], data.added?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cloud registration failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDetectInCluster = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/kubeview/clusters/in-cluster', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Not running inside a Kubernetes pod');
      onConnected(data.clusters || [], data.added?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'In-cluster detection failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-2xl max-w-2xl w-full overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E9ECEF] flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg text-[#1A1A1A]">Connect Kubernetes Cluster</h3>
            <p className="text-xs text-[#6C757D]">
              Vendor-agnostic onboarding with RBAC pass-through and AES-256 vaulted credentials.
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-[#6C757D] hover:bg-[#F8F9FA]">
            <X size={18} />
          </button>
        </div>

        {/* 4-Tab Selector */}
        <div className="px-6 pt-4 flex flex-wrap gap-2 border-b border-[#E9ECEF] pb-3 bg-[#F8F9FA]">
          {(
            [
              { id: 'local', label: 'Local ~/.kube/config', icon: Laptop },
              { id: 'kubeconfig', label: 'Upload / Paste Kubeconfig', icon: Upload },
              { id: 'token', label: 'API & Bearer Token', icon: KeyRound },
              { id: 'cloud', label: 'Cloud / In-Cluster', icon: Cloud },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id);
                  setError(null);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  tab === item.id
                    ? 'bg-[#0D6EFD] text-white shadow-xs'
                    : 'bg-white border border-[#DEE2E6] text-[#495057] hover:bg-[#F1F3F5]'
                }`}
              >
                <Icon size={13} /> {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-semibold flex items-center gap-2">
              <AlertCircle size={14} /> {error}
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-[#6C757D]">
                <span>
                  Paths found: {pathsChecked.length > 0 ? pathsChecked.join(', ') : 'None detected'}
                </span>
                <button
                  onClick={scanLocalKubeconfig}
                  disabled={busy}
                  className="px-2.5 py-1 rounded-lg border border-[#DEE2E6] bg-white font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
                >
                  <RefreshCw size={12} /> Rescan
                </button>
              </div>

              {discovered.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-[#DEE2E6] text-center text-xs text-[#6C757D]">
                  No local kubeconfig contexts found at <code>~/.kube/config</code> or <code>$KUBECONFIG</code>. Use Upload/Paste or Token tab instead.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {discovered.map((ctx) => (
                    <label
                      key={ctx.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] cursor-pointer hover:border-[#0D6EFD]"
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={selectedNames.has(ctx.name)}
                          onChange={(e) => {
                            const next = new Set(selectedNames);
                            if (e.target.checked) next.add(ctx.name);
                            else next.delete(ctx.name);
                            setSelectedNames(next);
                          }}
                        />
                        <div>
                          <p className="font-bold text-xs text-[#1A1A1A]">{ctx.name}</p>
                          <p className="text-[11px] font-mono text-[#6C757D]">{ctx.apiServerUrl}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#DEE2E6] font-semibold">
                          {ctx.authMethod || 'token'}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-[#0D6EFD] font-semibold">
                          {ctx.environment}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={handleImportLocal}
                  disabled={busy || selectedNames.size === 0}
                  className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Import Selected ({selectedNames.size})
                </button>
              </div>
            </div>
          )}

          {tab === 'kubeconfig' && (
            <div className="space-y-3">
              <label className="block p-4 rounded-xl border-2 border-dashed border-[#DEE2E6] text-center cursor-pointer hover:border-[#0D6EFD] bg-[#F8F9FA]">
                <span className="text-xs font-semibold text-[#495057]">
                  Click to choose a kubeconfig file (YAML) or paste below
                </span>
                <input
                  type="file"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      const txt = await file.text();
                      await handlePreviewKubeconfig(txt);
                    }
                  }}
                />
              </label>

              <textarea
                value={kubeconfigYaml}
                onChange={(e) => handlePreviewKubeconfig(e.target.value)}
                rows={7}
                placeholder="Paste kubeconfig YAML here..."
                className="w-full font-mono text-xs p-3 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] outline-none"
              />

              {previewContexts.length > 0 && (
                <div className="text-xs text-emerald-700 bg-emerald-50 p-2.5 rounded-xl flex items-center gap-2">
                  <CheckCircle2 size={14} />
                  Detected {previewContexts.length} context(s): {previewContexts.map((c) => c.name).join(', ')}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  onClick={handleImportKubeconfig}
                  disabled={busy || !kubeconfigYaml.trim()}
                  className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Import &amp; Vault Credentials
                </button>
              </div>
            </div>
          )}

          {tab === 'token' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="Cluster name (e.g. prod-eu-west)"
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
                />
                <select
                  value={tokenEnv}
                  onChange={(e) => setTokenEnv(e.target.value as 'local' | 'staging' | 'production')}
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
                >
                  <option value="local">Local</option>
                  <option value="staging">Staging</option>
                  <option value="production">Production</option>
                </select>
              </div>
              <input
                value={tokenUrl}
                onChange={(e) => setTokenUrl(e.target.value)}
                placeholder="Kubernetes API Server URL (https://api.example.com:6443)"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
              />
              <textarea
                value={tokenValue}
                onChange={(e) => setTokenValue(e.target.value)}
                rows={3}
                placeholder="ServiceAccount / OIDC Bearer Token"
                className="w-full font-mono text-xs p-3 rounded-xl border border-[#DEE2E6]"
              />
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[#6C757D] flex items-center gap-1">
                  <ShieldCheck size={13} className="text-emerald-600" /> Encrypted at rest with AES-256-GCM
                </span>
                <button
                  onClick={handleConnectToken}
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
                >
                  Connect Cluster
                </button>
              </div>
            </div>
          )}

          {tab === 'cloud' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <select
                  value={cloudProvider}
                  onChange={(e) => setCloudProvider(e.target.value as CloudProviderType)}
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
                >
                  <option value="eks">Amazon EKS</option>
                  <option value="aks">Azure AKS</option>
                  <option value="gke">Google GKE / Autopilot</option>
                </select>
                <input
                  value={cloudRegion}
                  onChange={(e) => setCloudRegion(e.target.value)}
                  placeholder="Region (e.g. us-east-1)"
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
                />
                <input
                  value={cloudName}
                  onChange={(e) => setCloudName(e.target.value)}
                  placeholder="Cluster name"
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
                />
                <input
                  value={cloudUrl}
                  onChange={(e) => setCloudUrl(e.target.value)}
                  placeholder="API Server Endpoint (https://...)"
                  className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
                />
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E9ECEF]">
                <button
                  onClick={handleDetectInCluster}
                  disabled={busy}
                  className="px-3 py-2 rounded-xl border border-[#DEE2E6] text-xs font-semibold hover:bg-[#F8F9FA]"
                >
                  Auto-Detect In-Cluster ServiceAccount
                </button>
                <button
                  onClick={handleConnectCloud}
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
                >
                  Register Cloud Cluster
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
