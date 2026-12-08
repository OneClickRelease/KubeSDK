import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface AuditConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

export const AuditConfirmModal: React.FC<AuditConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm & Apply',
  danger = false,
  onCancel,
  onConfirm,
}) => {
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    if (open) setReason('');
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-[#E9ECEF] shadow-2xl max-w-md w-full p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                danger ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'
              }`}
            >
              <AlertTriangle size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-[#1A1A1A]">{title}</h3>
              <p className="text-xs text-[#6C757D] mt-0.5">{description}</p>
            </div>
          </div>
          <button onClick={onCancel} className="p-1 text-[#6C757D] hover:text-[#1A1A1A]">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-[#495057]">
            Audit Reason <span className="text-red-500">*</span>
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Enter reason for this change (recorded in SHA-256 audit log)..."
            className="w-full px-3 py-2 text-xs rounded-xl border border-[#DEE2E6] bg-[#F8F9FA] outline-none focus:border-[#0D6EFD]"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-[#DEE2E6] text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              if (!reason.trim()) return;
              onConfirm(reason.trim());
            }}
            disabled={!reason.trim()}
            className={`px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-40 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#0D6EFD] hover:bg-[#0B5ED7]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
