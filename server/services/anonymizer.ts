import { DiagnosticFinding } from '../../src/types/analyzer';
import { DEFAULT_MASKED_ANALYZERS } from '../../src/types/aiConfig';

const MASKED_SET = new Set<string>([
  ...DEFAULT_MASKED_ANALYZERS.map((s) => s.toLowerCase()),
  'statefulsetanalyzer',
  'serviceanalyzer',
  'pdbanalyzer',
  'nodeanalyzer',
  'networkpolicyanalyzer',
  'ingressanalyzer',
  'hpaanalyzer',
  'deploymentanalyzer',
  'cronjobanalyzer',
]);

const UNMASKED_SET = new Set<string>([
  'replicaset',
  'rsanalyzer',
  'persistentvolumeclaim',
  'pvcanalyzer',
  'pod',
  'podanalyzer',
  'log',
  'loganalyzer',
  'events',
  'eventanalyzer',
]);

export interface AnonymizationSession {
  shouldMaskAnalyzer: (analyzer: string, kind?: string) => boolean;
  maskText: (text: string) => string;
  maskFinding: (finding: DiagnosticFinding, enabled: boolean, maskedList?: string[]) => DiagnosticFinding;
  unmaskText: (text: string) => string;
  getMapping: () => Record<string, string>;
}

/**
 * Deterministic per-scan anonymizer that replaces sensitive identifiers,
 * hostnames, and IPs with reversible tokens before external LLM transmission.
 */
export function createAnonymizationSession(customMasked?: string[]): AnonymizationSession {
  const forward = new Map<string, string>();
  const reverse = new Map<string, string>();
  let counter = 0;

  const activeMaskedSet = customMasked
    ? new Set(customMasked.map((s) => s.toLowerCase()))
    : MASKED_SET;

  const tokenFor = (prefix: string, original: string): string => {
    if (!original) return original;
    const existing = forward.get(original);
    if (existing) return existing;
    counter += 1;
    const token = `<${prefix}_${counter}>`;
    forward.set(original, token);
    reverse.set(token, original);
    return token;
  };

  const shouldMaskAnalyzer = (analyzer: string, kind?: string): boolean => {
    const a = analyzer.toLowerCase();
    const k = (kind || '').toLowerCase();
    if (UNMASKED_SET.has(a) || UNMASKED_SET.has(k)) return false;
    if (activeMaskedSet.has(a) || activeMaskedSet.has(k)) return true;
    for (const m of activeMaskedSet) {
      if (a.startsWith(m) || (k && k === m)) return true;
    }
    return false;
  };

  const maskText = (text: string): string => {
    let result = text;
    result = result.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => tokenFor('IP', ip));
    result = result.replace(
      /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?){2,}\b/gi,
      (host) => tokenFor('HOST', host)
    );
    for (const [orig, tok] of forward.entries()) {
      if (orig.length >= 2 && result.includes(orig)) {
        result = result.split(orig).join(tok);
      }
    }
    return result;
  };

  const maskFinding = (
    finding: DiagnosticFinding,
    enabled: boolean,
    maskedList?: string[]
  ): DiagnosticFinding => {
    if (!enabled) {
      return { ...finding, sanitizedPayload: finding.rawError };
    }
    const useMask = maskedList
      ? maskedList.some(
          (m) =>
            m.toLowerCase() === finding.kind.toLowerCase() ||
            finding.analyzer.toLowerCase().startsWith(m.toLowerCase())
        ) && !UNMASKED_SET.has(finding.analyzer.toLowerCase())
      : shouldMaskAnalyzer(finding.analyzer, finding.kind);

    if (!useMask) {
      return { ...finding, sanitizedPayload: finding.rawError };
    }

    if (finding.namespace && finding.namespace !== 'default' && finding.namespace !== 'cluster') {
      tokenFor('NS', finding.namespace);
    }
    if (finding.resourceId) {
      tokenFor('RES', finding.resourceId);
    }

    return {
      ...finding,
      sanitizedPayload: maskText(finding.rawError),
    };
  };

  const unmaskText = (text: string): string => {
    let result = text;
    for (const [tok, orig] of reverse.entries()) {
      if (result.includes(tok)) {
        result = result.split(tok).join(orig);
      }
    }
    return result;
  };

  const getMapping = (): Record<string, string> => Object.fromEntries(reverse.entries());

  return { shouldMaskAnalyzer, maskText, maskFinding, unmaskText, getMapping };
}
