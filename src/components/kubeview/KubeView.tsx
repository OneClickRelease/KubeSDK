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
  Sparkles,
  X,
  History,
  GitCompare,
  EyeOff,
  Eye,
  Flame,
  Archive,
  RefreshCw,
  HelpCircle,
  Copy,
} from 'lucide-react';
import { ConnectClusterModal } from './ConnectClusterModal';
import { ClusterExplorer } from './ClusterExplorer';
import { AuditConfirmModal } from './AuditConfirmModal';
import { getLayerStyle } from '../../lib/layer-palette';
import {
  ClusterContext,
  DiagnosticScanPayload,
  AIBackendDefinition,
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

export interface KubeViewProps {
  initialClusterId?: string;
  onNavigateToDefineLocalRun?: () => void;
}

export const KubeView: React.FC<KubeViewProps> = ({ initialClusterId, onNavigateToDefineLocalRun }) => {
  const [clusters, setClusters] = React.useState<ClusterContext[]>([]);
  const [activeClusterId, setActiveClusterId] = React.useState<string>('');
  const [activeTab, setActiveTab] = React.useState<'inventory' | 'diagnostics' | 'topology' | 'editor' | 'reports' | 'audit'>('inventory');

  const [showConnect, setShowConnect] = React.useState(false);
  const [probingId, setProbingId] = React.useState<string | null>(null);
  const [scanSourceMode, setScanSourceMode] = React.useState<'manifests' | 'live'>('manifests');

  const [manifestYaml, setManifestYaml] = React.useState(SAMPLE_MANIFEST_YAML);
  const [namespaceFilter, setNamespaceFilter] = React.useState('');
  const [resourceFilter, setResourceFilter] = React.useState('');
  const [enableAi, setEnableAi] = React.useState(false);
  const [activeAiBackend, setActiveAiBackend] = React.useState<AIBackendDefinition | null>(null);
  const [isScanning, setIsScanning] = React.useState(false);
  const [scanResult, setScanResult] = React.useState<DiagnosticScanPayload | null>(null);
  const [nodes, setNodes] = React.useState<TopologyNode[]>([]);
  const [edges, setEdges] = React.useState<TopologyEdge[]>([]);
  const [dryRunResult, setDryRunResult] = React.useState<string | null>(null);
  const [auditEntries, setAuditEntries] = React.useState<Array<{ seq: number; timestamp: string; action: string }>>([]);
  const [proposingFix, setProposingFix] = React.useState(false);
  const [applyingFix, setApplyingFix] = React.useState(false);
  const [fixModal, setFixModal] = React.useState<{
    kind: string;
    namespace: string;
    name: string;
    issue: string;
    explanation: string;
    patchYaml: string;
    liveAiUsed: boolean;
    provider: string;
    model: string;
    error?: string;
  } | null>(null);
  const [fixApplyStatus, setFixApplyStatus] = React.useState<string | null>(null);
  const [fixAuditReason, setFixAuditReason] = React.useState('');
  const [pendingKubeViewConfirm, setPendingKubeViewConfirm] = React.useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onExecute: (reason: string) => Promise<void>;
  } | null>(null);
  const [destroyModalCluster, setDestroyModalCluster] = React.useState<ClusterContext | null>(null);
  const [destroyReason, setDestroyReason] = React.useState<string>('Dev/Test Environment Cleanup');
  const [destroyComments, setDestroyComments] = React.useState<string>('');
  const [destroyLocalRuntime, setDestroyLocalRuntime] = React.useState<boolean>(true);
  const [destroyAck, setDestroyAck] = React.useState<boolean>(false);
  const [isDestroying, setIsDestroying] = React.useState<boolean>(false);
  const [isBackingUp, setIsBackingUp] = React.useState<boolean>(false);
  const [backupReadyMsg, setBackupReadyMsg] = React.useState<string | null>(null);
  const [destroyBanner, setDestroyBanner] = React.useState<{ message: string; details: string[] } | null>(null);
  const [showHelpModal, setShowHelpModal] = React.useState<boolean>(false);
  const [consoleOpen, setConsoleOpen] = React.useState<boolean>(false);
  const [consoleCmd, setConsoleCmd] = React.useState<string>('kubectl get pods -A');
  const [consoleRunning, setConsoleRunning] = React.useState<boolean>(false);
  const [consoleHistory, setConsoleHistory] = React.useState<
    Array<{ cmd: string; stdout: string; stderr: string; ok: boolean; ts: string }>
  >([]);

  const runKubectlConsole = async (cmdOverride?: string) => {
    const cmd = (cmdOverride ?? consoleCmd).trim();
    if (!activeClusterId || !cmd) return;
    setConsoleRunning(true);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(activeClusterId)}/kubectl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd }),
      });
      const data = await res.json();
      setConsoleHistory((prev) => [
        ...prev,
        {
          cmd,
          stdout: data.stdout || '',
          stderr: data.stderr || data.error || '',
          ok: Boolean(data.ok),
          ts: new Date().toLocaleTimeString(),
        },
      ]);
    } catch (err) {
      setConsoleHistory((prev) => [
        ...prev,
        {
          cmd,
          stdout: '',
          stderr: err instanceof Error ? err.message : 'Request failed',
          ok: false,
          ts: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setConsoleRunning(false);
    }
  };
  const [savedReports, setSavedReports] = React.useState<
    Array<{
      reportId: string;
      version: number;
      clusterName: string;
      timestamp: string;
      overallScore?: number;
      overallRating?: string;
      gateColor?: string;
      qualityGate?: string;
      findingsCount: number;
      ignoredCount: number;
    }>
  >([]);
  const [activeReportVersion, setActiveReportVersion] = React.useState<number | null>(null);
  const [ignoredIds, setIgnoredIds] = React.useState<Set<string>>(new Set());
  const [compareBaseId, setCompareBaseId] = React.useState('');
  const [compareTargetId, setCompareTargetId] = React.useState('');
  const [comparison, setComparison] = React.useState<{
    base: { version: number; clusterName: string; overallScore?: number };
    target: { version: number; clusterName: string; overallScore?: number };
    scoreDelta: number;
    resolvedFindings: Array<{ id: string; resourceId: string; analyzer: string; rawError: string }>;
    newFindings: Array<{ id: string; resourceId: string; analyzer: string; rawError: string }>;
    unchangedCount: number;
  } | null>(null);

  const loadReports = React.useCallback(async () => {
    try {
      const res = await fetch('/api/kubeview/reports');
      if (res.ok) {
        const data = await res.json();
        setSavedReports(data.reports || []);
      }
    } catch {
      // ignore
    }
  }, []);

  React.useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleLoadSavedReport = async (reportId: string) => {
    const res = await fetch(`/api/kubeview/reports/${encodeURIComponent(reportId)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.report) {
      setScanResult(data.report.scan);
      setActiveReportVersion(data.report.meta.version);
      setIgnoredIds(new Set(data.report.ignoredFindingIds || []));
      setActiveTab('diagnostics');
    }
  };

  const handleDeleteReport = (reportId: string) => {
    setPendingKubeViewConfirm({
      title: 'Delete Saved Report',
      description: `Delete stored diagnostic report ${reportId}?`,
      confirmLabel: 'Delete Report',
      onExecute: async (auditReason) => {
        await fetch(`/api/kubeview/reports/${encodeURIComponent(reportId)}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ auditReason }),
        });
        await loadReports();
      },
    });
  };

  const handleToggleIgnore = async (findingId: string) => {
    if (!scanResult) return;
    const nextIgnored = !ignoredIds.has(findingId);
    const res = await fetch(`/api/kubeview/reports/${encodeURIComponent(scanResult.scanId)}/ignore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ findingId, ignored: nextIgnored }),
    });
    if (res.ok) {
      const data = await res.json();
      setIgnoredIds(new Set(data.report?.ignoredFindingIds || []));
      await loadReports();
    }
  };

  const handleCompareReports = async () => {
    if (!compareBaseId || !compareTargetId) return;
    const res = await fetch(
      `/api/kubeview/reports/compare?baseId=${encodeURIComponent(compareBaseId)}&targetId=${encodeURIComponent(compareTargetId)}`
    );
    if (res.ok) {
      const data = await res.json();
      setComparison(data.comparison);
    }
  };

  const handleProposeFix = async (resourceId: string, issue: string) => {
    if (!activeClusterId) return;
    const parts = resourceId.split('/');
    const kind = parts[0] || 'Deployment';
    const namespace = parts[1] || 'default';
    const name = parts[2] || parts[1] || '';
    if (!name) return;

    setProposingFix(true);
    setFixApplyStatus(null);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(activeClusterId)}/propose-fix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, namespace, name, issue }),
      });
      const data = await res.json();
      if (res.ok) {
        setFixModal({
          kind: data.kind,
          namespace: data.namespace,
          name: data.name,
          issue: data.issue,
          explanation: data.explanation,
          patchYaml: data.patchYaml,
          liveAiUsed: Boolean(data.liveAiUsed),
          provider: data.provider || 'none',
          model: data.model || '',
        });
      }
    } finally {
      setProposingFix(false);
    }
  };

  const handleApproveAndApplyFix = async () => {
    if (!activeClusterId || !fixModal || !fixAuditReason.trim()) return;
    setApplyingFix(true);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(activeClusterId)}/apply-fix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: fixModal.kind,
          namespace: fixModal.namespace,
          name: fixModal.name,
          patchYaml: fixModal.patchYaml,
          approved: true,
          auditReason: fixAuditReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFixModal({ ...fixModal, error: data.error || 'Failed to apply fix' });
        return;
      }
      setFixApplyStatus(data.message);
      setFixModal(null);
      setFixAuditReason('');
      await handleRunScan();
    } finally {
      setApplyingFix(false);
    }
  };

  React.useEffect(() => {
    fetch('/api/kubeview/clusters')
      .then((r) => r.json())
      .then((d) => {
        if (d.clusters) {
          setClusters(d.clusters);
          const preferred = initialClusterId
            ? d.clusters.find((c: ClusterContext) => c.id === initialClusterId)
            : undefined;
          const targetCluster = preferred || d.clusters[0];
          if (targetCluster) {
            setActiveClusterId(targetCluster.id);
            setScanSourceMode('live');
          }
        }
      })
      .catch(() => {});
    fetch('/api/ai-config')
      .then((r) => r.json())
      .then((d) => {
        const cfg = d.config;
        const active = cfg?.backends?.find(
          (b: AIBackendDefinition) => b.id === cfg.activeBackendId && b.enabled
        );
        if (active) {
          setActiveAiBackend(active);
          setEnableAi(true);
        }
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!initialClusterId) return;
    setActiveClusterId(initialClusterId);
    setScanSourceMode('live');
    fetch('/api/kubeview/clusters')
      .then((r) => r.json())
      .then((d) => {
        if (d.clusters) {
          setClusters(d.clusters);
        }
      })
      .catch(() => {});
  }, [initialClusterId]);

  const activeCluster = clusters.find((c) => c.id === activeClusterId);

  const handleRunScan = async () => {
    setIsScanning(true);
    setActiveTab('diagnostics');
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
      if (data.scan) {
        setScanResult(data.scan);
        setActiveReportVersion(data.reportMeta?.version ?? null);
        setIgnoredIds(new Set());
        await loadReports();
      }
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

  const openDestroyModal = (cluster: ClusterContext) => {
    setDestroyModalCluster(cluster);
    setDestroyReason('Dev/Test Environment Cleanup');
    setDestroyComments('');
    setDestroyLocalRuntime(true);
    setDestroyAck(false);
    setBackupReadyMsg(null);
  };

  const handleDownloadClusterBackup = async (format: 'zip' | 'yaml') => {
    if (!destroyModalCluster) return;
    setIsBackingUp(true);
    setBackupReadyMsg(null);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(destroyModalCluster.id)}/backup`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.backup) {
        throw new Error(data.error || 'Backup generation failed');
      }
      const b = data.backup as {
        filename: string;
        yamlFilename: string;
        localRunYaml: string;
        zipBase64: string;
        componentCount: number;
        namespaceCount: number;
      };
      let blob: Blob;
      let downloadName: string;
      if (format === 'yaml') {
        blob = new Blob([b.localRunYaml], { type: 'text/yaml' });
        downloadName = b.yamlFilename;
      } else {
        const bin = atob(b.zipBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: 'application/zip' });
        downloadName = b.filename;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupReadyMsg(
        `Saved ${downloadName} (${b.componentCount} components across ${b.namespaceCount} namespaces). You can re-spin this cluster in "Define Local Run".`
      );
    } catch (err) {
      setBackupReadyMsg(`Backup error: ${err instanceof Error ? err.message : 'Failed'}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleConfirmDestroyCluster = async () => {
    if (!destroyModalCluster || !destroyReason.trim() || !destroyComments.trim() || !destroyAck) return;
    setIsDestroying(true);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(destroyModalCluster.id)}/destroy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: destroyReason,
          comments: destroyComments.trim(),
          deleteLocalRuntime: destroyLocalRuntime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to destroy cluster');
      }
      if (data.clusters) {
        setClusters(data.clusters);
        if (activeClusterId === destroyModalCluster.id) {
          setActiveClusterId(data.clusters[0]?.id || '');
        }
      }
      setDestroyBanner({
        message: `Cluster "${destroyModalCluster.name}" destroyed.`,
        details: data.destroyed?.details || [],
      });
      setDestroyModalCluster(null);
      fetch('/api/kubeview/audit')
        .then((r) => r.json())
        .then((d) => d.entries && setAuditEntries(d.entries))
        .catch(() => {});
    } catch (err) {
      setBackupReadyMsg(`Destroy failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsDestroying(false);
    }
  };

  const handleDisconnectCluster = (id: string) => {
    setPendingKubeViewConfirm({
      title: 'Disconnect Cluster',
      description: `Remove cluster context "${id}" and its vaulted credentials?`,
      confirmLabel: 'Disconnect',
      onExecute: async (auditReason) => {
        const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ auditReason }),
        });
        const data = await res.json();
        if (data.clusters) {
          setClusters(data.clusters);
          if (activeClusterId === id) {
            setActiveClusterId(data.clusters[0]?.id || '');
          }
        }
      },
    });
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

  const loadTopology = React.useCallback(async () => {
    const res = await fetch('/api/kubeview/topology', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        scanSourceMode === 'live' && activeClusterId
          ? { clusterId: activeClusterId }
          : { yamlText: manifestYaml }
      ),
    });
    if (res.ok) {
      const data = await res.json();
      setNodes(data.topology?.nodes || []);
      setEdges(data.topology?.edges || []);
    }
  }, [activeClusterId, manifestYaml, scanSourceMode]);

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

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              activeAiBackend
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-700'
            }`}
          >
            {activeAiBackend
              ? `AI Agent: ${activeAiBackend.name} (${activeAiBackend.model})`
              : 'AI Agent: Not Configured'}
          </span>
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
            onClick={() => setShowHelpModal(true)}
            className="px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold flex items-center gap-1.5 hover:bg-indigo-100"
            title="How to connect to your cluster Admin UI & verify KubeView"
          >
            <HelpCircle size={14} /> Admin UI Help
          </button>
          {activeCluster && (
            <button
              onClick={() => openDestroyModal(activeCluster)}
              className="px-3 py-2 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-semibold flex items-center gap-1.5 hover:bg-red-100"
              title="Destroy selected cluster & optionally download re-spin backup"
            >
              <Flame size={14} /> Destroy Cluster
            </button>
          )}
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

      {destroyBanner && (
        <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
              <CheckCircle2 size={16} className="text-amber-700" />
              <span>{destroyBanner.message}</span>
            </div>
            {destroyBanner.details.length > 0 && (
              <p className="text-xs text-amber-800">{destroyBanner.details.join(' • ')}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onNavigateToDefineLocalRun && (
              <button
                onClick={onNavigateToDefineLocalRun}
                className="px-3.5 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#0B5ED7]"
              >
                <RefreshCw size={12} /> Spin New Cluster in Define Local Run
              </button>
            )}
            <button
              onClick={() => setDestroyBanner(null)}
              className="p-1.5 text-amber-700 hover:text-amber-900"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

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
                      className="p-1 text-[#ADB5BD] hover:text-amber-600"
                      title="Disconnect from KubeSDK (keeps cluster running)"
                    >
                      <Trash2 size={12} />
                    </button>
                    <button
                      onClick={() => openDestroyModal(c)}
                      className="p-1 text-red-400 hover:text-red-600"
                      title="Destroy Cluster (delete cluster + backup option)"
                    >
                      <Flame size={12} />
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
              { id: 'reports', label: `Saved Reports (${savedReports.length})`, icon: History },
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
                  if (t.id === 'reports') loadReports();
                  if (t.id === 'topology' && nodes.length === 0) loadTopology();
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
          <label
            className="flex items-center gap-1.5 text-xs text-[#495057] px-2"
            title={
              activeAiBackend
                ? `Using ${activeAiBackend.name} (${activeAiBackend.model})`
                : 'Configure an AI provider in Settings -> AI Configuration first'
            }
          >
            <input
              type="checkbox"
              checked={enableAi}
              disabled={!activeAiBackend}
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
                  <p className="text-lg font-bold text-[#1A1A1A] truncate">
                    {scanResult.clusterName}
                    {activeReportVersion !== null && (
                      <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-[#E7F1FF] text-[#0D6EFD]">
                        v{activeReportVersion}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {scanResult.maturityReport && (
                <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div
                        className={`w-14 h-14 rounded-2xl flex items-center justify-center text-2xl font-extrabold ${
                          scanResult.maturityReport.overallRating === 'A'
                            ? 'bg-emerald-100 text-emerald-700'
                            : scanResult.maturityReport.overallRating === 'B'
                            ? 'bg-teal-100 text-teal-700'
                            : scanResult.maturityReport.overallRating === 'C'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {scanResult.maturityReport.overallRating}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-lg text-[#1A1A1A]">
                            Cluster Design Maturity: {scanResult.maturityReport.overallScore}%
                          </h3>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              scanResult.maturityReport.qualityGate === 'PASSED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : scanResult.maturityReport.qualityGate === 'WARN'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {scanResult.maturityReport.gateColor || scanResult.maturityReport.qualityGate} · {scanResult.maturityReport.qualityGate}
                          </span>
                        </div>
                        <p className="text-xs text-[#6C757D]">
                          {scanResult.maturityReport.maturityLevel} · Deterministic live-cluster assessment (Zero AI Hallucination)
                          {scanResult.maturityReport.skippedCount ? ` (${scanResult.maturityReport.skippedCount} N/A skipped)` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {Object.entries(scanResult.maturityReport.categoryRatings).map(([cat, info]) => (
                        <div
                          key={cat}
                          className="px-3 py-2 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] flex items-center gap-2 text-xs"
                        >
                          <span className="font-bold px-1.5 py-0.5 rounded bg-white border border-[#DEE2E6]">
                            {info.rating}
                          </span>
                          <div>
                            <p className="font-semibold text-[#1A1A1A]">{cat}</p>
                            <p className="text-[10px] text-[#6C757D]">
                              {info.score}/{info.maxScore} pts
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {scanResult.maturityReport.improvementProposals.length > 0 && (
                    <div className="pt-4 border-t border-[#E9ECEF] space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#495057]">
                        Improvement Proposals to Boost Rating &amp; Score
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {scanResult.maturityReport.improvementProposals.map((p) => (
                          <div
                            key={p.ruleId}
                            className="p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-[#1A1A1A]">
                                #{p.rank} [{p.ruleId}] {p.title}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[11px] shrink-0">
                                +{p.scoreGain}% pts
                              </span>
                            </div>
                            <p className="text-xs text-[#495057]">{p.proposal}</p>
                            <p className="text-[11px] text-[#6C757D]">
                              Severity: {p.severity} · Affected resources: {p.affectedCount}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {fixApplyStatus && (
                    <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">
                      {fixApplyStatus}
                    </div>
                  )}

                  {scanResult.maturityReport.ruleResults.length > 0 && (
                    <div className="pt-4 border-t border-[#E9ECEF] space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#495057]">
                        Assessment Against Standards &amp; Principles ({scanResult.maturityReport.ruleResults.length} Active Rules)
                      </p>
                      <div className="overflow-x-auto border border-[#E9ECEF] rounded-xl">
                        <table className="w-full text-xs">
                          <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
                            <tr className="text-left">
                              <th className="p-2.5">Rank</th>
                              <th className="p-2.5">Rule</th>
                              <th className="p-2.5">Category</th>
                              <th className="p-2.5">Status</th>
                              <th className="p-2.5">Rating</th>
                              <th className="p-2.5">Score</th>
                              <th className="p-2.5">Matched Resources</th>
                              <th className="p-2.5">AI Fix</th>
                            </tr>
                          </thead>
                          <tbody>
                            {scanResult.maturityReport.ruleResults.map((rr) => (
                              <tr key={rr.ruleId} className="border-b border-[#F1F3F5]">
                                <td className="p-2.5 font-mono font-bold text-[#0D6EFD]">#{rr.rank}</td>
                                <td className="p-2.5">
                                  <span className="font-mono text-[#6C757D] mr-1.5">[{rr.ruleId}]</span>
                                  <span className="font-semibold text-[#1A1A1A]">{rr.title}</span>
                                </td>
                                <td className="p-2.5">{rr.category}</td>
                                <td className="p-2.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                      rr.passed
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-red-50 text-red-700'
                                    }`}
                                  >
                                    {rr.passed ? 'PASS' : 'FAIL'}
                                  </span>
                                </td>
                                <td className="p-2.5 font-bold">{rr.rating}</td>
                                <td className="p-2.5 font-mono">
                                  {rr.earnedScore}/{rr.maxScore}
                                </td>
                                <td className="p-2.5 font-mono text-[11px] text-[#6C757D] max-w-xs truncate">
                                  {rr.matchedResources.length > 0 ? rr.matchedResources.join(', ') : '—'}
                                </td>
                                <td className="p-2.5">
                                  {!rr.passed && activeClusterId && rr.matchedResources[0]?.includes('/') && (
                                    <button
                                      onClick={() => handleProposeFix(rr.matchedResources[0], rr.proposal || rr.title)}
                                      disabled={proposingFix}
                                      className="px-2.5 py-1 rounded-lg bg-[#E7F1FF] text-[#0D6EFD] text-[11px] font-semibold flex items-center gap-1 hover:bg-[#0D6EFD] hover:text-white transition-colors"
                                    >
                                      <Sparkles size={11} /> {proposingFix ? '...' : 'Suggest Fix'}
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-3">
                {scanResult.findings.map((f) => {
                  const isIgnored = ignoredIds.has(f.id);
                  return (
                  <div
                    key={f.id}
                    className={`p-5 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-2 ${
                      isIgnored ? 'opacity-50' : ''
                    }`}
                  >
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
                        {isIgnored && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-200 text-gray-700 font-bold">
                            IGNORED
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleToggleIgnore(f.id)}
                        className="px-2 py-1 rounded-lg border border-[#DEE2E6] bg-white text-[11px] font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
                      >
                        {isIgnored ? <Eye size={11} /> : <EyeOff size={11} />}
                        {isIgnored ? 'Unignore' : 'Ignore'}
                      </button>
                      {activeClusterId && f.resourceId.includes('/') && (
                        <button
                          onClick={() => handleProposeFix(f.resourceId, f.rawError)}
                          disabled={proposingFix}
                          className="px-2.5 py-1 rounded-lg bg-[#E7F1FF] text-[#0D6EFD] text-[11px] font-semibold flex items-center gap-1 hover:bg-[#0D6EFD] hover:text-white transition-colors"
                        >
                          <Sparkles size={11} /> Suggest Fix
                        </button>
                      )}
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
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'reports' && (
        <div className="space-y-4">
          {/* Compare Bar */}
          <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold text-base flex items-center gap-2">
                <GitCompare size={18} className="text-[#0D6EFD]" /> Compare Stored Report Versions
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={compareBaseId}
                  onChange={(e) => setCompareBaseId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6] bg-white"
                >
                  <option value="">Base version...</option>
                  {savedReports.map((r) => (
                    <option key={r.reportId} value={r.reportId}>
                      {r.clusterName} v{r.version} ({r.overallScore ?? '—'}%)
                    </option>
                  ))}
                </select>
                <select
                  value={compareTargetId}
                  onChange={(e) => setCompareTargetId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6] bg-white"
                >
                  <option value="">Target version...</option>
                  {savedReports.map((r) => (
                    <option key={r.reportId} value={r.reportId}>
                      {r.clusterName} v{r.version} ({r.overallScore ?? '—'}%)
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleCompareReports}
                  className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
                >
                  Compare
                </button>
              </div>
            </div>

            {comparison && (
              <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] space-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-4 font-bold">
                  <span>
                    v{comparison.base.version} ({comparison.base.overallScore ?? 0}%) → v{comparison.target.version} ({comparison.target.overallScore ?? 0}%)
                  </span>
                  <span className={comparison.scoreDelta >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                    Score Delta: {comparison.scoreDelta >= 0 ? `+${comparison.scoreDelta}%` : `${comparison.scoreDelta}%`}
                  </span>
                  <span className="text-emerald-700">Resolved: {comparison.resolvedFindings.length}</span>
                  <span className="text-red-600">New: {comparison.newFindings.length}</span>
                  <span className="text-[#6C757D]">Unchanged: {comparison.unchangedCount}</span>
                </div>
              </div>
            )}
          </div>

          {/* Saved Reports Table */}
          <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
                <tr className="text-left">
                  <th className="p-3">Version</th>
                  <th className="p-3">Cluster</th>
                  <th className="p-3">Score / Rating</th>
                  <th className="p-3">Gate</th>
                  <th className="p-3">Findings (Ignored)</th>
                  <th className="p-3">Timestamp</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {savedReports.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-[#6C757D]">
                      No saved reports yet. Run a Diagnostic Scan to store v1.
                    </td>
                  </tr>
                ) : (
                  savedReports.map((r) => (
                    <tr key={r.reportId} className="border-b border-[#F1F3F5]">
                      <td className="p-3 font-mono font-bold text-[#0D6EFD]">v{r.version}</td>
                      <td className="p-3 font-semibold">{r.clusterName}</td>
                      <td className="p-3 font-bold">
                        {r.overallScore ?? '—'}% ({r.overallRating ?? '—'})
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-full bg-[#F8F9FA] border border-[#DEE2E6] font-semibold">
                          {r.gateColor || r.qualityGate || '—'}
                        </span>
                      </td>
                      <td className="p-3 font-mono">
                        {r.findingsCount} ({r.ignoredCount} ignored)
                      </td>
                      <td className="p-3 text-[#6C757D]">{new Date(r.timestamp).toLocaleString()}</td>
                      <td className="p-3 flex items-center gap-2">
                        <button
                          onClick={() => handleLoadSavedReport(r.reportId)}
                          className="px-2.5 py-1 rounded-lg bg-[#E7F1FF] text-[#0D6EFD] font-semibold"
                        >
                          View
                        </button>
                        <a
                          href={`/api/kubeview/reports/${encodeURIComponent(r.reportId)}/download`}
                          className="px-2.5 py-1 rounded-lg border border-[#DEE2E6] bg-white font-semibold flex items-center gap-1"
                        >
                          <Download size={11} /> JSON
                        </a>
                        <button
                          onClick={() => handleDeleteReport(r.reportId)}
                          className="p-1 text-[#ADB5BD] hover:text-red-500"
                          title="Delete report"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'topology' && (
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-lg">
                App-Centric Relational Topology ({nodes.length} nodes, {edges.length} edges)
              </h3>
              <p className="text-xs text-[#6C757D]">
                Traces end-to-end links (Ingress → Service → Workload → ConfigMap/PVC) and highlights cross-manifest breaks.
              </p>
            </div>
            <button
              onClick={loadTopology}
              className="px-3 py-1.5 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] text-xs font-semibold"
            >
              Refresh Topology
            </button>
          </div>

          {edges.length > 0 && (
            <div className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#6C757D]">
                Detected Resource Relationships ({edges.length})
              </p>
              <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto">
                {edges.map((e, i) => (
                  <span
                    key={`${e.from}-${e.to}-${i}`}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#DEE2E6] font-mono text-[11px]"
                  >
                    {e.from} <strong className="text-[#0D6EFD]">—{e.relation}→</strong> {e.to}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {nodes.map((n) => {
              const st = getLayerStyle(n.layer);
              return (
              <div
                key={n.id}
                className={`p-4 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] flex items-center justify-between ${st.leftBorder}`}
              >
                <div>
                  <span className={`inline-block text-[10px] uppercase font-bold px-2 py-0.5 rounded-full mb-1 ${st.badge}`}>
                    {n.layer} · {n.kind}
                  </span>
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
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'editor' && (
        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-lg">Manifest Editor &amp; Server-Side Dry-Run</h3>
              <p className="text-xs text-[#6C757D]">
                Pre-flight sandbox: validates YAML against the Kubernetes API (?dryRun=All) and admission webhooks without mutating the cluster.
              </p>
            </div>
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

      {/* APPROVAL-GATED AI FIX PROPOSAL MODAL */}
      {fixModal && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-2xl max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase text-[#0D6EFD]">
                  AI Remediation Proposal · Approval Required
                </p>
                <h3 className="font-bold text-lg text-[#1A1A1A]">
                  {fixModal.kind}/{fixModal.namespace}/{fixModal.name}
                </h3>
              </div>
              <button onClick={() => setFixModal(null)} className="p-1 text-[#6C757D]">
                <X size={18} />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] text-xs space-y-1">
              <p><strong>Detected Issue:</strong> {fixModal.issue}</p>
              <p><strong>AI Explanation:</strong> {fixModal.explanation}</p>
              <p className="text-[11px] text-[#6C757D]">
                Source: {fixModal.liveAiUsed ? `Live AI (${fixModal.provider} · ${fixModal.model})` : 'Deterministic Patch Template'}
              </p>
            </div>

            {fixModal.error && (
              <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-semibold">
                {fixModal.error}
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#495057]">
                Proposed Strategic Merge Patch (YAML) — Review or edit before approving:
              </label>
              <textarea
                value={fixModal.patchYaml}
                onChange={(e) => setFixModal({ ...fixModal, patchYaml: e.target.value })}
                rows={10}
                className="w-full font-mono text-xs p-3 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA]"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#495057]">
                Audit Reason <span className="text-red-500">*</span>
              </label>
              <input
                value={fixAuditReason}
                onChange={(e) => setFixAuditReason(e.target.value)}
                placeholder="Enter reason for applying this fix (recorded in audit log)..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-[#DEE2E6] bg-[#F8F9FA]"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => { setFixModal(null); setFixAuditReason(''); }}
                className="px-4 py-2 rounded-xl border border-[#DEE2E6] text-xs font-semibold"
              >
                Reject / Cancel
              </button>
              <button
                onClick={handleApproveAndApplyFix}
                disabled={applyingFix || !fixAuditReason.trim()}
                className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 size={14} /> {applyingFix ? 'Applying...' : 'Approve & Apply to Cluster'}
              </button>
            </div>
          </div>
        </div>
      )}

      <AuditConfirmModal
        open={Boolean(pendingKubeViewConfirm)}
        title={pendingKubeViewConfirm?.title || ''}
        description={pendingKubeViewConfirm?.description || ''}
        confirmLabel={pendingKubeViewConfirm?.confirmLabel}
        danger
        onCancel={() => setPendingKubeViewConfirm(null)}
        onConfirm={async (reason) => {
          const fn = pendingKubeViewConfirm?.onExecute;
          setPendingKubeViewConfirm(null);
          if (fn) await fn(reason);
        }}
      />

      {showHelpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                  <HelpCircle size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#1A1A1A]">
                    Cluster Admin UI &amp; Verification Guide
                  </h3>
                  <p className="text-xs text-[#6C757D]">
                    {activeCluster
                      ? `Selected cluster: ${activeCluster.name} (${activeCluster.apiServerUrl})`
                      : 'Select a cluster to tailor orchestrator-specific instructions'}
                  </p>
                </div>
              </div>
              <button onClick={() => setShowHelpModal(false)} className="text-[#6C757D] hover:text-[#1A1A1A]">
                <X size={18} />
              </button>
            </div>

            {(() => {
              const nameLower = (activeCluster?.name || '').toLowerCase();
              const isK3d = nameLower.includes('k3d');
              const isRancher = nameLower.includes('rancher');
              const isMinikube = nameLower.includes('minikube');
              const isDockerDesktop = nameLower.includes('docker-desktop');

              const orchLabel = isK3d
                ? 'k3d (K3s in Docker)'
                : isRancher
                  ? 'Rancher Desktop'
                  : isMinikube
                    ? 'Minikube'
                    : isDockerDesktop
                      ? 'Docker Desktop Kubernetes'
                      : 'Kubernetes Cluster';

              const testAppCmd = 'kubectl port-forward -n test svc/kubesdk-test-app-svc 8088:8080';
              const verifyCmd = `kubectl config use-context ${activeCluster?.name || '<context>'}\nkubectl get ns\nkubectl get pods -A\nkubectl get svc -A`;
              const dashCmd =
                'kubectl apply -f https://raw.githubusercontent.com/kubernetes/dashboard/v2.7.0/aio/deploy/recommended.yaml\n' +
                'kubectl create serviceaccount dashboard-admin -n kubernetes-dashboard\n' +
                'kubectl create clusterrolebinding dashboard-admin --clusterrole=cluster-admin --serviceaccount=kubernetes-dashboard:dashboard-admin\n' +
                'kubectl -n kubernetes-dashboard create token dashboard-admin\n' +
                'kubectl proxy';

              return (
                <div className="space-y-4 text-xs">
                  <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-950">
                    <span className="font-bold">Detected Orchestrator: {orchLabel}</span>
                    <p className="mt-1 text-indigo-800">
                      {isK3d && 'k3d is a CLI/Docker wrapper for K3s and has no built-in web UI. Use the Test App UI, kubectl CLI, or Kubernetes Dashboard below to cross-check KubeView.'}
                      {isRancher && 'Rancher Desktop includes a desktop GUI under Cluster → Diagnostics/Workloads, plus kubectl & Kubernetes Dashboard.'}
                      {isDockerDesktop && 'Docker Desktop displays Kubernetes system & app containers under Containers, or you can use kubectl / Kubernetes Dashboard.'}
                      {isMinikube && 'Run "minikube dashboard" in your terminal to open Minikube’s built-in Kubernetes Web UI automatically.'}
                      {!isK3d && !isRancher && !isDockerDesktop && !isMinikube && 'Use kubectl or Kubernetes Dashboard below to verify live cluster resources.'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1A1A1A]">1. Open Deployed Test App Live UI (test namespace)</div>
                    <div className="flex items-center justify-between gap-2 bg-slate-950 text-emerald-300 p-3 rounded-xl font-mono text-[11px]">
                      <code>{testAppCmd}</code>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(testAppCmd)}
                        className="text-slate-400 hover:text-white shrink-0"
                        title="Copy command"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    <p className="text-[#6C757D]">
                      Then open:{' '}
                      <a href="http://127.0.0.1:8088" target="_blank" rel="noreferrer" className="text-[#0D6EFD] font-semibold hover:underline">
                        http://127.0.0.1:8088
                      </a>
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1A1A1A]">2. Cross-Check Live Resources via kubectl</div>
                    <div className="relative bg-slate-950 text-emerald-300 p-3 rounded-xl font-mono text-[11px]">
                      <pre className="whitespace-pre-wrap">{verifyCmd}</pre>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(verifyCmd)}
                        className="absolute top-2.5 right-2.5 text-slate-400 hover:text-white"
                        title="Copy commands"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1A1A1A]">3. Launch Independent Kubernetes Dashboard (Optional)</div>
                    <div className="relative bg-slate-950 text-sky-300 p-3 rounded-xl font-mono text-[11px]">
                      <pre className="whitespace-pre-wrap">{dashCmd}</pre>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(dashCmd)}
                        className="absolute top-2.5 right-2.5 text-slate-400 hover:text-white"
                        title="Copy commands"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    <p className="text-[#6C757D]">
                      Dashboard URL after running <code className="font-mono">kubectl proxy</code>:{' '}
                      <a
                        href="http://localhost:8001/api/v1/namespaces/kubernetes-dashboard/services/https:kubernetes-dashboard:/proxy/"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#0D6EFD] font-semibold hover:underline break-all"
                      >
                        http://localhost:8001/api/v1/namespaces/kubernetes-dashboard/services/https:kubernetes-dashboard:/proxy/
                      </a>
                    </p>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {destroyModalCluster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                  <Flame size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-[#1A1A1A]">
                    Destroy Cluster: {destroyModalCluster.name}
                  </h3>
                  <p className="text-xs text-[#6C757D] font-mono">{destroyModalCluster.apiServerUrl}</p>
                </div>
              </div>
              <button
                onClick={() => setDestroyModalCluster(null)}
                className="text-[#6C757D] hover:text-[#1A1A1A]"
              >
                <X size={18} />
              </button>
            </div>

            {/* Warning Message */}
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
              <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900 space-y-1">
                <p className="font-bold">Warning: Permanent &amp; Irreversible Cluster Destruction</p>
                <p>
                  Destroying <strong>{destroyModalCluster.name}</strong> will permanently delete all running workloads, namespaces, persistent volumes, and remove its kubeconfig context. Take a backup below if you want to re-spin this cluster later via <strong>Define Local Run</strong>.
                </p>
              </div>
            </div>

            {/* Backup Before Destroy */}
            <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#DEE2E6] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Archive size={16} className="text-[#0D6EFD]" />
                  <div>
                    <h4 className="text-xs font-bold text-[#1A1A1A]">
                      Backup &amp; Re-Spin Bundle (for Define Local Run)
                    </h4>
                    <p className="text-[11px] text-[#6C757D]">
                      Exports your cluster&apos;s workloads, services, and LocalRunDefinition so you can re-spin it anytime in Define Local Run.
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBackingUp}
                  onClick={() => handleDownloadClusterBackup('zip')}
                  className="px-3.5 py-2 rounded-xl bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download size={13} />
                  <span>{isBackingUp ? 'Generating Backup...' : 'Download Re-Spin Bundle (.zip)'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBackingUp}
                  onClick={() => handleDownloadClusterBackup('yaml')}
                  className="px-3.5 py-2 rounded-xl border border-[#DEE2E6] bg-white hover:bg-gray-50 text-[#1A1A1A] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <FileCode2 size={13} className="text-[#0D6EFD]" />
                  <span>Download LocalRun YAML (.yaml)</span>
                </button>
              </div>
              {backupReadyMsg && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {backupReadyMsg}
                </p>
              )}
            </div>

            {/* Pre-Destroy Audit Questions */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#1A1A1A] mb-1">
                  1. Why are you destroying this cluster? <span className="text-red-500">*</span>
                </label>
                <select
                  value={destroyReason}
                  onChange={(e) => setDestroyReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#DEE2E6] bg-white focus:outline-none focus:ring-2 focus:ring-red-500"
                >
                  <option value="Dev/Test Environment Cleanup">Dev/Test Environment Cleanup</option>
                  <option value="Recreate Fresh Cluster">Recreate Fresh Cluster</option>
                  <option value="Configuration / Schema Reset">Configuration / Schema Reset</option>
                  <option value="Resource / Cost Reclamation">Resource / Cost Reclamation</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1A1A1A] mb-1">
                  2. Audit Comments / Notes <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={2}
                  value={destroyComments}
                  onChange={(e) => setDestroyComments(e.target.value)}
                  placeholder="Enter reason or notes for the audit log (e.g. Finished testing multi-DB setup, spinning fresh cluster)..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-[#DEE2E6] focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-[#1A1A1A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={destroyLocalRuntime}
                  onChange={(e) => setDestroyLocalRuntime(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-red-600 focus:ring-red-500"
                />
                <span>
                  Also delete the underlying local cluster runtime (<code>k3d</code> / <code>kind</code> / <code>minikube</code>) and remove its kubeconfig context.
                </span>
              </label>

              <label className="flex items-start gap-2 text-xs font-semibold text-red-800 cursor-pointer bg-red-50/70 p-3 rounded-xl border border-red-200">
                <input
                  type="checkbox"
                  checked={destroyAck}
                  onChange={(e) => setDestroyAck(e.target.checked)}
                  className="mt-0.5 rounded border-red-300 text-red-600 focus:ring-red-500"
                />
                <span>
                  I understand this will permanently destroy cluster &ldquo;{destroyModalCluster.name}&rdquo; and cannot be undone.
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E9ECEF]">
              <button
                type="button"
                onClick={() => setDestroyModalCluster(null)}
                className="px-4 py-2 rounded-xl border border-[#DEE2E6] text-xs font-semibold hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDestroying || !destroyReason.trim() || !destroyComments.trim() || !destroyAck}
                onClick={handleConfirmDestroyCluster}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Flame size={14} />
                <span>{isDestroying ? 'Destroying Cluster...' : 'Confirm & Destroy Cluster'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GCP Cloud Shell-style Collapsible Kubernetes Console */}
      <div className="mt-4 rounded-2xl border border-slate-800 bg-slate-950 text-slate-100 overflow-hidden shadow-lg">
        <div
          onClick={() => setConsoleOpen((v) => !v)}
          className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between cursor-pointer select-none"
        >
          <div className="flex items-center gap-2.5 text-xs font-mono">
            <Terminal size={14} className="text-emerald-400" />
            <span className="font-bold text-white">Kubernetes Console (kubectl)</span>
            <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-300 text-[10px]">
              {activeCluster ? `context: ${activeCluster.name}` : 'no cluster selected'}
            </span>
          </div>
          <button
            type="button"
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200"
          >
            {consoleOpen ? 'Minimize Console' : 'Open Console'}
          </button>
        </div>

        {consoleOpen && (
          <div className="p-4 space-y-3 font-mono text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                'kubectl get ns',
                'kubectl get pods -A',
                'kubectl get svc -A',
                'kubectl get nodes -o wide',
                'kubectl get ingress -A',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!activeClusterId || consoleRunning}
                  onClick={() => {
                    setConsoleCmd(preset);
                    runKubectlConsole(preset);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] disabled:opacity-40"
                >
                  {preset}
                </button>
              ))}
              {consoleHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConsoleHistory([])}
                  className="ml-auto px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 text-[11px]"
                >
                  Clear Output
                </button>
              )}
            </div>

            <div className="bg-black/60 rounded-xl border border-slate-800 p-3 max-h-64 overflow-y-auto space-y-3">
              {consoleHistory.length === 0 ? (
                <div className="text-slate-500">
                  {activeCluster
                    ? `Ready. Type any kubectl command for "${activeCluster.name}" or click a preset above.`
                    : 'Select a live cluster above to run kubectl commands.'}
                </div>
              ) : (
                consoleHistory.map((item, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="text-emerald-400">
                      <span className="text-slate-500">[{item.ts}]</span> $ {item.cmd}
                    </div>
                    {item.stdout && <pre className="whitespace-pre-wrap text-slate-200 leading-relaxed">{item.stdout}</pre>}
                    {item.stderr && <pre className="whitespace-pre-wrap text-red-400 leading-relaxed">{item.stderr}</pre>}
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                runKubectlConsole();
              }}
              className="flex items-center gap-2"
            >
              <span className="text-emerald-400 font-bold">$</span>
              <input
                type="text"
                value={consoleCmd}
                onChange={(e) => setConsoleCmd(e.target.value)}
                disabled={!activeClusterId || consoleRunning}
                placeholder="kubectl get pods -n test"
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={!activeClusterId || consoleRunning || !consoleCmd.trim()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs disabled:opacity-40"
              >
                {consoleRunning ? 'Running...' : 'Run'}
              </button>
            </form>
          </div>
        )}
      </div>
    </motion.div>
  );
};
