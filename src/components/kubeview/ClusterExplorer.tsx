import React from 'react';
import yaml from 'js-yaml';
import { formatK8sError } from '../../lib/k8s-error';
import {
  RefreshCw,
  Search,
  Server,
  Box,
  Layers,
  Network,
  HardDrive,
  FolderTree,
  Bell,
  X,
  Terminal,
  Cpu,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  RotateCw,
  Save,
  Pause,
  Play,
  ShieldOff,
  ShieldCheck,
  LayoutGrid,
  Table2,
  Code2,
  Eye,
  EyeOff,
} from 'lucide-react';
import { ClusterVisualView } from './ClusterVisualView';
import { ClusterDeveloperView } from './ClusterDeveloperView';
import { AuditConfirmModal } from './AuditConfirmModal';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ClusterSnapshot {
  clusterId: string;
  clusterName: string;
  fetchedAt: string;
  version: { gitVersion?: string; platform?: string; goVersion?: string };
  nodes: any[];
  namespaces: any[];
  pods: any[];
  deployments: any[];
  statefulSets: any[];
  daemonSets: any[];
  replicaSets: any[];
  jobs: any[];
  cronJobs: any[];
  services: any[];
  ingresses: any[];
  pvcs: any[];
  storageClasses: any[];
  configMaps: any[];
  secrets: any[];
  events: any[];
}

type ExplorerTab =
  | 'overview'
  | 'nodes'
  | 'pods'
  | 'workloads'
  | 'network'
  | 'storage'
  | 'namespaces'
  | 'events';

interface ClusterExplorerProps {
  clusterId: string;
  clusterName: string;
}

const formatAge = (iso?: string): string => {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
};

const parseCpuCores = (raw?: string): number => {
  if (!raw) return 0;
  if (raw.endsWith('m')) return parseFloat(raw) / 1000;
  return parseFloat(raw) || 0;
};

const parseMemGi = (raw?: string): number => {
  if (!raw) return 0;
  const val = parseFloat(raw) || 0;
  if (raw.endsWith('Ki')) return val / (1024 * 1024);
  if (raw.endsWith('Mi')) return val / 1024;
  if (raw.endsWith('Gi')) return val;
  return val / (1024 * 1024 * 1024);
};

const isSystemNamespaceName = (ns?: string): boolean =>
  Boolean(ns && (ns.startsWith('kube-') || ns === 'local-path-storage'));

export const ClusterExplorer: React.FC<ClusterExplorerProps> = ({ clusterId, clusterName }) => {
  const [rawSnapshot, setRawSnapshot] = React.useState<ClusterSnapshot | null>(null);
  const [showSystemNamespaces, setShowSystemNamespaces] = React.useState<boolean>(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedNs, setSelectedNs] = React.useState<string>('all');
  const [search, setSearch] = React.useState('');
  const [viewMode, setViewMode] = React.useState<'visual' | 'admin' | 'developer'>(() => {
    try {
      return (sessionStorage.getItem('kubesdk_view_mode') as 'visual' | 'admin' | 'developer') || 'visual';
    } catch {
      return 'visual';
    }
  });
  const [tab, setTab] = React.useState<ExplorerTab>(() => {
    try {
      return (sessionStorage.getItem('kubesdk_explorer_tab') as ExplorerTab) || 'overview';
    } catch {
      return 'overview';
    }
  });

  React.useEffect(() => {
    try {
      sessionStorage.setItem('kubesdk_view_mode', viewMode);
    } catch {
      // ignore
    }
  }, [viewMode]);

  React.useEffect(() => {
    try {
      sessionStorage.setItem('kubesdk_explorer_tab', tab);
    } catch {
      // ignore
    }
  }, [tab]);
  const [inspected, setInspected] = React.useState<any | null>(null);
  const [editYaml, setEditYaml] = React.useState<string>('');
  const [isEditingYaml, setIsEditingYaml] = React.useState(false);
  const [podLogs, setPodLogs] = React.useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = React.useState(false);
  const [actionBanner, setActionBanner] = React.useState<{
    ok: boolean;
    text: string;
    detail?: string;
  } | null>(null);
  const [showBannerDetail, setShowBannerDetail] = React.useState(false);
  const [showCreateNs, setShowCreateNs] = React.useState(false);
  const [newNsName, setNewNsName] = React.useState('');
  const [showCreateYaml, setShowCreateYaml] = React.useState(false);
  const [createYamlText, setCreateYamlText] = React.useState(
    'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: example-config\n  namespace: default\ndata:\n  APP_ENV: staging\n'
  );
  const [addingNode, setAddingNode] = React.useState(false);
  const [selectedServiceKeys, setSelectedServiceKeys] = React.useState<Record<string, boolean>>({});
  const [registeringGateway, setRegisteringGateway] = React.useState(false);
  const [gatewayBanner, setGatewayBanner] = React.useState<{
    portForwardCmd: string;
    url: string;
    count: number;
  } | null>(null);
  const [gatewayRegisteredNames, setGatewayRegisteredNames] = React.useState<string[]>([]);
  const [pendingConfirm, setPendingConfirm] = React.useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger: boolean;
    onExecute: (reason: string) => Promise<void>;
  } | null>(null);

  const loadSnapshot = React.useCallback(async () => {
    if (!clusterId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = selectedNs !== 'all' ? `?namespace=${encodeURIComponent(selectedNs)}` : '';
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/snapshot${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load cluster snapshot');
      setRawSnapshot(data.snapshot);
      fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/gateway`)
        .then((r) => r.json())
        .then((gd) => {
          if (Array.isArray(gd.services)) {
            setGatewayRegisteredNames(gd.services.map((s: any) => s.serviceName));
          }
        })
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch cluster details');
    } finally {
      setLoading(false);
    }
  }, [clusterId, selectedNs]);

  React.useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const loadLogs = async (pod: any) => {
    setLoadingLogs(true);
    setPodLogs(null);
    try {
      const ns = pod.metadata?.namespace || 'default';
      const name = pod.metadata?.name;
      const container = pod.spec?.containers?.[0]?.name;
      const params = new URLSearchParams({ namespace: ns, pod: name });
      if (container) params.set('container', container);
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/pod-logs?${params}`);
      const data = await res.json();
      setPodLogs(res.ok ? data.logs || '(empty)' : `Error: ${data.error}`);
    } finally {
      setLoadingLogs(false);
    }
  };

  const openInspector = (resource: any, kindOverride?: string) => {
    const withKind = kindOverride && !resource.kind ? { kind: kindOverride, ...resource } : resource;
    setInspected(withKind);
    setEditYaml(yaml.dump(withKind, { noRefs: true }));
    setIsEditingYaml(false);
    setPodLogs(null);
  };

  const handleDeleteResource = (kind: string, namespace: string | undefined, name: string) => {
    setPendingConfirm({
      title: `Delete ${kind}`,
      description: `Permanently delete ${kind}/${namespace ? `${namespace}/` : ''}${name} from the cluster?`,
      confirmLabel: 'Delete Resource',
      danger: true,
      onExecute: async (auditReason) => {
        const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/resources`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, namespace, name, auditReason }),
        });
        const data = await res.json();
        if (res.ok) {
          setActionBanner({ ok: true, text: `Deleted ${kind}/${namespace ? `${namespace}/` : ''}${name}` });
          setShowBannerDetail(false);
          setInspected(null);
          await loadSnapshot();
        } else {
          const parsed = formatK8sError(data.error || 'Delete failed');
          setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
          setShowBannerDetail(false);
        }
      },
    });
  };

  const handleSaveEditedYaml = () => {
    const targetName = inspected?.metadata?.name || 'resource';
    setPendingConfirm({
      title: `Update ${inspected?.kind || 'Resource'}`,
      description: `Apply YAML changes to ${inspected?.kind || 'Resource'}/${targetName} in the live cluster?`,
      confirmLabel: 'Update Resource',
      danger: false,
      onExecute: async (auditReason) => {
        const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/resources`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ yamlText: editYaml, auditReason }),
        });
        const data = await res.json();
        if (res.ok) {
          setActionBanner({ ok: true, text: 'Updated resource in cluster.' });
          setShowBannerDetail(false);
          setInspected(null);
          await loadSnapshot();
        } else {
          const parsed = formatK8sError(data.error || 'Update failed');
          setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
          setShowBannerDetail(false);
        }
      },
    });
  };

  const handleCreateResourceYaml = async () => {
    const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/resources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yamlText: createYamlText }),
    });
    const data = await res.json();
    if (res.ok) {
      setActionBanner({ ok: true, text: 'Created resource in cluster.' });
      setShowBannerDetail(false);
      setShowCreateYaml(false);
      await loadSnapshot();
    } else {
      const parsed = formatK8sError(data.error || 'Create failed');
      setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
      setShowBannerDetail(false);
    }
  };

  const handleCreateNamespace = async () => {
    if (!newNsName.trim()) return;
    const nsYaml = `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${newNsName.trim()}\n`;
    const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/resources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yamlText: nsYaml }),
    });
    const data = await res.json();
    if (res.ok) {
      setActionBanner({ ok: true, text: `Created namespace "${newNsName.trim()}"` });
      setShowBannerDetail(false);
      setNewNsName('');
      setShowCreateNs(false);
      await loadSnapshot();
    } else {
      const parsed = formatK8sError(data.error || 'Namespace creation failed');
      setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
      setShowBannerDetail(false);
    }
  };

  const handleClusterAction = (payload: {
    action: 'cordon' | 'uncordon' | 'restart-deployment' | 'pause-deployment' | 'resume-deployment' | 'scale-deployment';
    targetKind: string;
    targetName: string;
    namespace?: string;
    replicas?: number;
  }) => {
    setPendingConfirm({
      title: `Confirm ${payload.action}`,
      description: `Execute "${payload.action}" on ${payload.targetKind}/${payload.namespace ? `${payload.namespace}/` : ''}${payload.targetName}?`,
      confirmLabel: 'Execute Action',
      danger: payload.action === 'cordon',
      onExecute: async (auditReason) => {
        const res = await fetch('/api/kubeview/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clusterId, ...payload, auditReason }),
        });
        const data = await res.json();
        if (res.ok) {
          setActionBanner({ ok: true, text: data.message });
          setShowBannerDetail(false);
          await loadSnapshot();
        } else {
          const parsed = formatK8sError(data.error || 'Action failed');
          setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
          setShowBannerDetail(false);
        }
      },
    });
  };

  const handleAddNode = async () => {
    setAddingNode(true);
    try {
      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/nodes/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: 1 }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionBanner({ ok: true, text: `Provisioned k3d agent node "${data.nodeName}".` });
        setShowBannerDetail(false);
        await loadSnapshot();
      } else {
        const parsed = formatK8sError(data.error || 'Failed to add node');
        setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
        setShowBannerDetail(false);
      }
    } finally {
      setAddingNode(false);
    }
  };

  const filterList = <T extends { metadata?: { name?: string; namespace?: string } }>(items: T[]): T[] => {
    if (!search.trim()) return items;
    const q = search.toLowerCase();
    return items.filter(
      (i) =>
        (i.metadata?.name || '').toLowerCase().includes(q) ||
        (i.metadata?.namespace || '').toLowerCase().includes(q)
    );
  };

  const snapshot = React.useMemo<ClusterSnapshot | null>(() => {
    if (!rawSnapshot) return null;
    const filterItems = <T extends { metadata?: { namespace?: string } }>(items: T[]): T[] =>
      showSystemNamespaces ? items : items.filter((item) => !isSystemNamespaceName(item.metadata?.namespace));

    const sortedNamespaces = [...rawSnapshot.namespaces]
      .filter((ns) => showSystemNamespaces || !isSystemNamespaceName(ns.metadata?.name))
      .sort((a, b) => {
        const aSys = isSystemNamespaceName(a.metadata?.name) ? 1 : 0;
        const bSys = isSystemNamespaceName(b.metadata?.name) ? 1 : 0;
        if (aSys !== bSys) return aSys - bSys;
        return (a.metadata?.name || '').localeCompare(b.metadata?.name || '');
      });

    return {
      ...rawSnapshot,
      namespaces: sortedNamespaces,
      pods: filterItems(rawSnapshot.pods),
      deployments: filterItems(rawSnapshot.deployments),
      statefulSets: filterItems(rawSnapshot.statefulSets),
      daemonSets: filterItems(rawSnapshot.daemonSets),
      replicaSets: filterItems(rawSnapshot.replicaSets),
      jobs: filterItems(rawSnapshot.jobs),
      cronJobs: filterItems(rawSnapshot.cronJobs),
      services: filterItems(rawSnapshot.services),
      ingresses: filterItems(rawSnapshot.ingresses),
      pvcs: filterItems(rawSnapshot.pvcs),
      configMaps: filterItems(rawSnapshot.configMaps),
      secrets: filterItems(rawSnapshot.secrets),
      events: showSystemNamespaces
        ? rawSnapshot.events
        : rawSnapshot.events.filter(
            (e) =>
              !isSystemNamespaceName(e.metadata?.namespace) &&
              !isSystemNamespaceName(e.involvedObject?.namespace)
          ),
    };
  }, [rawSnapshot, showSystemNamespaces]);

  if (loading && !snapshot) {
    return (
      <div className="p-8 bg-white rounded-2xl border border-[#E9ECEF] text-center text-sm text-[#6C757D]">
        Loading live Kubernetes inventory for <strong>{clusterName}</strong>...
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="p-6 bg-red-50 rounded-2xl border border-red-200 text-xs text-red-700 font-semibold">
        {error}
      </div>
    );
  }

  if (!snapshot) return null;

  const totalCpuCap = snapshot.nodes.reduce((s, n) => s + parseCpuCores(n.status?.capacity?.cpu), 0);
  const totalCpuAlloc = snapshot.nodes.reduce((s, n) => s + parseCpuCores(n.status?.allocatable?.cpu), 0);
  const totalMemCap = snapshot.nodes.reduce((s, n) => s + parseMemGi(n.status?.capacity?.memory), 0);
  const totalMemAlloc = snapshot.nodes.reduce((s, n) => s + parseMemGi(n.status?.allocatable?.memory), 0);

  const readyNodes = snapshot.nodes.filter((n) =>
    (n.status?.conditions || []).some((c: any) => c.type === 'Ready' && c.status === 'True')
  ).length;

  const podPhases = snapshot.pods.reduce<Record<string, number>>((acc, p) => {
    const phase = p.status?.phase || 'Unknown';
    acc[phase] = (acc[phase] || 0) + 1;
    return acc;
  }, {});

  const warningEvents = snapshot.events.filter((e) => e.type === 'Warning');

  const tabs: Array<{ id: ExplorerTab; label: string; count?: number; icon: React.ElementType }> = [
    { id: 'overview', label: 'Overview', icon: Cpu },
    { id: 'nodes', label: 'Nodes', count: snapshot.nodes.length, icon: Server },
    { id: 'pods', label: 'Pods', count: snapshot.pods.length, icon: Box },
    {
      id: 'workloads',
      label: 'Workloads',
      count:
        snapshot.deployments.length +
        snapshot.statefulSets.length +
        snapshot.daemonSets.length +
        snapshot.jobs.length +
        snapshot.cronJobs.length,
      icon: Layers,
    },
    {
      id: 'network',
      label: 'Network',
      count: snapshot.services.length + snapshot.ingresses.length,
      icon: Network,
    },
    {
      id: 'storage',
      label: 'Storage & Config',
      count:
        snapshot.pvcs.length +
        snapshot.storageClasses.length +
        snapshot.configMaps.length +
        snapshot.secrets.length,
      icon: HardDrive,
    },
    { id: 'namespaces', label: 'Namespaces', count: snapshot.namespaces.length, icon: FolderTree },
    { id: 'events', label: 'Events', count: snapshot.events.length, icon: Bell },
  ];

  return (
    <div className="space-y-4">
      {/* Explorer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-[#E9ECEF]">
        <div className="flex flex-wrap items-center gap-2">
          {/* 3-Perspective View Switcher: Visual (Default) | Admin | Developer */}
          <div className="flex items-center rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] p-0.5 mr-2">
            {(
              [
                { id: 'visual', label: 'Visual', icon: LayoutGrid },
                { id: 'admin', label: 'Admin', icon: Table2 },
                { id: 'developer', label: 'Developer', icon: Code2 },
              ] as const
            ).map((vm) => {
              const Icon = vm.icon;
              return (
                <button
                  key={vm.id}
                  onClick={() => setViewMode(vm.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                    viewMode === vm.id
                      ? 'bg-[#0D6EFD] text-white shadow-xs'
                      : 'text-[#6C757D] hover:text-[#1A1A1A]'
                  }`}
                >
                  <Icon size={13} /> {vm.label}
                </button>
              );
            })}
          </div>

          {viewMode === 'admin' && tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  tab === t.id
                    ? 'bg-[#0D6EFD] text-white'
                    : 'bg-[#F8F9FA] text-[#495057] hover:bg-[#E7F1FF] hover:text-[#0D6EFD]'
                }`}
              >
                <Icon size={13} />
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                      tab === t.id ? 'bg-white/20 text-white' : 'bg-white text-[#6C757D]'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedNs}
            onChange={(e) => setSelectedNs(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6] bg-white font-medium"
          >
            <option value="all">All Namespaces ({snapshot.namespaces.length})</option>
            {snapshot.namespaces.map((ns) => (
              <option key={ns.metadata?.name} value={ns.metadata?.name}>
                {ns.metadata?.name}{isSystemNamespaceName(ns.metadata?.name) ? ' (system)' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setShowSystemNamespaces((prev) => {
                const next = !prev;
                if (!next && isSystemNamespaceName(selectedNs)) {
                  setSelectedNs('all');
                }
                return next;
              });
            }}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all ${
              showSystemNamespaces
                ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                : 'bg-white border-[#DEE2E6] text-[#6C757D] hover:bg-[#F8F9FA]'
            }`}
            title="Toggle visibility of Kubernetes System Namespaces (shown at bottom when enabled)"
          >
            {showSystemNamespaces ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>System NS: {showSystemNamespaces ? 'Shown' : 'Hidden'}</span>
          </button>

          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-2 text-[#ADB5BD]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by name..."
              className="pl-7 pr-3 py-1.5 text-xs rounded-xl border border-[#DEE2E6] w-40"
            />
          </div>

          <button
            onClick={() => setShowCreateNs((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
          >
            <Plus size={12} /> Namespace
          </button>

          <button
            onClick={() => setShowCreateYaml(true)}
            className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1 hover:bg-[#0B5ED7]"
          >
            <Plus size={12} /> Create YAML
          </button>

          <button
            onClick={loadSnapshot}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1 hover:bg-[#F8F9FA]"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3 rounded-xl text-xs space-y-2 ${
            actionBanner.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
          }`}
        >
          <div className="flex items-center justify-between gap-3 font-semibold">
            <span>{actionBanner.text}</span>
            <div className="flex items-center gap-3 shrink-0">
              {actionBanner.detail && (
                <button
                  onClick={() => setShowBannerDetail((v) => !v)}
                  className="text-[11px] underline font-semibold"
                >
                  {showBannerDetail ? 'Hide Details' : 'Details'}
                </button>
              )}
              <button
                onClick={() => {
                  setActionBanner(null);
                  setShowBannerDetail(false);
                }}
                className="text-[11px] underline"
              >
                Dismiss
              </button>
            </div>
          </div>
          {showBannerDetail && actionBanner.detail && (
            <pre className="p-2.5 rounded-lg bg-white/80 border border-red-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
              {actionBanner.detail}
            </pre>
          )}
        </div>
      )}

      {showCreateNs && (
        <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF] flex items-center gap-3">
          <input
            value={newNsName}
            onChange={(e) => setNewNsName(e.target.value)}
            placeholder="New namespace name (e.g. payments-staging)"
            className="flex-1 px-3 py-2 text-xs rounded-xl border border-[#DEE2E6]"
          />
          <button
            onClick={handleCreateNamespace}
            className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
          >
            Create Namespace
          </button>
        </div>
      )}

      {/* VISUAL VIEW (DEFAULT) */}
      {viewMode === 'visual' && (
        <ClusterVisualView
          snapshot={snapshot}
          selectedNs={selectedNs}
          search={search}
          onInspect={openInspector}
          onInspectLogs={(pod) => {
            openInspector(pod, 'Pod');
            loadLogs(pod);
          }}
          onDelete={handleDeleteResource}
          onAction={handleClusterAction}
          onAddNode={handleAddNode}
          addingNode={addingNode}
        />
      )}

      {/* DEVELOPER VIEW (WHOLE-CLUSTER YAML / JSON + AI REVIEW & DIFF) */}
      {viewMode === 'developer' && (
        <ClusterDeveloperView
          snapshot={snapshot}
          selectedNs={selectedNs}
          onApplyYaml={async (yamlText) => {
            setPendingConfirm({
              title: 'Apply Edited Cluster YAML',
              description: 'Update the edited Kubernetes resource in the live cluster?',
              confirmLabel: 'Apply Update',
              danger: false,
              onExecute: async (auditReason) => {
                const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/resources`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ yamlText, auditReason }),
                });
                const data = await res.json();
                if (res.ok) {
                  setActionBanner({ ok: true, text: 'Applied edited YAML to cluster.' });
                  await loadSnapshot();
                } else {
                  const parsed = formatK8sError(data.error || 'Apply failed');
                  setActionBanner({ ok: false, text: parsed.summary, detail: parsed.detail });
                }
              },
            });
          }}
        />
      )}

      {/* ADMIN VIEW (TABLES & LISTS) */}
      {viewMode === 'admin' && tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF]">
              <p className="text-xs text-[#6C757D]">Kubernetes Version</p>
              <p className="text-xl font-bold text-[#1A1A1A] mt-1">
                {snapshot.version.gitVersion || 'Unknown'}
              </p>
              <p className="text-[11px] text-[#6C757D] mt-1">
                {snapshot.version.platform || 'linux'} · {snapshot.version.goVersion || ''}
              </p>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF]">
              <p className="text-xs text-[#6C757D]">Nodes Ready</p>
              <p className="text-xl font-bold text-emerald-600 mt-1">
                {readyNodes} / {snapshot.nodes.length}
              </p>
              <p className="text-[11px] text-[#6C757D] mt-1">
                {totalCpuAlloc.toFixed(1)} / {totalCpuCap.toFixed(1)} CPU · {totalMemAlloc.toFixed(1)} / {totalMemCap.toFixed(1)} GiB
              </p>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF]">
              <p className="text-xs text-[#6C757D]">Pods</p>
              <p className="text-xl font-bold text-[#0D6EFD] mt-1">{snapshot.pods.length}</p>
              <p className="text-[11px] text-[#6C757D] mt-1">
                Running: {podPhases.Running || 0} · Pending: {podPhases.Pending || 0} · Failed: {podPhases.Failed || 0}
              </p>
            </div>

            <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF]">
              <p className="text-xs text-[#6C757D]">Warning Events</p>
              <p className={`text-xl font-bold mt-1 ${warningEvents.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                {warningEvents.length}
              </p>
              <p className="text-[11px] text-[#6C757D] mt-1">
                Total events: {snapshot.events.length}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {[
              ['Deployments', snapshot.deployments.length],
              ['StatefulSets', snapshot.statefulSets.length],
              ['DaemonSets', snapshot.daemonSets.length],
              ['ReplicaSets', snapshot.replicaSets.length],
              ['Jobs', snapshot.jobs.length],
              ['CronJobs', snapshot.cronJobs.length],
              ['Services', snapshot.services.length],
              ['Ingresses', snapshot.ingresses.length],
              ['PVCs', snapshot.pvcs.length],
              ['StorageClasses', snapshot.storageClasses.length],
              ['ConfigMaps', snapshot.configMaps.length],
              ['Secrets', snapshot.secrets.length],
            ].map(([label, count]) => (
              <div key={String(label)} className="p-3 bg-white rounded-xl border border-[#E9ECEF]">
                <p className="text-[11px] text-[#6C757D]">{label}</p>
                <p className="text-lg font-bold text-[#1A1A1A]">{count}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* NODES TAB */}
      {viewMode === 'admin' && tab === 'nodes' && (
        <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#E9ECEF] flex items-center justify-between">
            <span className="text-xs font-bold text-[#495057]">Cluster Nodes ({snapshot.nodes.length})</span>
            <button
              onClick={handleAddNode}
              disabled={addingNode}
              className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus size={12} /> {addingNode ? 'Provisioning Node...' : 'Add Agent Node (k3d)'}
            </button>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
              <tr className="text-left">
                <th className="p-3">Name</th>
                <th className="p-3">Status</th>
                <th className="p-3">Roles</th>
                <th className="p-3">Internal IP</th>
                <th className="p-3">CPU / Mem (Alloc)</th>
                <th className="p-3">Kubelet / Runtime</th>
                <th className="p-3">Age</th>
                <th className="p-3">Controls</th>
              </tr>
            </thead>
            <tbody>
              {filterList(snapshot.nodes).map((n) => {
                const ready = (n.status?.conditions || []).find((c: any) => c.type === 'Ready')?.status === 'True';
                const unschedulable = Boolean(n.spec?.unschedulable);
                const roles = Object.keys(n.metadata?.labels || {})
                  .filter((k) => k.startsWith('node-role.kubernetes.io/'))
                  .map((k) => k.replace('node-role.kubernetes.io/', ''))
                  .join(', ') || 'worker';
                const ip = (n.status?.addresses || []).find((a: any) => a.type === 'InternalIP')?.address || '—';
                const info = n.status?.nodeInfo || {};
                return (
                  <tr
                    key={n.metadata?.name}
                    onClick={() => openInspector(n, 'Node')}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#0D6EFD]">{n.metadata?.name}</td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${ready ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                        {ready ? 'Ready' : 'NotReady'}
                      </span>
                      {unschedulable && (
                        <span className="ml-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-semibold">
                          Cordoned
                        </span>
                      )}
                    </td>
                    <td className="p-3">{roles}</td>
                    <td className="p-3 font-mono">{ip}</td>
                    <td className="p-3 font-mono">
                      {n.status?.allocatable?.cpu || '—'} / {parseMemGi(n.status?.allocatable?.memory).toFixed(1)}Gi
                    </td>
                    <td className="p-3 font-mono">{info.kubeletVersion} · {info.containerRuntimeVersion}</td>
                    <td className="p-3">{formatAge(n.metadata?.creationTimestamp)}</td>
                    <td className="p-3" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() =>
                          handleClusterAction({
                            action: unschedulable ? 'uncordon' : 'cordon',
                            targetKind: 'Node',
                            targetName: n.metadata?.name,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg border border-[#DEE2E6] bg-white hover:bg-[#F1F3F5] text-[11px] font-semibold flex items-center gap-1"
                      >
                        {unschedulable ? <ShieldCheck size={11} /> : <ShieldOff size={11} />}
                        {unschedulable ? 'Uncordon' : 'Cordon'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* PODS TAB */}
      {viewMode === 'admin' && tab === 'pods' && (
        <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
              <tr className="text-left">
                <th className="p-3">Pod</th>
                <th className="p-3">Namespace</th>
                <th className="p-3">Phase</th>
                <th className="p-3">Ready</th>
                <th className="p-3">Restarts</th>
                <th className="p-3">Node</th>
                <th className="p-3">Pod IP</th>
                <th className="p-3">QoS</th>
                <th className="p-3">Age</th>
                <th className="p-3">Controls</th>
              </tr>
            </thead>
            <tbody>
              {filterList(snapshot.pods).map((p) => {
                const statuses = p.status?.containerStatuses || [];
                const readyCount = statuses.filter((s: any) => s.ready).length;
                const restarts = statuses.reduce((s: number, c: any) => s + (c.restartCount || 0), 0);
                const waiting = statuses.find((s: any) => s.state?.waiting?.reason)?.state?.waiting?.reason;
                const phase = waiting || p.status?.phase || 'Unknown';
                return (
                  <tr
                    key={`${p.metadata?.namespace}/${p.metadata?.name}`}
                    onClick={() => openInspector(p, 'Pod')}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#0D6EFD]">{p.metadata?.name}</td>
                    <td className="p-3">{p.metadata?.namespace}</td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${
                        phase === 'Running' || phase === 'Succeeded'
                          ? 'bg-emerald-50 text-emerald-700'
                          : phase === 'Pending'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-red-50 text-red-700'
                      }`}>
                        {phase}
                      </span>
                    </td>
                    <td className="p-3 font-mono">{readyCount}/{statuses.length || p.spec?.containers?.length || 0}</td>
                    <td className="p-3 font-mono">{restarts}</td>
                    <td className="p-3 font-mono">{p.spec?.nodeName || '—'}</td>
                    <td className="p-3 font-mono">{p.status?.podIP || '—'}</td>
                    <td className="p-3">{p.status?.qosClass || '—'}</td>
                    <td className="p-3">{formatAge(p.metadata?.creationTimestamp)}</td>
                    <td className="p-3 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => { openInspector(p, 'Pod'); loadLogs(p); }}
                        className="px-2 py-1 rounded bg-[#E7F1FF] text-[#0D6EFD] text-[11px] font-semibold"
                      >
                        Logs
                      </button>
                      <button
                        onClick={() => handleDeleteResource('Pod', p.metadata?.namespace, p.metadata?.name)}
                        className="p-1 text-[#ADB5BD] hover:text-red-500"
                        title="Delete / Restart Pod"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* WORKLOADS TAB */}
      {viewMode === 'admin' && tab === 'workloads' && (
        <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
              <tr className="text-left">
                <th className="p-3">Kind</th>
                <th className="p-3">Name</th>
                <th className="p-3">Namespace</th>
                <th className="p-3">Ready / Desired</th>
                <th className="p-3">Images</th>
                <th className="p-3">Age</th>
                <th className="p-3">Controls</th>
              </tr>
            </thead>
            <tbody>
              {filterList([
                ...snapshot.deployments.map((x) => ({ ...x, _kind: 'Deployment' })),
                ...snapshot.statefulSets.map((x) => ({ ...x, _kind: 'StatefulSet' })),
                ...snapshot.daemonSets.map((x) => ({ ...x, _kind: 'DaemonSet' })),
                ...snapshot.jobs.map((x) => ({ ...x, _kind: 'Job' })),
                ...snapshot.cronJobs.map((x) => ({ ...x, _kind: 'CronJob' })),
              ]).map((w) => {
                const containers = w.spec?.template?.spec?.containers || w.spec?.jobTemplate?.spec?.template?.spec?.containers || [];
                const images = containers.map((c: any) => c.image).join(', ');
                const ready = w.status?.readyReplicas ?? w.status?.numberReady ?? w.status?.succeeded ?? 0;
                const desired = w.spec?.replicas ?? w.status?.desiredNumberScheduled ?? w.spec?.completions ?? 1;
                const isScalable = w._kind === 'Deployment' || w._kind === 'StatefulSet';
                return (
                  <tr
                    key={`${w._kind}/${w.metadata?.namespace}/${w.metadata?.name}`}
                    onClick={() => openInspector(w, w._kind)}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-semibold">{w._kind}</td>
                    <td className="p-3 font-bold text-[#0D6EFD]">{w.metadata?.name}</td>
                    <td className="p-3">{w.metadata?.namespace}</td>
                    <td className="p-3 font-mono">{ready}/{desired}</td>
                    <td className="p-3 font-mono truncate max-w-xs">{images || '—'}</td>
                    <td className="p-3">{formatAge(w.metadata?.creationTimestamp)}</td>
                    <td className="p-3 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {w._kind === 'Deployment' && (
                        <>
                          <button
                            onClick={() =>
                              handleClusterAction({
                                action: 'restart-deployment',
                                targetKind: 'Deployment',
                                targetName: w.metadata?.name,
                                namespace: w.metadata?.namespace,
                              })
                            }
                            className="p-1 rounded border border-[#DEE2E6] bg-white hover:bg-[#F1F3F5]"
                            title="Restart rollout"
                          >
                            <RotateCw size={11} />
                          </button>
                          <button
                            onClick={() =>
                              handleClusterAction({
                                action: w.spec?.paused ? 'resume-deployment' : 'pause-deployment',
                                targetKind: 'Deployment',
                                targetName: w.metadata?.name,
                                namespace: w.metadata?.namespace,
                              })
                            }
                            className="p-1 rounded border border-[#DEE2E6] bg-white hover:bg-[#F1F3F5]"
                            title={w.spec?.paused ? 'Resume' : 'Pause'}
                          >
                            {w.spec?.paused ? <Play size={11} /> : <Pause size={11} />}
                          </button>
                        </>
                      )}
                      {isScalable && (
                        <>
                          <button
                            onClick={() =>
                              handleClusterAction({
                                action: 'scale-deployment',
                                targetKind: w._kind,
                                targetName: w.metadata?.name,
                                namespace: w.metadata?.namespace,
                                replicas: Math.max(0, Number(desired) - 1),
                              })
                            }
                            className="px-1.5 py-0.5 rounded border border-[#DEE2E6] bg-white text-[11px] font-bold"
                            title="Scale down"
                          >
                            -
                          </button>
                          <button
                            onClick={() =>
                              handleClusterAction({
                                action: 'scale-deployment',
                                targetKind: w._kind,
                                targetName: w.metadata?.name,
                                namespace: w.metadata?.namespace,
                                replicas: Number(desired) + 1,
                              })
                            }
                            className="px-1.5 py-0.5 rounded border border-[#DEE2E6] bg-white text-[11px] font-bold"
                            title="Scale up"
                          >
                            +
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => handleDeleteResource(w._kind, w.metadata?.namespace, w.metadata?.name)}
                        className="p-1 text-[#ADB5BD] hover:text-red-500"
                        title="Delete workload"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* NETWORK TAB */}
      {viewMode === 'admin' && tab === 'network' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#E9ECEF] flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-xs uppercase tracking-wider text-[#6C757D]">
                Services ({snapshot.services.length})
              </h4>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    filterList(snapshot.services).forEach((s) => {
                      const key = `${s.metadata?.namespace}/${s.metadata?.name}`;
                      next[key] = true;
                    });
                    setSelectedServiceKeys(next);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-[#DEE2E6] bg-[#F8F9FA] hover:bg-gray-100"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedServiceKeys({})}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-[#DEE2E6] bg-white hover:bg-gray-50"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={registeringGateway || Object.values(selectedServiceKeys).filter(Boolean).length === 0}
                  onClick={async () => {
                    const chosen = filterList(snapshot.services)
                      .filter((s) => selectedServiceKeys[`${s.metadata?.namespace}/${s.metadata?.name}`])
                      .map((s) => ({
                        name: s.metadata?.name || '',
                        namespace: s.metadata?.namespace || 'default',
                        port: Number(s.spec?.ports?.[0]?.port || 8080),
                        creationTimestamp: s.metadata?.creationTimestamp,
                      }));
                    if (chosen.length === 0) return;
                    setRegisteringGateway(true);
                    try {
                      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/gateway/register`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ services: chosen }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'Registration failed');
                      setGatewayBanner({
                        portForwardCmd: data.gatewayPortForwardCmd,
                        url: data.gatewayUrl,
                        count: chosen.length,
                      });
                      setGatewayRegisteredNames(chosen.map((c) => c.name));
                      setActionBanner({
                        ok: true,
                        text: `Registered ${chosen.length} service(s) to API Gateway & Test App (auto-forwarded on http://127.0.0.1:8088).`,
                      });
                      await loadSnapshot();
                    } catch (err) {
                      setActionBanner({
                        ok: false,
                        text: err instanceof Error ? err.message : 'API Gateway registration failed',
                      });
                    } finally {
                      setRegisteringGateway(false);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-bold rounded-xl bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white disabled:opacity-50"
                >
                  {registeringGateway
                    ? 'Registering...'
                    : `Register to API Gateway (${Object.values(selectedServiceKeys).filter(Boolean).length})`}
                </button>
                <button
                  type="button"
                  disabled={registeringGateway || Object.values(selectedServiceKeys).filter(Boolean).length === 0}
                  onClick={async () => {
                    const chosenNames = filterList(snapshot.services)
                      .filter((s) => selectedServiceKeys[`${s.metadata?.namespace}/${s.metadata?.name}`])
                      .map((s) => s.metadata?.name || '')
                      .filter(Boolean);
                    if (chosenNames.length === 0) return;
                    setRegisteringGateway(true);
                    try {
                      const res = await fetch(`/api/kubeview/clusters/${encodeURIComponent(clusterId)}/gateway/unregister`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ serviceNames: chosenNames }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'Unregister failed');
                      if (Array.isArray(data.remainingServices)) {
                        setGatewayRegisteredNames(data.remainingServices.map((s: any) => s.serviceName));
                      }
                      setActionBanner({
                        ok: true,
                        text: `Unregistered ${chosenNames.length} service(s) from API Gateway.`,
                      });
                      await loadSnapshot();
                    } catch (err) {
                      setActionBanner({
                        ok: false,
                        text: err instanceof Error ? err.message : 'Unregister failed',
                      });
                    } finally {
                      setRegisteringGateway(false);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-bold rounded-xl border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50"
                >
                  Unregister from Gateway
                </button>
              </div>
            </div>

            {gatewayBanner && (
              <div className="mx-4 my-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold">API Gateway Ready ({gatewayBanner.count} services registered)!</span>{' '}
                  Default Gateway Port-Forward:{' '}
                  <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-emerald-200">
                    {gatewayBanner.portForwardCmd}
                  </code>
                </div>
                <a
                  href={gatewayBanner.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                >
                  Open API Gateway &amp; Test App →
                </a>
              </div>
            )}

            <table className="w-full text-xs">
              <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
                <tr className="text-left">
                  <th className="p-3 w-8">Sel</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Namespace</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">ClusterIP</th>
                  <th className="p-3">Ports</th>
                  <th className="p-3">API Gateway</th>
                  <th className="p-3">Age</th>
                </tr>
              </thead>
              <tbody>
                {filterList(snapshot.services).map((s) => {
                  const key = `${s.metadata?.namespace}/${s.metadata?.name}`;
                  const isChecked = Boolean(selectedServiceKeys[key]);
                  const isRegistered = gatewayRegisteredNames.includes(s.metadata?.name);
                  return (
                    <tr
                      key={key}
                      onClick={() => { setInspected(s); setPodLogs(null); }}
                      className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                    >
                      <td className="p-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            setSelectedServiceKeys((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="rounded border-gray-300 text-[#0D6EFD]"
                        />
                      </td>
                      <td className="p-3 font-bold text-[#0D6EFD]">{s.metadata?.name}</td>
                      <td className="p-3">{s.metadata?.namespace}</td>
                      <td className="p-3">{s.spec?.type || 'ClusterIP'}</td>
                      <td className="p-3 font-mono">{s.spec?.clusterIP || '—'}</td>
                      <td className="p-3 font-mono">
                        {(s.spec?.ports || []).map((p: any) => `${p.port}:${p.targetPort}/${p.protocol || 'TCP'}`).join(', ')}
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isRegistered ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-gray-100 text-gray-600'}`}>
                          {isRegistered ? 'Registered' : 'Not Registered'}
                        </span>
                      </td>
                      <td className="p-3">{formatAge(s.metadata?.creationTimestamp)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
            <h4 className="px-4 py-3 font-bold text-xs uppercase tracking-wider text-[#6C757D] border-b border-[#E9ECEF]">
              Ingresses ({snapshot.ingresses.length})
            </h4>
            <table className="w-full text-xs">
              <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
                <tr className="text-left">
                  <th className="p-3">Name</th>
                  <th className="p-3">Namespace</th>
                  <th className="p-3">Class</th>
                  <th className="p-3">Hosts</th>
                  <th className="p-3">Age</th>
                </tr>
              </thead>
              <tbody>
                {filterList(snapshot.ingresses).map((ing) => (
                  <tr
                    key={`${ing.metadata?.namespace}/${ing.metadata?.name}`}
                    onClick={() => { setInspected(ing); setPodLogs(null); }}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#0D6EFD]">{ing.metadata?.name}</td>
                    <td className="p-3">{ing.metadata?.namespace}</td>
                    <td className="p-3">{ing.spec?.ingressClassName || '—'}</td>
                    <td className="p-3 font-mono">{(ing.spec?.rules || []).map((r: any) => r.host || '*').join(', ')}</td>
                    <td className="p-3">{formatAge(ing.metadata?.creationTimestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STORAGE & CONFIG TAB */}
      {viewMode === 'admin' && tab === 'storage' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
            <h4 className="px-4 py-3 font-bold text-xs uppercase tracking-wider text-[#6C757D] border-b border-[#E9ECEF]">
              PVCs ({snapshot.pvcs.length}) &amp; StorageClasses ({snapshot.storageClasses.length})
            </h4>
            <table className="w-full text-xs">
              <tbody>
                {filterList(snapshot.pvcs).map((pvc) => (
                  <tr
                    key={`${pvc.metadata?.namespace}/${pvc.metadata?.name}`}
                    onClick={() => { setInspected(pvc); setPodLogs(null); }}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#0D6EFD]">PVC: {pvc.metadata?.name}</td>
                    <td className="p-3">{pvc.metadata?.namespace}</td>
                    <td className="p-3">{pvc.status?.phase}</td>
                    <td className="p-3 font-mono">{pvc.spec?.storageClassName || '—'}</td>
                  </tr>
                ))}
                {filterList(snapshot.storageClasses).map((sc) => (
                  <tr
                    key={sc.metadata?.name}
                    onClick={() => { setInspected(sc); setPodLogs(null); }}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#1A1A1A]">SC: {sc.metadata?.name}</td>
                    <td className="p-3">cluster</td>
                    <td className="p-3 font-mono">{sc.provisioner}</td>
                    <td className="p-3">{sc.reclaimPolicy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
            <h4 className="px-4 py-3 font-bold text-xs uppercase tracking-wider text-[#6C757D] border-b border-[#E9ECEF]">
              ConfigMaps ({snapshot.configMaps.length}) &amp; Secrets ({snapshot.secrets.length}, Redacted)
            </h4>
            <table className="w-full text-xs">
              <tbody>
                {filterList(snapshot.configMaps).map((cm) => (
                  <tr
                    key={`cm-${cm.metadata?.namespace}/${cm.metadata?.name}`}
                    onClick={() => { setInspected(cm); setPodLogs(null); }}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#0D6EFD]">CM: {cm.metadata?.name}</td>
                    <td className="p-3">{cm.metadata?.namespace}</td>
                    <td className="p-3 font-mono">{Object.keys(cm.data || {}).length} keys</td>
                  </tr>
                ))}
                {filterList(snapshot.secrets).map((sec) => (
                  <tr
                    key={`sec-${sec.metadata?.namespace}/${sec.metadata?.name}`}
                    onClick={() => { setInspected(sec); setPodLogs(null); }}
                    className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                  >
                    <td className="p-3 font-bold text-[#1A1A1A]">Secret: {sec.metadata?.name}</td>
                    <td className="p-3">{sec.metadata?.namespace}</td>
                    <td className="p-3 font-mono">{sec.type} ({Object.keys(sec.data || {}).length} keys)</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* NAMESPACES TAB */}
      {viewMode === 'admin' && tab === 'namespaces' && (
        <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
              <tr className="text-left">
                <th className="p-3">Namespace</th>
                <th className="p-3">Status</th>
                <th className="p-3">Labels</th>
                <th className="p-3">Age</th>
              </tr>
            </thead>
            <tbody>
              {filterList(snapshot.namespaces).map((ns) => (
                <tr
                  key={ns.metadata?.name}
                  onClick={() => { setInspected(ns); setPodLogs(null); }}
                  className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                >
                  <td className="p-3 font-bold text-[#0D6EFD]">{ns.metadata?.name}</td>
                  <td className="p-3">{ns.status?.phase || 'Active'}</td>
                  <td className="p-3 font-mono">{JSON.stringify(ns.metadata?.labels || {})}</td>
                  <td className="p-3">{formatAge(ns.metadata?.creationTimestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* EVENTS TAB */}
      {viewMode === 'admin' && tab === 'events' && (
        <div className="bg-white rounded-2xl border border-[#E9ECEF] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8F9FA] text-[#6C757D] border-b border-[#E9ECEF]">
              <tr className="text-left">
                <th className="p-3">Type</th>
                <th className="p-3">Reason</th>
                <th className="p-3">Object</th>
                <th className="p-3">Message</th>
                <th className="p-3">Count</th>
                <th className="p-3">Last Seen</th>
              </tr>
            </thead>
            <tbody>
              {filterList(snapshot.events).map((ev, idx) => (
                <tr
                  key={`${ev.metadata?.name}-${idx}`}
                  onClick={() => { setInspected(ev); setPodLogs(null); }}
                  className="border-b border-[#F1F3F5] hover:bg-[#F8F9FA] cursor-pointer"
                >
                  <td className="p-3">
                    {ev.type === 'Warning' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-semibold">
                        <AlertTriangle size={11} /> Warning
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                        <CheckCircle2 size={11} /> Normal
                      </span>
                    )}
                  </td>
                  <td className="p-3 font-semibold">{ev.reason}</td>
                  <td className="p-3 font-mono">
                    {ev.involvedObject?.kind}/{ev.involvedObject?.name}
                  </td>
                  <td className="p-3 max-w-md truncate">{ev.message}</td>
                  <td className="p-3 font-mono">{ev.count || 1}</td>
                  <td className="p-3">{formatAge(ev.lastTimestamp || ev.metadata?.creationTimestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* CREATE RESOURCE YAML MODAL */}
      {showCreateYaml && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-2xl max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-[#1A1A1A]">Create Kubernetes Resource (YAML)</h3>
              <button onClick={() => setShowCreateYaml(false)} className="p-1 text-[#6C757D]">
                <X size={18} />
              </button>
            </div>
            <textarea
              value={createYamlText}
              onChange={(e) => setCreateYamlText(e.target.value)}
              rows={14}
              className="w-full font-mono text-xs p-3 rounded-xl border border-[#DEE2E6] bg-[#F8F9FA]"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowCreateYaml(false)}
                className="px-4 py-2 rounded-xl border border-[#DEE2E6] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateResourceYaml}
                className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold"
              >
                Apply to Cluster
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MINUTE DETAIL INSPECTOR & CRUD MODAL */}
      {inspected && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E9ECEF] flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase text-[#0D6EFD]">{inspected.kind || 'Resource'}</p>
                <h3 className="font-bold text-lg text-[#1A1A1A]">
                  {inspected.metadata?.namespace ? `${inspected.metadata.namespace}/` : ''}
                  {inspected.metadata?.name}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {inspected.spec?.containers && (
                  <button
                    onClick={() => loadLogs(inspected)}
                    className="px-3 py-1.5 rounded-lg bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold flex items-center gap-1"
                  >
                    <Terminal size={13} /> {loadingLogs ? 'Loading...' : 'View Pod Logs'}
                  </button>
                )}
                <button
                  onClick={() => setIsEditingYaml((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-[#DEE2E6] text-xs font-semibold"
                >
                  {isEditingYaml ? 'View Read-Only' : 'Edit YAML'}
                </button>
                {isEditingYaml && (
                  <button
                    onClick={handleSaveEditedYaml}
                    className="px-3 py-1.5 rounded-lg bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Save size={12} /> Save
                  </button>
                )}
                {inspected.kind && inspected.metadata?.name && (
                  <button
                    onClick={() =>
                      handleDeleteResource(inspected.kind, inspected.metadata?.namespace, inspected.metadata.name)
                    }
                    className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 text-xs font-semibold flex items-center gap-1"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                )}
                <button
                  onClick={() => setInspected(null)}
                  className="p-1.5 rounded-lg text-[#6C757D] hover:bg-[#F8F9FA]"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {podLogs !== null && (
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#1A1A1A]">Container Logs</p>
                  <pre className="p-3 rounded-xl bg-[#1A1A1A] text-emerald-300 font-mono text-[11px] max-h-56 overflow-auto">
                    {podLogs}
                  </pre>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#F8F9FA] p-3 rounded-xl border border-[#E9ECEF]">
                <div><strong>UID:</strong> <span className="font-mono">{inspected.metadata?.uid || '—'}</span></div>
                <div><strong>Created:</strong> {inspected.metadata?.creationTimestamp || '—'}</div>
                <div className="col-span-2">
                  <strong>Labels:</strong>{' '}
                  <span className="font-mono">{JSON.stringify(inspected.metadata?.labels || {})}</span>
                </div>
              </div>

              {isEditingYaml ? (
                <textarea
                  value={editYaml}
                  onChange={(e) => setEditYaml(e.target.value)}
                  rows={16}
                  className="w-full p-4 rounded-xl bg-[#F8F9FA] border border-[#DEE2E6] font-mono text-[11px]"
                />
              ) : (
                <pre className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] font-mono text-[11px] overflow-auto max-h-96">
                  {yaml.dump(inspected, { noRefs: true })}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
      <AuditConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel}
        danger={pendingConfirm?.danger}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={async (reason) => {
          const fn = pendingConfirm?.onExecute;
          setPendingConfirm(null);
          if (fn) await fn(reason);
        }}
      />
    </div>
  );
};
