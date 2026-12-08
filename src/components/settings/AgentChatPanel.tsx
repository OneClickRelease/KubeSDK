import React from 'react';
import {
  Sparkles,
  Send,
  FileText,
  CheckCircle2,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import { AIBackendDefinition } from '../../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citedFiles?: string[];
  provider?: string;
  model?: string;
  latencyMs?: number;
  liveConnected?: boolean;
}

interface AgentChatPanelProps {
  activeBackend?: AIBackendDefinition;
  indexedFiles: Array<{ filename: string; wordCount: number; sha256: string }>;
}

const STARTER_PROMPTS = [
  'Verify all indexed .md files and summarize what you know',
  'What are the S0 Critical Gates for production?',
  'How are GREEN, AMBER, and RED quality gates calculated?',
  'Which tools are recommended for CIS and admission gating?',
];

export const AgentChatPanel: React.FC<AgentChatPanelProps> = ({
  activeBackend,
  indexedFiles,
}) => {
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [sending, setSending] = React.useState(false);

  const sendPrompt = async (promptText: string) => {
    const text = promptText.trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/api/ai-config/agent-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.reply || data.error || 'No reply received.',
        citedFiles: data.citedFiles || [],
        provider: data.provider,
        model: data.model,
        latencyMs: data.latencyMs,
        liveConnected: data.liveConnected,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Chat request failed.',
          liveConnected: false,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="p-6 bg-white rounded-2xl border border-[#E9ECEF] shadow-sm space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E9ECEF]">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#E7F1FF] text-[#0D6EFD] flex items-center justify-center">
            <Sparkles size={18} />
          </div>
          <div>
            <h3 className="font-bold text-base text-[#1A1A1A]">
              Agent Chat &amp; Knowledge Verification
            </h3>
            <p className="text-xs text-[#6C757D]">
              Chat directly with your configured AI agent to verify indexed <code>.md</code> files and live API connectivity.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="px-2.5 py-1 rounded-full bg-[#F8F9FA] border border-[#DEE2E6] font-semibold">
            {activeBackend ? `${activeBackend.name} (${activeBackend.model})` : 'No Active Provider'}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-semibold flex items-center gap-1">
            <FileText size={11} /> {indexedFiles.length} .md indexed
          </span>
          {messages.length > 0 && (
            <button
              onClick={() => setMessages([])}
              className="p-1.5 rounded-lg text-[#ADB5BD] hover:text-red-500"
              title="Clear chat"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Starter Prompt Chips */}
      <div className="flex flex-wrap gap-2">
        {STARTER_PROMPTS.map((p) => (
          <button
            key={p}
            onClick={() => sendPrompt(p)}
            disabled={sending}
            className="px-3 py-1.5 rounded-full border border-[#DEE2E6] bg-[#F8F9FA] hover:bg-[#E7F1FF] hover:border-[#0D6EFD] hover:text-[#0D6EFD] text-xs font-medium transition-all"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Message Stream */}
      <div className="rounded-2xl border border-[#E9ECEF] bg-[#F8F9FA] p-4 min-h-[220px] max-h-[380px] overflow-y-auto space-y-3">
        {messages.length === 0 ? (
          <div className="h-44 flex flex-col items-center justify-center text-center text-xs text-[#6C757D] space-y-1">
            <Sparkles size={22} className="text-[#0D6EFD] opacity-60" />
            <p className="font-semibold text-[#1A1A1A]">Ready to test your Agent &amp; Indexed Knowledge</p>
            <p>Ask a question or click a prompt above to verify live API connectivity and .md citations.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[#0D6EFD] text-white'
                    : 'bg-white border border-[#E9ECEF] text-[#1A1A1A] shadow-2xs'
                }`}
              >
                {m.content}

                {m.role === 'assistant' && (
                  <div className="mt-2.5 pt-2 border-t border-[#F1F3F5] flex flex-wrap items-center gap-2 text-[10px] text-[#6C757D]">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                        m.liveConnected
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {m.liveConnected ? <CheckCircle2 size={10} /> : <AlertCircle size={10} />}
                      {m.liveConnected ? 'Live API Connected' : 'Local Fallback'}
                    </span>
                    {m.provider && m.provider !== 'none' && (
                      <span className="font-mono">
                        {m.provider} · {m.model} ({m.latencyMs}ms)
                      </span>
                    )}
                    {(m.citedFiles || []).map((f) => (
                      <span
                        key={f}
                        className="px-2 py-0.5 rounded-md bg-[#E7F1FF] text-[#0D6EFD] font-mono font-semibold"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Antigravity-style Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="flex items-center gap-2 bg-[#F8F9FA] border border-[#DEE2E6] rounded-2xl p-2 focus-within:border-[#0D6EFD]"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask your agent about indexed .md principles, cluster gates, or test a prompt..."
          className="flex-1 bg-transparent px-3 py-1.5 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="px-4 py-2 rounded-xl bg-[#0D6EFD] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
        >
          <Send size={13} /> {sending ? 'Thinking...' : 'Send'}
        </button>
      </form>
    </div>
  );
};
