import React from 'react';
import { motion } from 'motion/react';
import {
  Network,
  ShieldAlert,
  FileCode2,
  Server,
  Play,
  Download,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Plus,
  Terminal,
  Activity,
  Trash2,
} from 'lucide-react';
import { ConnectClusterModal } from './ConnectClusterModal';
import { ClusterExplorer } from './ClusterExplorer';
import {
  ClusterContext,
  DiagnosticScanPayload,
  CORE_ANALYZERS,
  OPTIONAL_ANALYZERS,
} from '../../types';

interface TopologyNode {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  status: 'healthy' | 'warning' | 'error';
  layer: string;
}

interface TopologyEdge {
  from: string;
  to: string;
  relation: string;
}

const SAMPLE_MANIFEST_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: checkout-api
  namespace: payments
spec:
  replicas: 2
  selector:
    matchLabels:
      app: checkout-api
  template:
    metadata:
      labels:
        app: checkout-api
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/checkout:v1.4.2
          ports:
            - containerPort: 8080
      volumes:
        - name: cfg
          configMap:
            name: missing-checkout-config
---
apiVersion: v1
kind: Service
metadata:
  name: checkout-svc
  namespace: payments
spec:
  selector:
    app: checkout-wrong-label
  ports:
    - port: 80
      targetPort: 9090
`;

export const KubeView: React.FC = () => {
  const [clusters, setClusters] = React.useState<ClusterContext[]>([]);
  const [activeClusterId, setActiveClusterId] = React.useState<string>('');
  const [activeTab, setActiveTab] = React.useState<'inventory' | 'diagnostics' | 'topology' | 'editor' | 'audit'>('inventory');

  const [showConnect, setShowConnect] = React.useState(false);
  const [probingId, setProbingId] = React.useState<string | null>(null);
  const [scanSourceMode, setScanSourceMode] = React.useState<'manifests' | 'live'>('manifests');

  const [manifestYaml, setManifestYaml] = React.useState(SAMPLE_MANIFEST_YAML);
  const [namespaceFilter, setNamespaceFilter] = React.useState('');
  const [resourceFilter, setResourceFilter] = React.useState('');
  const [enableAi, setEnableAi] = React.useState(false);
  const [isScanning, setIsScanning] = React.useState(false);
  const [scanResult, setScanResult] = React.useState<DiagnosticScanPayload | null>(null);
  const [nodes, setNodes] = React.useState<TopologyNode[]>([]);
  const [edges, setEdges] = React.useState<TopologyEdge[]>([]);
  const [dryRunResult, setDryRunResult] = React.useState<string | null>(null);
  const [auditEntries, setAuditEntries] = React.useState<Array<{ seq: number; timestamp: string; action: string }>>([]);

  React.useEffect(() => {
    fetch('/api/kubeview/clusters')
      .then((r) => r.json())
      .then((d) => {
        if (d.clusters) {
          setClusters(d.clusters);
          if (d.clusters[0]) {
            setActiveClusterId(d.clusters[0].id);
            setScanSourceMode('live');
          }
        }
      })
      .catch(() => {});
  }, []);

  const activeCluster = clusters.find((c) => c.id === activeClusterId);

  const handleRunScan = async () => {
    setIsScanning(true);
    try {
      const res = await fetch('/api/kubeview/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clusterId: scanSourceMode === 'live' && activeClusterId ? activeClusterId : undefined,
          clusterName: activeCluster?.name || 'local-manifests',
          clusterEnvironment: activeCluster?.environment || 'local',
          yamlText: scanSourceMode === 'manifests' ? manifestYaml : undefined,
          namespaceFilter: namespaceFilter.split(',').map((s) => s.trim()).filter(Boolean),
          resourceFilter: resourceFilter.split(',').map((s) => s.trim()).filter(Boolean),
          enableAiEnrichment: enableAi,
        }),
      });
      const data = await res.json();
      if (data.scan) setScanResult(data.scan);
      if (data.topology) {
        setNodes(data.topology.nodes || []);
        setEdges(data.topology.edges || []);
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleDryRun = async () => {
    const res = await fetch('/api/kubeview/dry-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manifestYaml, clusterId: activeClusterId || undefined }),
    });
    const data = await res.json();
    setDryRunResult(
      data.valid ? `Dry-run passed for ${data.kind}/${data.name}` : `Dry-run failed: ${data.error}`
    );
  };

  const handleProbeCluster = async (id: string) => {
    setProbingId(id);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(id)}/probe`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.clusters) setClusters(data.clusters);
    } finally {
      setProbingId(null);
    }
  };

  const handleDisconnectCluster = async (id: string) => {
    const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (data.clusters) {
      setClusters(data.clusters);
      if (activeClusterId === id) {
        setActiveClusterId(data.clusters[0]?.id || '');
      }
    }
  };

  const handleDownloadDump = () => {
    if (!scanResult) return;
    const blob = new Blob([JSON.stringify(scanResult, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kubesdk-diagnostic-${scanResult.scanId.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadAudit = async () => {
    const res = await fetch('/api/kubeview/audit');
    if (res.ok) {
      const data = await res.json();
      setAuditEntries(data.entries || []);
    }
  };

  return (
    <motion.div
      key="kubeview"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
            KubeAnalyzer → KubeView
          </p>
          <h2 className="text-3xl font-bold text-[#1A1A1A]">Cluster Topology &amp; AI Triage</h2>
          <p className="text-[#6C757D]">
            {CORE_ANALYZERS.length} core &amp; {OPTIONAL_ANALYZERS.length} optional analyzers with app-centric validation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 bg-white border border-[#E9ECEF] rounded-xl px-3 py-2 text-sm">
            <Server size={16} className="text-[#0D6EFD]" />
            <select
              value={activeClusterId}
              onChange={(e) => setActiveClusterId(e.target.value)}
              className="bg-transparent text-sm font-medium outline-none"
            >
              <option value="">Local Manifest Workspace</option>
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.vector})
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => setShowConnect((v) => !v)}
            className="px-3 py-2 rounded-xl border border-[#DEE2E6] bg-white text-sm font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
          >
            <Plus size={14} /> Connect Cluster
          </button>
          <button
            onClick={handleRunScan}
            disabled={isScanning}
            className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-sm font-semibold flex items-center gap-1.5 shadow-sm hover:bg-[#0B5ED7] disabled:opacity-50"
          >
            <Play size={14} /> {isScanning ? 'Scanning...' : 'Run Diagnostic Scan'}
          </button>
        </div>
      </div>

      <ConnectClusterModal
        open={showConnect}
        onClose={() => setShowConnect(false)}
        onConnected={(nextClusters, selectedId) => {
          setClusters(nextClusters);
          if (selectedId) {
            setActiveClusterId(selectedId);
            setScanSourceMode('live');
          }
        }}
      />

      {clusters.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {clusters.map((c) => {
            const isSelected = c.id === activeClusterId;
            return (
              <div
                key={c.id}
                onClick={() => {
                  setActiveClusterId(c.id);
                  setScanSourceMode('live');
                }}
                className={`p-4 rounded-2xl border cursor-pointer transition-all bg-white ${
                  isSelected ? 'border-[#0D6EFD] ring-2 ring-[#0D6EFD]/15' : 'border-[#E9ECEF] hover:border-[#ADB5BD]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        c.connected ? 'bg-emerald-500' : 'bg-red-500'
                      }`}
                    />
                    <span className="font-bold text-sm text-[#1A1A1A] truncate">{c.name}</span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F8F9FA] border border-[#DEE2E6] font-semibold">
                    {c.authMethod || c.vector}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-[#6C757D] truncate mt-1">{c.apiServerUrl}</p>
                <div className="flex items-center justify-between mt-3 pt-2 border-t border-[#F1F3F5] text-[11px] text-[#6C757D]">
                  <span>
                    {c.k8sVersion ? `${c.k8sVersion}` : c.environment || 'cluster'}
                    {c.latencyMs !== undefined ? ` · ${c.latencyMs}ms` : ''}
                    {c.nodeCount !== undefined ? ` · ${c.nodeCount} nodes` : ''}
                  </span>
                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => handleProbeCluster(c.id)}
                      className="px-2 py-0.5 rounded bg-[#F8F9FA] border border-[#DEE2E6] hover:bg-[#E7F1FF] hover:text-[#0D6EFD] font-semibold flex items-center gap-1"
                    >
                      <Activity size={10} /> {probingId === c.id ? '...' : 'Probe'}
                    </button>
                    <button
                      onClick={() => handleDisconnectCluster(c.id)}
                      className="p-1 text-[#ADB5BD] hover:text-red-500"
                      title="Disconnect cluster"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {c.lastError && (
                  <p className="text-[10px] text-red-600 mt-1 truncate">{c.lastError}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-[#E9ECEF]">
        <div className="flex items-center gap-2">
          {(
            [
              { id: 'inventory', label: 'Cluster Inventory', icon: Server },
              { id: 'diagnostics', label: 'AI Diagnostics', icon: ShieldAlert },
              { id: 'topology', label: 'Relational Topology', icon: Network },
              { id: 'editor', label: 'Manifest & Dry-Run', icon: FileCode2 },
              { id: 'audit', label: 'Audit Trail', icon: Terminal },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => {
                  setActiveTab(t.id);
                  if (t.id === 'audit') loadAudit();
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                  activeTab === t.id
                    ? 'bg-[#E7F1FF] text-[#0D6EFD]'
                    : 'text-[#6C757D] hover:bg-[#F8F9FA]'
                }`}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-[#DEE2E6] overflow-hidden text-[11px] font-semibold">
            <button
              onClick={() => setScanSourceMode('manifests')}
              className={`px-2.5 py-1 ${scanSourceMode === 'manifests' ? 'bg-[#0D6EFD] text-white' : 'bg-white text-[#495057]'}`}
            >
              Manifests
            </button>
            <button
              onClick={() => setScanSourceMode('live')}
              disabled={!activeClusterId}
              className={`px-2.5 py-1 disabled:opacity-40 ${scanSourceMode === 'live' ? 'bg-[#0D6EFD] text-white' : 'bg-white text-[#495057]'}`}
            >
              Live Cluster
            </button>
          </div>
          <input
            value={namespaceFilter}
            onChange={(e) => setNamespaceFilter(e.target.value)}
            placeholder="Namespaces (comma-sep)"
            className="px-3 py-1.5 text-xs rounded-lg border border-[#DEE2E6]"
          />
          <input
            value={resourceFilter}
            onChange={(e) => setResourceFilter(e.target.value)}
            placeholder="Kinds (e.g. Service,Ingress)"
            className="px-3 py-1.5 text-xs rounded-lg border border-[#DEE2E6]"
          />
          <label className="flex items-center gap-1.5 text-xs text-[#495057] px-2">
            <input
              type="checkbox"
              checked={enableAi}
              onChange={(e) => setEnableAi(e.target.checked)}
            />
            AI Enrichment
          </label>
          {scanResult && (
            <button
              onClick={handleDownloadDump}
              className="px-3 py-1.5 rounded-lg border border-[#DEE2E6] text-xs font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
            >
              <Download size={12} /> Dump JSON
            </button>
          )}
        </div>
      </div>

      {activeTab === 'inventory' && (
        activeCluster ? (
          <ClusterExplorer clusterId={activeCluster.id} clusterName={activeCluster.name} />
        ) : (
          <div className="p-8 bg-white rounded-2xl border border-[#E9ECEF] text-center text-sm text-[#6C757D]">
            No cluster selected. Click <strong>Connect Cluster</strong> to import your local <code>~/.kube/config</code> or connect a cluster.
          </div>
        )
      )}

      {activeTab === 'diagnostics' && (
        <div className="space-y-4">
          {!scanResult ? (
            <div className="p-8 bg-white rounded-2xl border border-[#E9ECEF] text-center text-sm text-[#6C757D]">
              Click <strong>Run Diagnostic Scan</strong> to evaluate the active cluster or manifest workspace.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF]">
                  <p className="text-xs text-[#6C757D]">Total Findings</p>
                  <p className="text-2xl font-bold text-[#1A1A1A]">{scanResult.findings.length}</p>
                </div>
                <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF]">
                  <p className="text-xs text-[#6C757D]">Total Scan Duration</p>
                  <p className="text-2xl font-bold text-[#0D6EFD]">{scanResult.totalDurationMs} ms</p>
                </div>
                <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF]">
                  <p className="text-xs text-[#6C757D]">Analyzers Executed</p>
                  <p className="text-2xl font-bold text-[#1A1A1A]">{scanResult.analyzerStats.length}</p>
                </div>
                <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF]">
                  <p className="text-xs text-[#6C757D]">Cluster</p>
                  <p className="text-lg font-bold text-[#1A1A1A] truncate">{scanResult.clusterName}</p>
                </div>
              </div>

              <div className="space-y-3">
                {scanResult.findings.map((f) => (
                  <div key={f.id} className="p-5 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          size={16}
                          className={f.severity === 'warning' ? 'text-amber-500' : 'text-red-500'}
                        />
                        <span className="font-bold text-sm text-[#1A1A1A]">{f.resourceId}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F8F9FA] border border-[#DEE2E6]">
                          {f.analyzer}
                        </span>
                      </div>
                      {f.docsUrl && (
                        <a
                          href={f.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-[#0D6EFD] flex items-center gap-1 hover:underline"
                        >
                          Kubernetes Docs <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <p className="text-sm text-[#495057]">{f.rawError}</p>
                    {f.sanitizedPayload && f.sanitizedPayload !== f.rawError && (
                      <p className="text-xs font-mono bg-[#F8F9FA] p-2 rounded-lg text-[#6C757D]">
                        Sanitized LLM Payload: {f.sanitizedPayload}
                      </p>
                    )}
                    {f.rootCauseExplanation && (
                      <div className="text-xs bg-blue-50/70 p-3 rounded-xl text-[#1A1A1A] space-y-1">
                        <p><strong>AI Root Cause:</strong> {f.rootCauseExplanation}</p>
                        {f.remediationGuidance && (
                          <p><strong>Remediation:</strong> {f.remediationGuidance}</p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'topology' && (
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] space-y-4">
          <h3 className="font-bold text-lg">
            App-Centric Resource Map ({nodes.length} nodes, {edges.length} edges)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {nodes.map((n) => (
              <div
                key={n.id}
                className="p-4 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] flex items-center justify-between"
              >
                <div>
                  <p className="text-[11px] uppercase font-bold text-[#6C757D]">{n.layer} · {n.kind}</p>
                  <p className="font-bold text-sm text-[#1A1A1A]">{n.name}</p>
                  <p className="text-xs text-[#6C757D]">ns: {n.namespace}</p>
                </div>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    n.status === 'healthy'
                      ? 'bg-emerald-50 text-emerald-700'
                      : n.status === 'warning'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {n.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'editor' && (
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-lg">Manifest Editor &amp; Server-Side Dry-Run</h3>
            <button
              onClick={handleDryRun}
              className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <CheckCircle2 size={14} /> Validate (Dry-Run)
            </button>
          </div>
          {dryRunResult && (
            <div className="p-3 rounded-xl bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold">
              {dryRunResult}
            </div>
          )}
          <textarea
            value={manifestYaml}
            onChange={(e) => setManifestYaml(e.target.value)}
            rows={16}
            className="w-full font-mono text-xs p-4 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] outline-none"
          />
        </div>
      )}

      {activeTab === 'audit' && (
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] space-y-3">
          <h3 className="font-bold text-lg">Tamper-Evident Audit Log</h3>
          {auditEntries.length === 0 ? (
            <p className="text-sm text-[#6C757D]">No audit events recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {auditEntries.map((e) => (
                <div key={e.seq} className="text-xs font-mono p-2 rounded-lg bg-[#F8F9FA] flex justify-between">
                  <span>#{e.seq} {e.action}</span>
                  <span className="text-[#6C757D]">{e.timestamp}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
};
