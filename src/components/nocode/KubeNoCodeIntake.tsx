import React from 'react';
import { motion } from 'motion/react';
import { ClipboardList, Play, CheckCircle2 } from 'lucide-react';

interface IntakeField {
  id: string;
  label: string;
  type: 'text' | 'select' | 'number' | 'boolean';
  required?: boolean;
  placeholder?: string;
  options?: string[];
}

interface IntakeSchema {
  workflowId: string;
  title: string;
  description: string;
  fields: IntakeField[];
  submitLabel: string;
}

export const KubeNoCodeIntake: React.FC = () => {
  const [schema, setSchema] = React.useState<IntakeSchema | null>(null);
  const [values, setValues] = React.useState<Record<string, unknown>>({});
  const [runs, setRuns] = React.useState<Array<{ id: string; workflow: string; status: string; startedAt: string }>>([]);
  const [submittedMsg, setSubmittedMsg] = React.useState<string | null>(null);

  const loadRuns = React.useCallback(async () => {
    const res = await fetch('/api/nocode/runs');
    if (res.ok) {
      const data = await res.json();
      setRuns(data.runs || []);
    }
  }, []);

  React.useEffect(() => {
    fetch('/api/nocode/schema')
      .then((r) => r.json())
      .then((d) => setSchema(d))
      .catch(() => {});
    loadRuns();
  }, [loadRuns]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schema) return;
    const res = await fetch('/api/nocode/workflows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: schema.workflowId,
        nodes: [{ id: 'intake', name: 'Schema Intake', type: 'trigger/webhook' }],
        edges: [],
        payload: values,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setSubmittedMsg(`Submitted workflow "${schema.workflowId}" (Run: ${data.run?.id})`);
      await loadRuns();
    }
  };

  return (
    <motion.div
      key="nocode-intake"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
          KubeNoCode → Schema Intake
        </p>
        <h2 className="text-3xl font-bold text-[#1A1A1A]">{schema?.title || 'Schema-Driven Workflow Intake'}</h2>
        <p className="text-[#6C757D]">{schema?.description || 'Dynamically rendered business form backed by KubeNoCode.'}</p>
      </div>

      {submittedMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 size={14} /> {submittedMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSubmit} className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
          <h3 className="font-bold text-base flex items-center gap-2">
            <ClipboardList size={18} className="text-[#0D6EFD]" /> Intake Form
          </h3>
          {(schema?.fields || []).map((f) => (
            <div key={f.id} className="space-y-1">
              <label className="block text-xs font-semibold text-[#495057]">
                {f.label} {f.required && <span className="text-red-500">*</span>}
              </label>
              {f.type === 'select' ? (
                <select
                  required={f.required}
                  value={String(values[f.id] || '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [f.id]: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
                >
                  <option value="">Select...</option>
                  {(f.options || []).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === 'boolean' ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(values[f.id])}
                    onChange={(e) => setValues((prev) => ({ ...prev, [f.id]: e.target.checked }))}
                  />
                  Enabled
                </label>
              ) : (
                <input
                  type={f.type}
                  required={f.required}
                  placeholder={f.placeholder}
                  value={String(values[f.id] || '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [f.id]: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[#DEE2E6]"
                />
              )}
            </div>
          ))}
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#0D6EFD] text-white text-sm font-semibold flex items-center gap-1.5"
          >
            <Play size={14} /> {schema?.submitLabel || 'Start Workflow'}
          </button>
        </form>

        <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-3">
          <h3 className="font-bold text-base">Execution History</h3>
          <div className="space-y-2">
            {runs.map((r) => (
              <div key={r.id} className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E9ECEF] flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-[#1A1A1A]">{r.workflow}</p>
                  <p className="font-mono text-[#6C757D]">{r.id}</p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
};
