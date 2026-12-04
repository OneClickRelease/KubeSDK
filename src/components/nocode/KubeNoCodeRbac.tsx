import React from 'react';
import { motion } from 'motion/react';
import { Shield, Webhook, CheckCircle2 } from 'lucide-react';

interface UserPerm {
  username: string;
  permissions: string[];
}

const ALL_PERMS = ['app:create', 'app:modify', 'app:delete', 'app:execute', 'rbac:manage', 'audit:view'];

export const KubeNoCodeRbac: React.FC = () => {
  const [users, setUsers] = React.useState<UserPerm[]>([]);
  const [webhookPath, setWebhookPath] = React.useState('/webhook/orders');
  const [webhookResult, setWebhookResult] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch('/api/nocode/auth/users')
      .then((r) => r.json())
      .then((d) => setUsers(d.users || []))
      .catch(() => {});
  }, []);

  const togglePermission = async (username: string, perm: string) => {
    const user = users.find((u) => u.username === username);
    if (!user) return;
    const nextPerms = user.permissions.includes(perm)
      ? user.permissions.filter((p) => p !== perm)
      : [...user.permissions, perm];

    setUsers((prev) => prev.map((u) => (u.username === username ? { ...u, permissions: nextPerms } : u)));
    await fetch(`/api/nocode/auth/users/${encodeURIComponent(username)}/permissions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissions: nextPerms }),
    });
  };

  const handleRunWebhookTest = async () => {
    const res = await fetch('/api/nocode/test/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        server: { protocol: 'http', port: 8080, host: 'localhost' },
        endpoint: { path: webhookPath, methods: ['POST'] },
      }),
    });
    const data = await res.json();
    setWebhookResult(`Webhook test ${data.id} status: ${data.status} (${data.path})`);
  };

  return (
    <motion.div
      key="nocode-rbac"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0D6EFD]">
          KubeNoCode → RBAC &amp; Webhook Sandbox
        </p>
        <h2 className="text-3xl font-bold text-[#1A1A1A]">Access Control &amp; Webhook Testing</h2>
        <p className="text-[#6C757D]">Manage user RBAC permissions and run live WebhookTest validations.</p>
      </div>

      <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
        <h3 className="font-bold text-base flex items-center gap-2">
          <Shield size={18} className="text-[#0D6EFD]" /> RBAC Permission Matrix
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E9ECEF] text-left text-[#6C757D]">
                <th className="py-2 pr-4">User</th>
                {ALL_PERMS.map((p) => (
                  <th key={p} className="py-2 px-2 font-mono">{p}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.username} className="border-b border-[#F1F3F5]">
                  <td className="py-2.5 pr-4 font-semibold text-[#1A1A1A]">{u.username}</td>
                  {ALL_PERMS.map((p) => (
                    <td key={p} className="py-2.5 px-2">
                      <input
                        type="checkbox"
                        checked={u.permissions.includes(p)}
                        onChange={() => togglePermission(u.username, p)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-3">
        <h3 className="font-bold text-base flex items-center gap-2">
          <Webhook size={18} className="text-[#0D6EFD]" /> Live Webhook Test Runner
        </h3>
        <div className="flex gap-2">
          <input
            value={webhookPath}
            onChange={(e) => setWebhookPath(e.target.value)}
            className="flex-1 px-3 py-2 text-sm rounded-xl border border-[#DEE2E6] font-mono"
          />
          <button
            onClick={handleRunWebhookTest}
            className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-sm font-semibold"
          >
            Run WebhookTest
          </button>
        </div>
        {webhookResult && (
          <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
            <CheckCircle2 size={14} /> {webhookResult}
          </p>
        )}
      </div>
    </motion.div>
  );
};
