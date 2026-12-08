export interface FormattedK8sError {
  summary: string;
  detail?: string;
}

/**
 * Parses raw Kubernetes API error strings (e.g. `K8s API (422): {"kind":"Status",...}`)
 * into a concise user-friendly summary plus the full raw detail payload.
 */
export function formatK8sError(raw: string): FormattedK8sError {
  const trimmed = raw.trim();
  const jsonStart = trimmed.indexOf('{');
  if (jsonStart === -1) {
    return { summary: trimmed };
  }

  const jsonPart = trimmed.slice(jsonStart);
  try {
    const status = JSON.parse(jsonPart) as {
      code?: number;
      reason?: string;
      message?: string;
      details?: { kind?: string; name?: string };
    };

    const code = status.code;
    const reason = status.reason;
    const msg = status.message || '';

    if (msg.includes('RFC 1123')) {
      const name = status.details?.name;
      const kind = status.details?.kind || 'Resource';
      return {
        summary: `${kind} name${name ? ` "${name}"` : ''} is invalid: use only lowercase letters, numbers, and '-' (must start and end with alphanumeric).`,
        detail: trimmed,
      };
    }

    if (code === 409 || reason === 'AlreadyExists') {
      return {
        summary: `${status.details?.kind || 'Resource'}${status.details?.name ? ` "${status.details.name}"` : ''} already exists.`,
        detail: trimmed,
      };
    }

    if (code === 403 || reason === 'Forbidden') {
      return {
        summary: `Permission denied by Kubernetes RBAC (403 Forbidden).`,
        detail: trimmed,
      };
    }

    if (code === 401 || reason === 'Unauthorized') {
      return {
        summary: `Cluster authentication failed (401 Unauthorized). Check your kubeconfig or token.`,
        detail: trimmed,
      };
    }

    if (code === 404 || reason === 'NotFound') {
      return {
        summary: `${status.details?.kind || 'Resource'}${status.details?.name ? ` "${status.details.name}"` : ''} was not found.`,
        detail: trimmed,
      };
    }

    if (msg) {
      return {
        summary: `${reason ? `${reason}: ` : ''}${msg.split(':')[0]}`,
        detail: trimmed,
      };
    }
  } catch {
    // Fall back to raw string
  }

  return { summary: trimmed };
}
