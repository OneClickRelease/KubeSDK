import React from 'react';
import { motion } from 'motion/react';
import {
  Workflow,
  Plus,
  Play,
  Save,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  ArrowRight,
  FileCode2,
} from 'lucide-react';
import { getLayerStyle } from '../../lib/layer-palette';

interface NoCodeNode {
  id: string;
  name: string;
  type: string;
  inputType?: string;
  outputType?: string;
}

interface NoCodeEdge {
  source: string;
  target: string;
}

interface ConnectorDef {
  type: string;
  label: string;
  category: string;
  description: string;
  defaultInput?: string;
  defaultOutput?: string;
}

interface KubeNoCodeStudioProps {
  initialAppName?: string;
}

export const KubeNoCodeStudio: React.FC<KubeNoCodeStudioProps> = ({ initialAppName = 'daily-ledger-etl' }) => {
  const [appName, setAppName] = React.useState(initialAppName);
  const [connectors, setConnectors] = React.useState<ConnectorDef[]>([]);
  const [nodes, setNodes] = React.useState<NoCodeNode[]>([
    { id: 'source-s3', name: 'Read Ledger CSV', type: 'connector/s3', outputType: 'records' },
    { id: 'transform-py', name: 'Filter & Normalize', type: 'script/python', inputType: 'records', outputType: 'records' },
    { id: 'sink-pg', name: 'Write to Postgres', type: 'connector/postgres', inputType: 'records' },
  ]);
  const [edges, setEdges] = React.useState<NoCodeEdge[]>([
    { source: 'source-s3', target: 'transform-py' },
    { source: 'transform-py', target: 'sink-pg' },
  ]);
  const [selectedNodeId, setSelectedNodeId] = React.useState<string>('source-s3');
  const nextIdRef = React.useRef(1);
  const [edgeSource, setEdgeSource] = React.useState('');
  const [edgeTarget, setEdgeTarget] = React.useState('');
  const [compiledYaml, setCompiledYaml] = React.useState('');
  const [statusBanner, setStatusBanner] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    fetch('/api/nocode/connectors')
      .then((r) => r.json())
      .then((d) => setConnectors(d.connectors || []))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!initialAppName) return;
    setAppName(initialAppName);
    fetch(`/api/nocode/apps/${encodeURIComponent(initialAppName)}`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.nodes) && d.nodes.length > 0) {
          setNodes(d.nodes);
          setEdges(d.edges || []);
          setSelectedNodeId(d.nodes[0].id);
        }
      })
      .catch(() => {});
  }, [initialAppName]);

  const addNodeFromConnector = (c: ConnectorDef) => {
    const seq = nextIdRef.current++;
    const id = `${c.type.replace('/', '-')}-${seq}`;
    const node: NoCodeNode = {
      id,
      name: c.label,
      type: c.type,
      inputType: c.defaultInput,
      outputType: c.defaultOutput,
    };
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(id);
  };

  const handleAddEdge = () => {
    if (!edgeSource || !edgeTarget || edgeSource === edgeTarget) return;
    if (edges.some((e) => e.source === edgeSource && e.target === edgeTarget)) return;
    setEdges((prev) => [...prev, { source: edgeSource, target: edgeTarget }]);
  };

  const handleValidateAndCompile = async () => {
    const res = await fetch('/api/nocode/validate-graph', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: appName, nodes, edges }),
    });
    const data = await res.json();
    if (res.ok) {
      setCompiledYaml(data.k8sYaml || '');
      setStatusBanner({ ok: true, text: 'DAG validated (acyclic & type-safe) and compiled to KttmApp YAML.' });
    } else {
      setStatusBanner({ ok: false, text: data.error || 'Graph validation failed.' });
    }
  };

  const handleSaveApp = async () => {
    const res = await fetch(`/api/nocode/apps/${encodeURIComponent(appName)}/sync`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodes, edges }),
    });
    if (res.ok) {
      setStatusBanner({ ok: true, text: `Saved workflow "${appName}" to KubeNoCode Apps.` });
    }
  };

  const handleRunWorkflow = async () => {
    const res = await fetch('/api/nocode/workflows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: appName, nodes, edges }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusBanner({ ok: true, text: `Workflow accepted (Run ID: ${data.run?.id}).` });
    } else {
      setStatusBanner({ ok: false, text: data.error || 'Workflow submission failed.' });
    }
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);

  return (
    <motion.div
      key="nocode-studio"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
            KubeNoCode → Visual DAG Studio
          </p>
          <h2 className="text-3xl font-bold text-[#1A1A1A]">No-Code Workflow Studio</h2>
          <p className="text-[#6C757D]">
            Design, validate, and compile event-driven Kubernetes pipelines without writing boilerplate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={appName}
            onChange={(e) => setAppName(e.target.value)}
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white font-semibold"
            placeholder="Workflow name"
          />
          <button
            onClick={handleValidateAndCompile}
            className="px-3 py-2 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#F8F9FA]"
          >
            <CheckCircle2 size={14} className="text-[#0D6EFD]" /> Validate &amp; Compile
          </button>
          <button
            onClick={handleSaveApp}
            className="px-3 py-2 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#F8F9FA]"
          >
            <Save size={14} /> Save App
          </button>
          <button
            onClick={handleRunWorkflow}
            className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#0B5ED7]"
          >
            <Play size={14} /> Execute Workflow
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            statusBanner.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
          }`}
        >
          {statusBanner.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
          <span>{statusBanner.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Connector Palette */}
        <div className="lg:col-span-3 p-4 bg-white rounded-2xl border border-[#E9ECEF] space-y-3 max-h-[540px] overflow-y-auto">
          <h3 className="font-bold text-sm text-[#1A1A1A] flex items-center gap-2">
            <Plus size={15} className="text-[#0D6EFD]" /> Connector Palette ({connectors.length})
          </h3>
          <div className="space-y-1.5">
            {connectors.map((c) => {
              const st = getLayerStyle(c.category);
              return (
              <button
                key={c.type}
                onClick={() => addNodeFromConnector(c)}
                className={`w-full text-left p-2.5 rounded-xl border border-[#E9ECEF] hover:border-[#0D6EFD] hover:bg-[#F8F9FA] transition-all ${st.leftBorder}`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-xs text-[#1A1A1A]">{c.label}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${st.badge}`}>
                    {c.category}
                  </span>
                </div>
                <p className="text-[11px] text-[#6C757D] mt-0.5 line-clamp-1">{c.description}</p>
              </button>
              );
            })}
          </div>
        </div>

        {/* Center: DAG Nodes & Edges */}
        <div className="lg:col-span-5 p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-4">
          <h3 className="font-bold text-sm text-[#1A1A1A] flex items-center gap-2">
            <Workflow size={16} className="text-[#0D6EFD]" /> Workflow Graph ({nodes.length} nodes, {edges.length} edges)
          </h3>

          <div className="space-y-2">
            {nodes.map((n) => (
              <div
                key={n.id}
                onClick={() => setSelectedNodeId(n.id)}
                className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between ${
                  selectedNodeId === n.id
                    ? 'border-[#0D6EFD] bg-[#E7F1FF]/40'
                    : 'border-[#E9ECEF] bg-[#F8F9FA]'
                }`}
              >
                <div>
                  <p className="font-bold text-xs text-[#1A1A1A]">{n.name}</p>
                  <p className="text-[11px] font-mono text-[#6C757D]">
                    {n.id} · {n.type}
                  </p>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setNodes((prev) => prev.filter((x) => x.id !== n.id));
                    setEdges((prev) => prev.filter((ed) => ed.source !== n.id && ed.target !== n.id));
                  }}
                  className="text-[#ADB5BD] hover:text-red-500 p-1"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#E9ECEF] space-y-2">
            <p className="text-xs font-bold text-[#495057]">Edges</p>
            <div className="flex gap-2">
              <select
                value={edgeSource}
                onChange={(e) => setEdgeSource(e.target.value)}
                className="w-1/2 px-2 py-1.5 text-xs rounded-lg border border-[#DEE2E6] bg-white"
              >
                <option value="">Source node...</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
              <select
                value={edgeTarget}
                onChange={(e) => setEdgeTarget(e.target.value)}
                className="w-1/2 px-2 py-1.5 text-xs rounded-lg border border-[#DEE2E6] bg-white"
              >
                <option value="">Target node...</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
              <button
                onClick={handleAddEdge}
                className="px-3 py-1.5 rounded-lg bg-[#0D6EFD] text-white text-xs font-semibold shrink-0"
              >
                Link
              </button>
            </div>
            <div className="space-y-1">
              {edges.map((e, idx) => (
                <div
                  key={`${e.source}-${e.target}-${idx}`}
                  className="flex items-center justify-between text-[11px] font-mono bg-[#F8F9FA] px-2.5 py-1 rounded-lg"
                >
                  <span className="flex items-center gap-1.5">
                    {e.source} <ArrowRight size={11} /> {e.target}
                  </span>
                  <button
                    onClick={() => setEdges((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-500 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Node Inspector & Compiled KttmApp YAML */}
        <div className="lg:col-span-4 space-y-4">
          <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-3">
            <h3 className="font-bold text-sm text-[#1A1A1A]">Node Properties</h3>
            {selectedNode ? (
              <div className="space-y-2 text-xs">
                <label className="block font-semibold text-[#495057]">Display Name</label>
                <input
                  value={selectedNode.name}
                  onChange={(e) =>
                    setNodes((prev) =>
                      prev.map((n) => (n.id === selectedNode.id ? { ...n, name: e.target.value } : n))
                    )
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-[#DEE2E6]"
                />
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block font-semibold text-[#495057]">Input Type</label>
                    <input
                      value={selectedNode.inputType || ''}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) =>
                            n.id === selectedNode.id ? { ...n, inputType: e.target.value } : n
                          )
                        )
                      }
                      placeholder="e.g. records"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DEE2E6]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#495057]">Output Type</label>
                    <input
                      value={selectedNode.outputType || ''}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) =>
                            n.id === selectedNode.id ? { ...n, outputType: e.target.value } : n
                          )
                        )
                      }
                      placeholder="e.g. records"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#DEE2E6]"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#6C757D]">Select a node to edit its properties.</p>
            )}
          </div>

          <div className="p-5 bg-white rounded-2xl border border-[#E9ECEF] space-y-2">
            <h3 className="font-bold text-sm text-[#1A1A1A] flex items-center gap-1.5">
              <FileCode2 size={15} className="text-[#0D6EFD]" /> Compiled KttmApp YAML
            </h3>
            <pre className="text-[11px] font-mono bg-[#F8F9FA] p-3 rounded-xl border border-[#E9ECEF] max-h-56 overflow-auto">
              {compiledYaml || 'Click "Validate & Compile" to generate KttmApp CRD YAML.'}
            </pre>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
