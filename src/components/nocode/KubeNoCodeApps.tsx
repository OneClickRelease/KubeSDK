import React from 'react';
import { motion } from 'motion/react';
import { FolderKanban, Plus, Trash2, ExternalLink } from 'lucide-react';

interface KubeNoCodeAppsProps {
  onOpenStudio: (appName: string) => void;
}

export const KubeNoCodeApps: React.FC<KubeNoCodeAppsProps> = ({ onOpenStudio }) => {
  const [apps, setApps] = React.useState<string[]>([]);
  const [newAppName, setNewAppName] = React.useState('');

  const loadApps = React.useCallback(async () => {
    try {
      const res = await fetch('/api/nocode/apps');
      const data = await res.json();
      setApps(data.apps || []);
    } catch {
      // ignore
    }
  }, []);

  React.useEffect(() => {
    loadApps();
  }, [loadApps]);

  const handleCreateApp = async () => {
    if (!newAppName.trim()) return;
    await fetch(`/api/nocode/apps/${encodeURIComponent(newAppName.trim())}/sync`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodes: [], edges: [] }),
    });
    const created = newAppName.trim();
    setNewAppName('');
    await loadApps();
    onOpenStudio(created);
  };

  const handleDeleteApp = async (name: string) => {
    await fetch(`/api/nocode/apps/${encodeURIComponent(name)}`, { method: 'DELETE' });
    await loadApps();
  };

  return (
    <motion.div
      key="nocode-apps"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
            KubeNoCode → Workflow Apps
          </p>
          <h2 className="text-3xl font-bold text-[#1A1A1A]">KttmApp Workflow Inventory</h2>
          <p className="text-[#6C757D]">Create, open, and manage saved no-code Kubernetes workflow definitions.</p>
        </div>

        <div className="flex gap-2">
          <input
            value={newAppName}
            onChange={(e) => setNewAppName(e.target.value)}
            placeholder="New app name..."
            className="px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] bg-white"
          />
          <button
            onClick={handleCreateApp}
            className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-sm font-semibold flex items-center gap-1.5"
          >
            <Plus size={14} /> Create App
          </button>
        </div>
      </div>

      {apps.length === 0 ? (
        <div className="p-10 bg-white rounded-2xl border border-[#E9ECEF] text-center space-y-2">
          <FolderKanban size={28} className="mx-auto text-[#ADB5BD]" />
          <p className="font-bold text-[#1A1A1A]">No Saved Workflow Apps Yet</p>
          <p className="text-xs text-[#6C757D]">Create a new app above or save one from KubeNoCode Studio.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {apps.map((app) => (
            <div
              key={app}
              className="p-5 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm flex items-center justify-between"
            >
              <div>
                <p className="font-bold text-sm text-[#1A1A1A]">{app}</p>
                <p className="text-xs text-[#6C757D]">KttmApp YAML</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onOpenStudio(app)}
                  className="px-3 py-1.5 rounded-lg bg-[#E7F1FF] text-[#0D6EFD] text-xs font-semibold flex items-center gap-1"
                >
                  Open <ExternalLink size={12} />
                </button>
                <button
                  onClick={() => handleDeleteApp(app)}
                  className="p-1.5 text-[#ADB5BD] hover:text-red-500"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </motion.div>
  );
};
