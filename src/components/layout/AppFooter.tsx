import React from 'react';
import {
  Terminal,
  XCircle,
  Scale,
  History,
  ShieldCheck,
  ChevronUp,
  ChevronDown,
  RefreshCw,
} from 'lucide-react';

interface AuditEntry {
  seq: number;
  timestamp: string;
  action: string;
  details: Record<string, unknown>;
  hash: string;
}

export type AppTheme = 'light' | 'dark' | 'sporty' | 'cyber';

interface AppFooterProps {
  onResetSession: () => void;
  theme: AppTheme;
  setTheme: (t: AppTheme) => void;
}

export const AppFooter: React.FC<AppFooterProps> = ({ onResetSession, theme, setTheme }) => {
  const [showAuditDrawer, setShowAuditDrawer] = React.useState(false);
  const [showLicenseModal, setShowLicenseModal] = React.useState(false);
  const [auditEntries, setAuditEntries] = React.useState<AuditEntry[]>([]);
  const [chainValid, setChainValid] = React.useState<boolean | null>(null);

  const fetchAudit = React.useCallback(async () => {
    try {
      const res = await fetch('/api/kubeview/audit');
      if (!res.ok) return;
      const data = await res.json();
      setAuditEntries((data.entries || []).slice(-10).reverse());
      setChainValid(data.integrity?.valid ?? null);
    } catch {
      // Ignore transient network errors during dev server startup
    }
  }, []);

  React.useEffect(() => {
    fetchAudit();
    const timer = setInterval(fetchAudit, 15000);
    return () => clearInterval(timer);
  }, [fetchAudit]);

  const latest = auditEntries[0];

  return (
    <footer className="w-full bg-white border-t border-[#E9ECEF] text-xs text-[#6C757D] relative z-20">
      {/* Expandable Recent User Actions & Audit Log Drawer */}
      {showAuditDrawer && (
        <div className="border-b border-[#E9ECEF] bg-[#F8F9FA] px-6 py-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#1A1A1A]">
              <History size={14} className="text-[#0D6EFD]" />
              <span>Recent Changes &amp; User Actions Audit Log</span>
              {chainValid !== null && (
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-semibold flex items-center gap-1 ${
                    chainValid
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  <ShieldCheck size={10} />
                  {chainValid ? 'SHA-256 Chain Verified' : 'Chain Integrity Warning'}
                </span>
              )}
            </div>
            <button
              onClick={fetchAudit}
              className="px-2.5 py-1 rounded-lg border border-[#DEE2E6] bg-white hover:bg-[#F1F3F5] text-[11px] font-semibold flex items-center gap-1"
            >
              <RefreshCw size={11} /> Refresh
            </button>
          </div>

          {auditEntries.length === 0 ? (
            <p className="text-xs text-[#6C757D]">
              No audit events recorded yet. Actions such as cluster ingestion, scans, dry-runs, and workload changes appear here.
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
              {auditEntries.map((entry) => (
                <div
                  key={entry.seq}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E9ECEF] rounded-lg px-3 py-1.5 font-mono text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[#0D6EFD] font-bold">#{entry.seq}</span>
                    <span className="font-semibold text-[#1A1A1A]">{entry.action}</span>
                    <span className="text-[#6C757D] truncate max-w-md">
                      {JSON.stringify(entry.details)}
                    </span>
                  </div>
                  <span className="text-[#ADB5BD]">{new Date(entry.timestamp).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* License & Copyright Modal */}
      {showLicenseModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-xl max-w-lg w-full p-6 space-y-4 text-sm text-[#495057]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-base text-[#1A1A1A]">
                <Scale size={18} className="text-[#0D6EFD]" /> License &amp; Copyright Notice
              </div>
              <button
                onClick={() => setShowLicenseModal(false)}
                className="text-xs font-semibold text-[#6C757D] hover:text-[#1A1A1A]"
              >
                Close
              </button>
            </div>
            <p>
              <strong>KubeSDK (platform-definition-sdk)</strong>
              <br />
              Copyright &copy; 2026 OneClickRelease and contributors.
            </p>
            <p className="text-xs leading-relaxed">
              This program is free software: you can redistribute it and/or modify it under the
              terms of the <strong>GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)</strong>{' '}
              as published by the Free Software Foundation.
            </p>
            <p className="text-xs leading-relaxed bg-[#F8F9FA] p-3 rounded-xl border border-[#E9ECEF]">
              <strong>AGPL-3.0 Section 13 Notice:</strong> Users interacting with modified versions
              of this software over a computer network are entitled to receive the Corresponding
              Source at no charge. See <code>LICENSE</code> and <code>NOTICE</code> in the
              repository root for full terms.
            </p>
          </div>
        </div>
      )}

      {/* Main Full-Width Footer Bar */}
      <div className="px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        {/* Left: Runtime Version & Session Controls */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <Terminal size={14} />
            <span className="font-medium text-[#495057]">v2.0.0-alpha</span>
            <span className="text-[10px] text-emerald-600 font-bold">● Auto-saved</span>
          </div>
          <button
            onClick={onResetSession}
            className="text-xs text-[#6C757D] hover:text-red-500 transition-colors py-1 px-2.5 rounded-lg border border-[#E9ECEF] hover:border-red-200 hover:bg-red-50 flex items-center gap-1.5"
          >
            <XCircle size={12} /> Reset Session
          </button>
        </div>

        {/* Center: License & Copyrights */}
        <button
          onClick={() => setShowLicenseModal(true)}
          className="flex items-center gap-2 text-xs text-[#6C757D] hover:text-[#0D6EFD] transition-colors"
          title="View AGPL-3.0 License & Copyright Notice"
        >
          <Scale size={13} className="text-[#0D6EFD]" />
          <span>
            &copy; 2026 OneClickRelease &amp; Contributors · Licensed under{' '}
            <strong className="text-[#1A1A1A]">AGPL-3.0-or-later</strong>
          </span>
        </button>

        {/* Right: Theme Switcher & Audit Log Toggle */}
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-lg border border-[#E9ECEF] bg-[#F8F9FA] p-0.5 text-[11px] font-semibold">
            {(
              [
                { id: 'light', label: 'Light' },
                { id: 'dark', label: 'Dark' },
                { id: 'sporty', label: 'Sporty' },
                { id: 'cyber', label: 'Cyber' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTheme(t.id)}
                className={`px-2 py-0.5 rounded-md transition-all ${
                  theme === t.id
                    ? 'bg-[#0D6EFD] text-white shadow-xs'
                    : 'text-[#6C757D] hover:text-[#1A1A1A]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              setShowAuditDrawer((v) => !v);
              if (!showAuditDrawer) fetchAudit();
            }}
            className="flex items-center gap-2 px-3 py-1 rounded-lg border border-[#E9ECEF] bg-[#F8F9FA] hover:bg-[#E7F1FF] hover:text-[#0D6EFD] transition-colors text-xs"
          >
            <History size={13} />
            <span className="font-medium">
              {latest ? `Last action: ${latest.action} (#${latest.seq})` : 'Audit Log (0)'}
            </span>
            {showAuditDrawer ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
        </div>
      </div>
    </footer>
  );
};
