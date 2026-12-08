import { GoogleGenAI } from '@google/genai';
import { AIBackendDefinition, AIConfiguration } from '../../src/types/aiConfig';

export interface ProviderCompletionResult {
  explanation: string;
  remediation: string;
  docsUrl: string;
  provider: string;
  model: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

export interface DiscoveredModel {
  id: string;
  estimatedCost: string;
  tier: 'free-local' | 'economy' | 'standard' | 'reasoning';
}

export function estimateModelCost(
  provider: AIBackendDefinition['provider'],
  modelId: string,
  isLocalDmz: boolean
): Pick<DiscoveredModel, 'estimatedCost' | 'tier'> {
  if (isLocalDmz || provider === 'ollama' || provider === 'localai') {
    return { estimatedCost: '$0.00 / 1M tokens (Local DMZ)', tier: 'free-local' };
  }
  const m = modelId.toLowerCase();
  if (m.includes('flash') || m.includes('mini') || m.includes('haiku') || m.includes('nano')) {
    return { estimatedCost: '~$0.10–$0.30 / 1M in · $0.40–$1.20 / 1M out', tier: 'economy' };
  }
  if (m.includes('o1') || m.includes('o3') || m.includes('opus') || m.includes('reason')) {
    return { estimatedCost: '~$10.00–$15.00 / 1M in · $40.00–$60.00 / 1M out', tier: 'reasoning' };
  }
  if (m.includes('pro') || m.includes('gpt-4') || m.includes('sonnet') || m.includes('command-r-plus')) {
    return { estimatedCost: '~$1.25–$3.00 / 1M in · $5.00–$15.00 / 1M out', tier: 'standard' };
  }
  return { estimatedCost: '~$0.50–$2.00 / 1M tokens (est.)', tier: 'standard' };
}

export async function discoverProviderModels(
  provider: AIBackendDefinition['provider'],
  endpoint: string | undefined,
  apiKey: string | null,
  isLocalDmz: boolean
): Promise<{ models: DiscoveredModel[]; source: 'live' | 'catalog'; error?: string }> {
  const resolved = (endpoint || DEFAULT_ENDPOINTS[provider] || '').replace(/\/+$/, '');
  const toEntry = (id: string): DiscoveredModel => ({
    id,
    ...estimateModelCost(provider, id, isLocalDmz),
  });

  try {
    if (provider === 'ollama' && resolved) {
      const res = await fetch(`${resolved}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = (await res.json()) as { models?: Array<{ name: string }> };
        const names = (data.models || []).map((m) => m.name).filter(Boolean);
        if (names.length > 0) return { models: names.map(toEntry), source: 'live' };
      }
    } else if (provider === 'gemini' && apiKey) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        const data = (await res.json()) as { models?: Array<{ name: string }> };
        const names = (data.models || [])
          .map((m) => m.name.replace(/^models\//, ''))
          .filter((n) => n.includes('gemini'));
        if (names.length > 0) return { models: names.slice(0, 20).map(toEntry), source: 'live' };
      }
    } else if (resolved) {
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const res = await fetch(`${resolved}/models`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = (await res.json()) as { data?: Array<{ id: string }> };
        const ids = (data.data || []).map((m) => m.id).filter(Boolean);
        if (ids.length > 0) return { models: ids.slice(0, 25).map(toEntry), source: 'live' };
      }
    }
  } catch (err) {
    return {
      models: fallbackModelsFor(provider).map(toEntry),
      source: 'catalog',
      error: err instanceof Error ? err.message : 'Could not reach endpoint; showing catalog models',
    };
  }

  return { models: fallbackModelsFor(provider).map(toEntry), source: 'catalog' };
}

function fallbackModelsFor(provider: AIBackendDefinition['provider']): string[] {
  switch (provider) {
    case 'openai':
    case 'azure-openai':
      return ['gpt-4o-mini', 'gpt-4o', 'o3-mini'];
    case 'gemini':
    case 'vertex-ai':
      return ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];
    case 'ollama':
      return ['llama3.2', 'qwen2.5-coder:7b', 'mistral'];
    case 'cohere':
      return ['command-r', 'command-r-plus'];
    case 'bedrock':
    case 'bedrock-converse':
      return ['anthropic.claude-3-5-sonnet-20241022-v2:0', 'anthropic.claude-3-5-haiku-20241022-v1:0'];
    default:
      return ['gpt-4o-mini', 'gpt-4o', 'llama3.2'];
  }
}

const DEFAULT_ENDPOINTS: Partial<Record<AIBackendDefinition['provider'], string>> = {
  openai: 'https://api.openai.com/v1',
  litellm: 'http://localhost:4000/v1',
  gpt2giga: 'http://localhost:8090/v1',
  ollama: 'http://localhost:11434',
  localai: 'http://localhost:8080/v1',
  cohere: 'https://api.cohere.ai/v1',
};

export function resolveBackendEndpoint(backend: AIBackendDefinition): string {
  return (backend.endpoint || DEFAULT_ENDPOINTS[backend.provider] || '').replace(/\/+$/, '');
}

/**
 * Enforces the Zero-Leakage DMZ Policy: production clusters require a local DMZ backend
 * when `requireLocalForProduction` is enabled.
 */
export function assertDmzPolicy(
  aiConfig: AIConfiguration,
  backend: AIBackendDefinition,
  clusterEnvironment?: 'local' | 'staging' | 'production'
): void {
  if (
    aiConfig.anonymization.requireLocalForProduction &&
    clusterEnvironment === 'production' &&
    !backend.isLocalDmz
  ) {
    throw new Error(
      `DMZ Policy Violation: Production clusters require a local DMZ AI backend (e.g. Ollama or LocalAI). Active backend "${backend.name}" is external.`
    );
  }
}

export async function testBackendConnection(
  backend: AIBackendDefinition,
  apiKey: string | null
): Promise<ConnectionTestResult> {
  const start = Date.now();
  const endpoint = resolveBackendEndpoint(backend);

  try {
    if (backend.provider === 'gemini') {
      if (!apiKey) {
        return { ok: false, message: 'Missing Gemini API key in vault.', latencyMs: Date.now() - start };
      }
      const ai = new GoogleGenAI({ apiKey });
      await ai.models.generateContent({
        model: backend.model || 'gemini-2.5-flash',
        contents: 'Reply with OK.',
      });
      return { ok: true, message: `Connected to Gemini (${backend.model})`, latencyMs: Date.now() - start };
    }

    if (backend.provider === 'ollama') {
      const res = await fetch(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, message: `Ollama HTTP ${res.status}`, latencyMs: Date.now() - start };
      return { ok: true, message: `Connected to Ollama at ${endpoint}`, latencyMs: Date.now() - start };
    }

    if (!endpoint) {
      return { ok: false, message: 'No endpoint configured for backend.', latencyMs: Date.now() - start };
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(backend.customHeaders || {}),
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${endpoint}/models`, { headers, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, message: `Endpoint returned HTTP ${res.status}`, latencyMs: Date.now() - start };
    return { ok: true, message: `Connected to ${backend.provider} at ${endpoint}`, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Connection failed',
      latencyMs: Date.now() - start,
    };
  }
}

export async function generateDiagnosticCompletion(
  backend: AIBackendDefinition,
  apiKey: string | null,
  prompt: string,
  fallbackDocsUrl: string
): Promise<ProviderCompletionResult> {
  const endpoint = resolveBackendEndpoint(backend);
  const systemPrompt =
    'You are a Kubernetes SRE diagnostic assistant. Explain the root cause concisely in plain English and provide actionable remediation steps. Return JSON with keys "explanation" and "remediation".';

  try {
    if (backend.provider === 'gemini' && apiKey) {
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: backend.model || 'gemini-2.5-flash',
        contents: `${systemPrompt}\n\n${prompt}`,
      });
      return parseAiResponse(response.text || '', backend, fallbackDocsUrl);
    }

    if (backend.provider === 'ollama' && endpoint) {
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: backend.model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = (await res.json()) as { message?: { content?: string } };
        return parseAiResponse(data.message?.content || '', backend, fallbackDocsUrl);
      }
    }

    if (endpoint) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(backend.customHeaders || {}),
      };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: backend.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 1024,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return parseAiResponse(data.choices?.[0]?.message?.content || '', backend, fallbackDocsUrl);
      }
    }
  } catch {
    // Fallback below
  }

  return {
    explanation: `Detected anomaly: ${prompt}`,
    remediation: 'Inspect resource events, verify referenced ConfigMaps/Secrets/Services, and validate manifest schema.',
    docsUrl: fallbackDocsUrl,
    provider: backend.provider,
    model: backend.model,
  };
}

function parseAiResponse(
  rawText: string,
  backend: AIBackendDefinition,
  fallbackDocsUrl: string
): ProviderCompletionResult {
  try {
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as { explanation?: string; remediation?: string };
      if (parsed.explanation || parsed.remediation) {
        return {
          explanation: parsed.explanation || rawText,
          remediation: parsed.remediation || 'Review Kubernetes resource configuration.',
          docsUrl: fallbackDocsUrl,
          provider: backend.provider,
          model: backend.model,
        };
      }
    }
  } catch {
    // Plain text fallback
  }

  return {
    explanation: rawText.trim() || 'Diagnostic analysis completed.',
    remediation: 'Apply the recommended Kubernetes configuration fix and re-run the scan.',
    docsUrl: fallbackDocsUrl,
    provider: backend.provider,
    model: backend.model,
  };
}

export interface AgentChatResult {
  reply: string;
  provider: string;
  model: string;
  latencyMs: number;
  liveConnected: boolean;
}

/**
 * Sends a conversational prompt grounded in indexed Markdown knowledge to the active AI backend.
 */
export async function generateAgentChatReply(
  backend: AIBackendDefinition,
  apiKey: string | null,
  systemContext: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<AgentChatResult> {
  const start = Date.now();
  const endpoint = resolveBackendEndpoint(backend);

  try {
    if (backend.provider === 'gemini' && apiKey) {
      const ai = new GoogleGenAI({ apiKey });
      const transcript = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n');
      const response = await ai.models.generateContent({
        model: backend.model || 'gemini-2.5-flash',
        contents: `${systemContext}\n\nConversation:\n${transcript}`,
      });
      return {
        reply: response.text || 'No response generated.',
        provider: backend.provider,
        model: backend.model,
        latencyMs: Date.now() - start,
        liveConnected: true,
      };
    }

    if (backend.provider === 'ollama' && endpoint) {
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: backend.model,
          stream: false,
          messages: [{ role: 'system', content: systemContext }, ...messages],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = (await res.json()) as { message?: { content?: string } };
        return {
          reply: data.message?.content || 'No response generated.',
          provider: backend.provider,
          model: backend.model,
          latencyMs: Date.now() - start,
          liveConnected: true,
        };
      }
    }

    if (endpoint) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(backend.customHeaders || {}),
      };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: backend.model,
          messages: [{ role: 'system', content: systemContext }, ...messages],
          temperature: 0.2,
          max_tokens: 1024,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        return {
          reply: data.choices?.[0]?.message?.content || 'No response generated.',
          provider: backend.provider,
          model: backend.model,
          latencyMs: Date.now() - start,
          liveConnected: true,
        };
      }
      const errText = await res.text();
      let errMsg = `HTTP ${res.status}`;
      try {
        const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
        if (parsedErr.error?.message) errMsg = `HTTP ${res.status}: ${parsedErr.error.message}`;
      } catch {
        if (errText) errMsg = `HTTP ${res.status}: ${errText.slice(0, 300)}`;
      }
      return {
        reply: `Provider returned ${errMsg}`,
        provider: backend.provider,
        model: backend.model,
        latencyMs: Date.now() - start,
        liveConnected: false,
      };
    }
  } catch (err) {
    return {
      reply: `Connection error: ${err instanceof Error ? err.message : 'Unable to reach AI backend'}`,
      provider: backend.provider,
      model: backend.model,
      latencyMs: Date.now() - start,
      liveConnected: false,
    };
  }

  return {
    reply:
      'Live AI backend could not be reached right now, but your indexed Markdown knowledge base is loaded and ready. Check your Endpoint URL / API Key or start your local DMZ model.',
    provider: backend.provider,
    model: backend.model,
    latencyMs: Date.now() - start,
    liveConnected: false,
  };
}

export interface K8sFixProposal {
  explanation: string;
  patchYaml: string;
  liveAiUsed: boolean;
  provider: string;
  model: string;
}

/**
 * Uses the active AI backend to propose a minimal Kubernetes Strategic Merge Patch YAML
 * for a real, deterministically detected failure. Never mutates the cluster.
 */
export async function generateK8sFixPatch(
  backend: AIBackendDefinition | undefined,
  apiKey: string | null,
  params: {
    kind: string;
    namespace: string;
    name: string;
    issue: string;
    resourceSnippet: string;
  }
): Promise<K8sFixProposal> {
  const prompt = [
    `Kubernetes Resource: ${params.kind}/${params.namespace}/${params.name}`,
    `Detected Issue: ${params.issue}`,
    `Current Manifest Snippet:\n${params.resourceSnippet}`,
    '',
    'Generate a minimal Kubernetes Strategic Merge Patch (YAML) to fix ONLY this issue.',
    'Respond in JSON with keys "explanation" (plain English) and "patchYaml" (valid YAML containing only the fields to patch, e.g. spec: ...).',
  ].join('\n');

  if (backend) {
    const endpoint = resolveBackendEndpoint(backend);
    try {
      if (backend.provider === 'gemini' && apiKey) {
        const ai = new GoogleGenAI({ apiKey });
        const r = await ai.models.generateContent({
          model: backend.model || 'gemini-2.5-flash',
          contents: prompt,
        });
        const parsed = parseFixJson(r.text || '');
        if (parsed) {
          return { ...parsed, liveAiUsed: true, provider: backend.provider, model: backend.model };
        }
      } else if (endpoint) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(backend.customHeaders || {}),
        };
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
        const url = backend.provider === 'ollama' ? `${endpoint}/api/chat` : `${endpoint}/chat/completions`;
        const body =
          backend.provider === 'ollama'
            ? { model: backend.model, stream: false, messages: [{ role: 'user', content: prompt }] }
            : { model: backend.model, messages: [{ role: 'user', content: prompt }], temperature: 0.1, max_tokens: 1024 };
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            message?: { content?: string };
          };
          const raw = data.choices?.[0]?.message?.content || data.message?.content || '';
          const parsed = parseFixJson(raw);
          if (parsed) {
            return { ...parsed, liveAiUsed: true, provider: backend.provider, model: backend.model };
          }
        }
      }
    } catch {
      // Fall back to deterministic patch template below
    }
  }

  return {
    explanation: `Deterministic patch template for ${params.kind}/${params.name}: ${params.issue}`,
    patchYaml: defaultPatchForIssue(params.kind, params.issue),
    liveAiUsed: false,
    provider: backend?.provider || 'none',
    model: backend?.model || 'deterministic-template',
  };
}

function parseFixJson(raw: string): { explanation: string; patchYaml: string } | null {
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const obj = JSON.parse(m[0]) as { explanation?: string; patchYaml?: string };
    if (obj.patchYaml) {
      return {
        explanation: obj.explanation || 'AI-generated Kubernetes patch.',
        patchYaml: obj.patchYaml,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function defaultPatchForIssue(kind: string, issue: string): string {
  const lower = issue.toLowerCase();
  if (lower.includes('replica') || lower.includes('ha')) {
    return 'spec:\n  replicas: 2\n';
  }
  if (lower.includes('non-root') || lower.includes('priv')) {
    return 'spec:\n  template:\n    spec:\n      securityContext:\n        runAsNonRoot: true\n';
  }
  if (lower.includes('resource') || lower.includes('limit')) {
    return 'spec:\n  template:\n    spec:\n      containers:\n        - name: app\n          resources:\n            requests:\n              cpu: 100m\n              memory: 128Mi\n            limits:\n              cpu: 500m\n              memory: 512Mi\n';
  }
  if (kind === 'Deployment') {
    return 'spec:\n  template:\n    metadata:\n      annotations:\n        kubesdk.dev/remediatedAt: "true"\n';
  }
  return 'metadata:\n  annotations:\n    kubesdk.dev/reviewed: "true"\n';
}
