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
