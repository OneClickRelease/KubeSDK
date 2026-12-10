import React from 'react';
import {
  Server,
  Box,
  Layers,
  Network,
  FolderTree,
  HardDrive,
  Cpu,
  RotateCw,
  Trash2,
  Plus,
  ShieldOff,
  ShieldCheck,
  Terminal,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { ClusterSnapshot } from './ClusterExplorer';
import { getLayerStyle } from '../../lib/layer-palette';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface ClusterVisualViewProps {
  snapshot: ClusterSnapshot;
  selectedNs: string;
  search: string;
  onInspect: (resource: any, kind?: string) => void;
  onInspectLogs: (pod: any) => void;
  onDelete: (kind: string, namespace: string | undefined, name: string) => void;
  onAction: (payload: {
    action: 'cordon' | 'uncordon' | 'restart-deployment' | 'pause-deployment' | 'resume-deployment' | 'scale-deployment';
    targetKind: string;
    targetName: string;
    namespace?: string;
    replicas?: number;
  }) => void;
  onAddNode: () => void;
  addingNode: boolean;
}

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

export const ClusterVisualView: React.FC<ClusterVisualViewProps> = ({
  snapshot,
  selectedNs,
  search,
  onInspect,
  onInspectLogs,
  onDelete,
  onAction,
  onAddNode,
  addingNode,
}) => {
  const [pov, setPov] = React.useState<'k8s' | 'nodes'>('k8s');
  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(new Set(['default', 'kttm-system', 'argo']));

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const q = search.trim().toLowerCase();
  const matchesSearch = (item: any) =>
    !q ||
    (item.metadata?.name || '').toLowerCase().includes(q) ||
    (item.metadata?.namespace || '').toLowerCase().includes(q);

  // Cluster-wide CPU & Memory capacity vs requested by Pods
  const totalCpuCap = snapshot.nodes.reduce((s, n) => s + parseCpuCores(n.status?.capacity?.cpu), 0);
  const totalCpuAlloc = snapshot.nodes.reduce((s, n) => s + parseCpuCores(n.status?.allocatable?.cpu), 0);
  const totalMemCap = snapshot.nodes.reduce((s, n) => s + parseMemGi(n.status?.capacity?.memory), 0);
  const totalMemAlloc = snapshot.nodes.reduce((s, n) => s + parseMemGi(n.status?.allocatable?.memory), 0);

  const podCpuReq = snapshot.pods.reduce((s, p) => {
    const containers = p.spec?.containers || [];
    return s + containers.reduce((cs: number, c: any) => cs + parseCpuCores(c.resources?.requests?.cpu), 0);
  }, 0);

  const podMemReq = snapshot.pods.reduce((s, p) => {
    const containers = p.spec?.containers || [];
    return s + containers.reduce((cs: number, c: any) => cs + parseMemGi(c.resources?.requests?.memory), 0);
  }, 0);

  const cpuPct = totalCpuAlloc > 0 ? Math.min(100, Math.round((podCpuReq / totalCpuAlloc) * 100)) : 0;
  const memPct = totalMemAlloc > 0 ? Math.min(100, Math.round((podMemReq / totalMemAlloc) * 100)) : 0;

  const visibleNamespaces = snapshot.namespaces.filter(
    (ns) =>
      (selectedNs === 'all' || ns.metadata?.name === selectedNs) &&
      (!q || (ns.metadata?.name || '').toLowerCase().includes(q) ||
        snapshot.pods.some((p) => p.metadata?.namespace === ns.metadata?.name && matchesSearch(p)))
  );

  return (
    <div className="space-y-5">
      {/* Top Resource Utilization & POV Switcher */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 p-5 bg-white rounded-2xl border border-[#E9ECEF] flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#6C757D]">
              Visual Perspective
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E7F1FF] text-[#0D6EFD]">
              {snapshot.version.gitVersion || 'Kubernetes'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setPov('k8s')}
              className={`p-3 rounded-xl border text-left transition-all ${
                pov === 'k8s'
                  ? 'border-[#0D6EFD] bg-[#E7F1FF]/60 text-[#0D6EFD]'
                  : 'border-[#E9ECEF] bg-[#F8F9FA] text-[#495057]'
              }`}
            >
              <FolderTree size={16} className="mb-1" />
              <p className="font-bold text-xs">Kubernetes App POV</p>
              <p className="text-[10px] opacity-80">Namespaces → Workloads → Pods</p>
            </button>
            <button
              onClick={() => setPov('nodes')}
              className={`p-3 rounded-xl border text-left transition-all ${
                pov === 'nodes'
                  ? 'border-[#0D6EFD] bg-[#E7F1FF]/60 text-[#0D6EFD]'
                  : 'border-[#E9ECEF] bg-[#F8F9FA] text-[#495057]'
              }`}
            >
              <Server size={16} className="mb-1" />
              <p className="font-bold text-xs">Worker Node POV</p>
              <p className="text-[10px] opacity-80">Nodes → Scheduled Pods</p>
            </button>
          </div>
        </div>

        {/* CPU Allocation Card */}
        <div className="lg:col-span-4 p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm text-[#1A1A1A]">
              <Cpu size={16} className="text-[#0D6EFD]" /> CPU Allocation
            </div>
            <span className="text-xs font-mono font-bold text-[#0D6EFD]">{cpuPct}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[#F1F3F5] overflow-hidden">
            <div className="h-full bg-[#0D6EFD] rounded-full transition-all" style={{ width: `${cpuPct}%` }} />
          </div>
          <div className="grid grid-cols-3 text-[11px] text-[#6C757D]">
            <div>Requested: <strong className="text-[#1A1A1A]">{podCpuReq.toFixed(2)}c</strong></div>
            <div>Allocatable: <strong className="text-[#1A1A1A]">{totalCpuAlloc.toFixed(1)}c</strong></div>
            <div>Available: <strong className="text-emerald-600">{Math.max(0, totalCpuAlloc - podCpuReq).toFixed(2)}c</strong></div>
          </div>
          <p className="text-[10px] text-[#ADB5BD]">Total Node Capacity: {totalCpuCap.toFixed(1)} cores</p>
        </div>

        {/* Memory Allocation Card */}
        <div className="lg:col-span-4 p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm text-[#1A1A1A]">
              <HardDrive size={16} className="text-emerald-600" /> Memory Allocation
            </div>
            <span className="text-xs font-mono font-bold text-emerald-600">{memPct}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[#F1F3F5] overflow-hidden">
            <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${memPct}%` }} />
          </div>
          <div className="grid grid-cols-3 text-[11px] text-[#6C757D]">
            <div>Requested: <strong className="text-[#1A1A1A]">{podMemReq.toFixed(2)} GiB</strong></div>
            <div>Allocatable: <strong className="text-[#1A1A1A]">{totalMemAlloc.toFixed(1)} GiB</strong></div>
            <div>Available: <strong className="text-emerald-600">{Math.max(0, totalMemAlloc - podMemReq).toFixed(2)} GiB</strong></div>
          </div>
          <p className="text-[10px] text-[#ADB5BD]">Total Node Capacity: {totalMemCap.toFixed(1)} GiB</p>
        </div>
      </div>

      {/* PERSPECTIVE 1: WORKER NODE POINT OF VIEW */}
      {pov === 'nodes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-[#1A1A1A]">
              Cluster Infrastructure ({snapshot.nodes.length} Nodes)
            </h3>
            <button
              onClick={onAddNode}
              disabled={addingNode}
              className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus size={13} /> {addingNode ? 'Provisioning...' : 'Add Agent Node (k3d)'}
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {snapshot.nodes.filter(matchesSearch).map((node) => {
              const nodeName = node.metadata?.name || 'node';
              const ready = (node.status?.conditions || []).find((c: any) => c.type === 'Ready')?.status === 'True';
              const unschedulable = Boolean(node.spec?.unschedulable);
              const nodePods = snapshot.pods.filter((p) => p.spec?.nodeName === nodeName && matchesSearch(p));
              const nodeCpuCap = parseCpuCores(node.status?.allocatable?.cpu);
              const nodeMemCap = parseMemGi(node.status?.allocatable?.memory);
              const nodeCpuUsed = nodePods.reduce(
                (s, p) => s + (p.spec?.containers || []).reduce((cs: number, c: any) => cs + parseCpuCores(c.resources?.requests?.cpu), 0),
                0
              );
              const nodeMemUsed = nodePods.reduce(
                (s, p) => s + (p.spec?.containers || []).reduce((cs: number, c: any) => cs + parseMemGi(c.resources?.requests?.memory), 0),
                0
              );

              return (
                <div
                  key={nodeName}
                  className={`p-5 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4 ${
                    ready ? getLayerStyle('node').leftBorder : getLayerStyle('error').leftBorder
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      onClick={() => onInspect(node, 'Node')}
                      className="flex items-center gap-3 cursor-pointer"
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-white bg-gradient-to-br shadow-xs ${
                        ready ? getLayerStyle('node').gradient : getLayerStyle('error').gradient
                      }`}>
                        <Server size={20} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-[#0D6EFD]">{nodeName}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                            ready ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                          }`}>
                            {ready ? 'Ready' : 'NotReady'}
                          </span>
                          {unschedulable && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold">
                              Cordoned
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-[#6C757D]">
                          {node.status?.nodeInfo?.kubeletVersion} · {node.status?.nodeInfo?.osImage}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() =>
                        onAction({
                          action: unschedulable ? 'uncordon' : 'cordon',
                          targetKind: 'Node',
                          targetName: nodeName,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[#DEE2E6] bg-[#F8F9FA] text-xs font-semibold flex items-center gap-1"
                    >
                      {unschedulable ? <ShieldCheck size={12} /> : <ShieldOff size={12} />}
                      {unschedulable ? 'Uncordon' : 'Cordon'}
                    </button>
                  </div>

                  {/* Node Resource Bars */}
                  <div className="grid grid-cols-2 gap-3 text-[11px] bg-[#F8F9FA] p-3 rounded-xl border border-[#E9ECEF]">
                    <div>
                      <span className="text-[#6C757D]">CPU Allocated:</span>{' '}
                      <strong>{nodeCpuUsed.toFixed(2)} / {nodeCpuCap.toFixed(1)} cores</strong>
                    </div>
                    <div>
                      <span className="text-[#6C757D]">Memory Allocated:</span>{' '}
                      <strong>{nodeMemUsed.toFixed(2)} / {nodeMemCap.toFixed(1)} GiB</strong>
                    </div>
                  </div>

                  {/* Nested Pods on this Node */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#6C757D]">
                      Scheduled Pods ({nodePods.length})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                      {nodePods.map((pod) => {
                        const phase = pod.status?.phase || 'Unknown';
                        return (
                          <div
                            key={`${pod.metadata?.namespace}/${pod.metadata?.name}`}
                            onClick={() => onInspect(pod, 'Pod')}
                            className="p-2.5 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] hover:border-[#0D6EFD] cursor-pointer flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Box size={14} className={phase === 'Running' ? 'text-emerald-600 shrink-0' : 'text-amber-500 shrink-0'} />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#1A1A1A] truncate">{pod.metadata?.name}</p>
                                <p className="text-[10px] text-[#6C757D] truncate">{pod.metadata?.namespace} · {phase}</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => onInspectLogs(pod)}
                                className="p-1 rounded bg-[#E7F1FF] text-[#0D6EFD]"
                                title="View Logs"
                              >
                                <Terminal size={11} />
                              </button>
                              <button
                                onClick={() => onDelete('Pod', pod.metadata?.namespace, pod.metadata?.name)}
                                className="p-1 text-[#ADB5BD] hover:text-red-500"
                                title="Delete Pod"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* PERSPECTIVE 2: KUBERNETES APP / NAMESPACE POINT OF VIEW */}
      {pov === 'k8s' && (
        <div className="space-y-3">
          {visibleNamespaces.map((nsObj) => {
            const ns = nsObj.metadata?.name || 'default';
            const isOpen = expandedKeys.has(ns) || selectedNs !== 'all' || Boolean(q);
            const nsDeployments = snapshot.deployments.filter((d) => d.metadata?.namespace === ns && matchesSearch(d));
            const nsServices = snapshot.services.filter((s) => s.metadata?.namespace === ns && matchesSearch(s));
            const nsIngresses = snapshot.ingresses.filter((i) => i.metadata?.namespace === ns && matchesSearch(i));
            const nsPods = snapshot.pods.filter((p) => p.metadata?.namespace === ns && matchesSearch(p));
            const nsPvcs = snapshot.pvcs.filter((p) => p.metadata?.namespace === ns && matchesSearch(p));

            return (
              <div
                key={ns}
                className={`bg-white rounded-2xl border border-[#E9ECEF] shadow-sm overflow-hidden ${getLayerStyle('workload').leftBorder}`}
              >
                <div
                  onClick={() => toggleExpand(ns)}
                  className={`px-5 py-3.5 border-b border-[#E9ECEF] flex flex-wrap items-center justify-between gap-3 cursor-pointer ${getLayerStyle('workload').bgGradient}`}
                >
                  <div className="flex items-center gap-2.5">
                    {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <FolderTree size={16} className="text-[#0D6EFD]" />
                    <span className="font-bold text-sm text-[#1A1A1A]">{ns}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                      {nsObj.status?.phase || 'Active'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6C757D]">
                    <span>{nsIngresses.length} Ingress</span>·
                    <span>{nsServices.length} Services</span>·
                    <span>{nsDeployments.length} Deployments</span>·
                    <span>{nsPods.length} Pods</span>·
                    <span>{nsPvcs.length} PVCs</span>
                  </div>
                </div>

                {isOpen && (
                  <div className="p-5 space-y-4">
                    {/* Edge & Networking */}
                    {(nsIngresses.length > 0 || nsServices.length > 0) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {nsIngresses.map((ing) => {
                          const st = getLayerStyle('edge');
                          return (
                          <div
                            key={ing.metadata?.name}
                            onClick={() => onInspect(ing, 'Ingress')}
                            className={`p-3.5 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] hover:border-[#0D6EFD] cursor-pointer flex items-center justify-between ${st.leftBorder}`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${st.gradient} text-white flex items-center justify-center shrink-0`}>
                                <Network size={14} />
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold truncate">Ingress: {ing.metadata?.name}</p>
                                <p className="text-[11px] font-mono text-[#6C757D] truncate">
                                  {(ing.spec?.rules || []).map((r: any) => r.host || '*').join(', ')}
                                </p>
                              </div>
                            </div>
                          </div>
                          );
                        })}
                        {nsServices.map((svc) => {
                          const st = getLayerStyle('service');
                          return (
                          <div
                            key={svc.metadata?.name}
                            onClick={() => onInspect(svc, 'Service')}
                            className={`p-3.5 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] hover:border-[#0D6EFD] cursor-pointer flex items-center justify-between ${st.leftBorder}`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${st.gradient} text-white flex items-center justify-center shrink-0`}>
                                <Network size={14} />
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold truncate">Service: {svc.metadata?.name}</p>
                                <p className="text-[11px] font-mono text-[#6C757D] truncate">
                                  {svc.spec?.type || 'ClusterIP'} · {svc.spec?.clusterIP}
                                </p>
                              </div>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Workloads (Deployments) */}
                    {nsDeployments.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {nsDeployments.map((dep) => {
                          const ready = dep.status?.readyReplicas ?? 0;
                          const desired = dep.spec?.replicas ?? 1;
                          const st = getLayerStyle('workload');
                          return (
                            <div
                              key={dep.metadata?.name}
                              onClick={() => onInspect(dep, 'Deployment')}
                              className={`p-4 rounded-xl border border-[#E9ECEF] bg-[#F8F9FA] hover:border-[#0D6EFD] cursor-pointer space-y-2 ${st.leftBorder}`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className={`w-6 h-6 rounded-lg bg-gradient-to-br ${st.gradient} text-white flex items-center justify-center shrink-0`}>
                                    <Layers size={12} />
                                  </div>
                                  <span className="font-bold text-xs truncate">{dep.metadata?.name}</span>
                                </div>
                                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                  ready === desired ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                                }`}>
                                  {ready}/{desired} Ready
                                </span>
                              </div>
                              <div className="flex items-center justify-between pt-1" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() =>
                                      onAction({
                                        action: 'restart-deployment',
                                        targetKind: 'Deployment',
                                        targetName: dep.metadata?.name,
                                        namespace: ns,
                                      })
                                    }
                                    className="px-2 py-1 rounded bg-white border border-[#DEE2E6] text-[10px] font-semibold flex items-center gap-1"
                                  >
                                    <RotateCw size={10} /> Restart
                                  </button>
                                  <button
                                    onClick={() =>
                                      onAction({
                                        action: 'scale-deployment',
                                        targetKind: 'Deployment',
                                        targetName: dep.metadata?.name,
                                        namespace: ns,
                                        replicas: Number(desired) + 1,
                                      })
                                    }
                                    className="px-2 py-1 rounded bg-white border border-[#DEE2E6] text-[10px] font-semibold"
                                  >
                                    +1 Replica
                                  </button>
                                </div>
                                <button
                                  onClick={() => onDelete('Deployment', ns, dep.metadata?.name)}
                                  className="p-1 text-[#ADB5BD] hover:text-red-500"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Pods */}
                    {nsPods.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                        {nsPods.map((pod) => {
                          const phase = pod.status?.phase || 'Unknown';
                          return (
                            <div
                              key={pod.metadata?.name}
                              onClick={() => onInspect(pod, 'Pod')}
                              className="p-3 rounded-xl border border-[#E9ECEF] bg-white hover:border-[#0D6EFD] cursor-pointer flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Box size={14} className={phase === 'Running' ? 'text-emerald-600 shrink-0' : 'text-red-500 shrink-0'} />
                                <div className="min-w-0">
                                  <p className="text-xs font-bold truncate">{pod.metadata?.name}</p>
                                  <p className="text-[10px] text-[#6C757D] truncate">{phase} · {pod.spec?.nodeName || 'unscheduled'}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => onInspectLogs(pod)}
                                  className="p-1 rounded bg-[#E7F1FF] text-[#0D6EFD]"
                                  title="Logs"
                                >
                                  <Terminal size={11} />
                                </button>
                                <button
                                  onClick={() => onDelete('Pod', ns, pod.metadata?.name)}
                                  className="p-1 text-[#ADB5BD] hover:text-red-500"
                                  title="Delete Pod"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
