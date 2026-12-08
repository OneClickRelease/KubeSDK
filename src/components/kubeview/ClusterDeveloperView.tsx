import React from 'react';
import yaml from 'js-yaml';
import {
  FileCode2,
  Copy,
  Download,
  Sparkles,
  CheckCircle2,
  GitCompare,
} from 'lucide-react';
import { ClusterSnapshot } from './ClusterExplorer';

/* eslint-disable @typescript-eslint/no-explicit-any */
interface ClusterDeveloperViewProps {
  snapshot: ClusterSnapshot;
  selectedNs: string;
  onApplyYaml: (yamlText: string) => Promise<void>;
}

export const ClusterDeveloperView: React.FC<ClusterDeveloperViewProps> = ({
  snapshot,
  selectedNs,
  onApplyYaml,
}) => {
  const [format, setFormat] = React.useState<'yaml' | 'json'>('yaml');
  const [resourceScope, setResourceScope] = React.useState<'all' | 'deployments' | 'services' | 'pods' | 'nodes'>('all');
  const [aiSuggestion, setAiSuggestion] = React.useState<string | null>(null);
  const [askingAi, setAskingAi] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const bundle = React.useMemo(() => {
    const filterNs = (items: any[]) =>
      selectedNs === 'all' ? items : items.filter((i) => i.metadata?.namespace === selectedNs);

    if (resourceScope === 'deployments') return filterNs(snapshot.deployments);
    if (resourceScope === 'services') return filterNs(snapshot.services);
    if (resourceScope === 'pods') return filterNs(snapshot.pods);
    if (resourceScope === 'nodes') return snapshot.nodes;

    return {
      cluster: snapshot.clusterName,
      version: snapshot.version,
      nodes: snapshot.nodes,
      namespaces: snapshot.namespaces,
      deployments: filterNs(snapshot.deployments),
      services: filterNs(snapshot.services),
      ingresses: filterNs(snapshot.ingresses),
      pods: filterNs(snapshot.pods),
      pvcs: filterNs(snapshot.pvcs),
      configMaps: filterNs(snapshot.configMaps),
      secrets: filterNs(snapshot.secrets),
    };
  }, [snapshot, selectedNs, resourceScope]);

  const serializedOriginal = React.useMemo(() => {
    return format === 'yaml'
      ? yaml.dump(bundle, { noRefs: true })
      : JSON.stringify(bundle, null, 2);
  }, [bundle, format]);

  const [editedText, setEditedText] = React.useState(serializedOriginal);

  React.useEffect(() => {
    setEditedText(serializedOriginal);
  }, [serializedOriginal]);

  const handleAskAiClusterReview = async () => {
    setAskingAi(true);
    setAiSuggestion(null);
    try {
      const snippet = serializedOriginal.slice(0, 6000);
      const res = await fetch('/api/ai-config/agent-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Analyze this live Kubernetes cluster configuration (${snapshot.clusterName}, scope: ${resourceScope}) against our indexed S0-S3 standards and suggest specific YAML fixes:\n\n${snippet}`,
        }),
      });
      const data = await res.json();
      setAiSuggestion(data.reply || data.error || 'No suggestion returned.');
    } finally {
      setAskingAi(false);
    }
  };

  const diffLines = React.useMemo(() => {
    if (editedText === serializedOriginal) return [];
    const origLines = serializedOriginal.split('\n');
    const newLines = editedText.split('\n');
    const diffs: Array<{ line: number; before?: string; after?: string }> = [];
    const maxLen = Math.max(origLines.length, newLines.length);
    for (let i = 0; i < maxLen && diffs.length < 40; i++) {
      if (origLines[i] !== newLines[i]) {
        diffs.push({ line: i + 1, before: origLines[i], after: newLines[i] });
      }
    }
    return diffs;
  }, [editedText, serializedOriginal]);

  return (
    <div className="space-y-4">
      {/* Developer Toolbar */}
      <div className="p-4 bg-white rounded-2xl border border-[#E9ECEF] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileCode2 size={18} className="text-[#0D6EFD]" />
          <span className="font-bold text-sm text-[#1A1A1A]">Whole-Cluster Configuration</span>

          <div className="flex rounded-lg border border-[#DEE2E6] overflow-hidden text-xs font-semibold ml-2">
            <button
              onClick={() => setFormat('yaml')}
              className={`px-3 py-1 ${format === 'yaml' ? 'bg-[#0D6EFD] text-white' : 'bg-white text-[#495057]'}`}
            >
              YAML
            </button>
            <button
              onClick={() => setFormat('json')}
              className={`px-3 py-1 ${format === 'json' ? 'bg-[#0D6EFD] text-white' : 'bg-white text-[#495057]'}`}
            >
              JSON
            </button>
          </div>

          <select
            value={resourceScope}
            onChange={(e) => setResourceScope(e.target.value as typeof resourceScope)}
            className="px-3 py-1 text-xs rounded-lg border border-[#DEE2E6] bg-white font-medium"
          >
            <option value="all">Full Cluster Snapshot</option>
            <option value="deployments">Deployments Only</option>
            <option value="services">Services Only</option>
            <option value="pods">Pods Only</option>
            <option value="nodes">Nodes Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              navigator.clipboard.writeText(editedText);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="px-3 py-1.5 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1"
          >
            <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
          </button>

          <button
            onClick={() => {
              const blob = new Blob([editedText], { type: 'text/plain' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${snapshot.clusterName}-${resourceScope}.${format}`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="px-3 py-1.5 rounded-xl border border-[#DEE2E6] bg-white text-xs font-semibold flex items-center gap-1"
          >
            <Download size={12} /> Download
          </button>

          <button
            onClick={handleAskAiClusterReview}
            disabled={askingAi}
            className="px-3 py-1.5 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Sparkles size={13} /> {askingAi ? 'Analyzing Cluster...' : 'AI Whole-Cluster Review'}
          </button>
        </div>
      </div>

      {/* AI Whole-Cluster Suggestion Box */}
      {aiSuggestion && (
        <div className="p-5 bg-white rounded-2xl border border-[#0D6EFD]/40 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
            AI Cluster-Wide Analysis &amp; Remediation Suggestions
          </p>
          <pre className="text-xs whitespace-pre-wrap leading-relaxed text-[#1A1A1A] max-h-64 overflow-y-auto">
            {aiSuggestion}
          </pre>
        </div>
      )}

      {/* Diff Comparison Banner when edited */}
      {diffLines.length > 0 && (
        <div className="p-4 bg-white rounded-2xl border border-amber-300 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-700 flex items-center gap-1.5">
              <GitCompare size={14} /> Local Edits Detected ({diffLines.length} changed line(s))
            </span>
            <button
              onClick={() => onApplyYaml(editedText)}
              className="px-3 py-1 rounded-lg bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1"
            >
              <CheckCircle2 size={12} /> Apply Edited Resource
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto font-mono text-[11px] bg-[#F8F9FA] p-2.5 rounded-xl space-y-1">
            {diffLines.map((d) => (
              <div key={d.line}>
                <span className="text-[#6C757D]">L{d.line}: </span>
                {d.before !== undefined && <span className="bg-red-100 text-red-700 px-1 mr-1">- {d.before}</span>}
                {d.after !== undefined && <span className="bg-emerald-100 text-emerald-700 px-1">+ {d.after}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Editable YAML / JSON Code Surface */}
      <textarea
        value={editedText}
        onChange={(e) => setEditedText(e.target.value)}
        rows={24}
        className="w-full font-mono text-xs p-4 rounded-2xl border border-[#E9ECEF] bg-white outline-none focus:border-[#0D6EFD]"
      />
    </div>
  );
};
