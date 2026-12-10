import {
  ClusterMaturityReport,
  DiagnosticFinding,
  RuleAssessmentResult,
  QualityRating,
} from '../../src/types/analyzer';
import { AIConfiguration } from '../../src/types/aiConfig';
import { AgentRule } from './agentPackage';
import { K8sResource } from './topology';

export function scoreToRating(pct: number): QualityRating {
  if (pct >= 90) return 'A';
  if (pct >= 75) return 'B';
  if (pct >= 60) return 'C';
  if (pct >= 40) return 'D';
  return 'E';
}

export function scoreToMaturityLevel(pct: number): string {
  if (pct >= 90) return 'Level 5: Optimized';
  if (pct >= 75) return 'Level 4: Managed';
  if (pct >= 60) return 'Level 3: Defined';
  if (pct >= 40) return 'Level 2: Repeatable';
  return 'Level 1: Initial';
}

function getPodSpec(r: K8sResource): Record<string, unknown> | undefined {
  if (r.kind === 'Pod') return r.spec;
  if (['Deployment', 'StatefulSet', 'DaemonSet', 'Job'].includes(r.kind)) {
    const tmpl = r.spec?.template as { spec?: Record<string, unknown> } | undefined;
    return tmpl?.spec;
  }
  return undefined;
}

function resourceIdOf(r: K8sResource): string {
  return `${r.kind}/${r.metadata?.namespace || 'default'}/${r.metadata?.name || 'unnamed'}`;
}

const SYSTEM_NAMESPACES = new Set(['kube-system', 'kube-public', 'kube-node-lease']);

function isSystemNamespace(r: K8sResource): boolean {
  return SYSTEM_NAMESPACES.has(r.metadata?.namespace || '');
}

function evaluateRule(
  rule: AgentRule,
  resources: K8sResource[],
  findings: DiagnosticFinding[],
  aiConfig: AIConfiguration
): { passed: boolean; matchedResources: string[] } {
  const c = rule.criterion;

  if (c === 'no-pod-failures') {
    const bad = findings.filter((f) => f.analyzer === 'podAnalyzer');
    return { passed: bad.length === 0, matchedResources: bad.map((b) => b.resourceId) };
  }

  if (c === 'valid-service-wiring') {
    const bad = findings.filter((f) => f.analyzer === 'serviceAnalyzer' || f.analyzer === 'ingressAnalyzer');
    return { passed: bad.length === 0, matchedResources: bad.map((b) => b.resourceId) };
  }

  if (c === 'no-missing-configs') {
    const bad = findings.filter((f) => f.analyzer === 'configMapAnalyzer');
    return { passed: bad.length === 0, matchedResources: bad.map((b) => b.resourceId) };
  }

  if (c === 'ha-replicas') {
    const deployments = resources.filter((r) => r.kind === 'Deployment' && !isSystemNamespace(r));
    const singleReplica = deployments.filter((d) => Number(d.spec?.replicas ?? 1) < 2);
    return { passed: singleReplica.length === 0, matchedResources: singleReplica.map(resourceIdOf) };
  }

  if (c === 'healthy-nodes') {
    const bad = findings.filter((f) => f.analyzer === 'nodeAnalyzer');
    return { passed: bad.length === 0, matchedResources: bad.map((b) => b.resourceId) };
  }

  if (c === 'anonymization-enabled') {
    const passed = aiConfig.anonymization.enabled;
    return { passed, matchedResources: passed ? [] : ['Settings/AI-Configuration'] };
  }

  if (c === 'no-privileged-containers') {
    const matched: string[] = [];
    for (const r of resources) {
      if (isSystemNamespace(r)) continue;
      const podSpec = getPodSpec(r);
      if (!podSpec) continue;
      const containers = (podSpec.containers as Array<{ securityContext?: { privileged?: boolean } }>) || [];
      const volumes = (podSpec.volumes as Array<{ hostPath?: unknown }>) || [];
      const hasPriv =
        Boolean(podSpec.hostPID) ||
        Boolean(podSpec.hostIPC) ||
        Boolean(podSpec.hostNetwork) ||
        volumes.some((v) => Boolean(v.hostPath)) ||
        containers.some((ct) => Boolean(ct.securityContext?.privileged));
      if (hasPriv) matched.push(resourceIdOf(r));
    }
    return { passed: matched.length === 0, matchedResources: matched };
  }

  if (c === 'non-root-security-context') {
    const matched: string[] = [];
    for (const r of resources) {
      if (!['Deployment', 'StatefulSet', 'DaemonSet'].includes(r.kind) || isSystemNamespace(r)) continue;
      const podSpec = getPodSpec(r);
      if (!podSpec) continue;
      const podSec = podSpec.securityContext as { runAsNonRoot?: boolean } | undefined;
      const containers = (podSpec.containers as Array<{
        securityContext?: { runAsNonRoot?: boolean; allowPrivilegeEscalation?: boolean };
      }>) || [];
      const compliant =
        containers.length > 0 &&
        containers.every(
          (ct) =>
            (ct.securityContext?.runAsNonRoot === true || podSec?.runAsNonRoot === true) &&
            ct.securityContext?.allowPrivilegeEscalation !== true
        );
      if (!compliant) matched.push(resourceIdOf(r));
    }
    return { passed: matched.length === 0, matchedResources: matched };
  }

  if (c === 'no-latest-mutable-tags') {
    const matched: string[] = [];
    for (const r of resources) {
      const podSpec = getPodSpec(r);
      if (!podSpec) continue;
      const containers = (podSpec.containers as Array<{ image?: string }>) || [];
      const usesLatest = containers.some((ct) => {
        const img = ct.image || '';
        return img.endsWith(':latest') || (!img.includes(':') && !img.includes('@sha256:'));
      });
      if (usesLatest) matched.push(resourceIdOf(r));
    }
    return { passed: matched.length === 0, matchedResources: matched };
  }

  if (c === 'probes-configured') {
    const matched: string[] = [];
    for (const r of resources) {
      if (!['Deployment', 'StatefulSet'].includes(r.kind) || isSystemNamespace(r)) continue;
      const podSpec = getPodSpec(r);
      if (!podSpec) continue;
      const containers = (podSpec.containers as Array<{ readinessProbe?: unknown; livenessProbe?: unknown }>) || [];
      const hasProbes = containers.length > 0 && containers.every((ct) => ct.readinessProbe && ct.livenessProbe);
      if (!hasProbes) matched.push(resourceIdOf(r));
    }
    return { passed: matched.length === 0, matchedResources: matched };
  }

  if (c === 'resources-declared') {
    const matched: string[] = [];
    for (const r of resources) {
      if (!['Deployment', 'StatefulSet', 'DaemonSet'].includes(r.kind) || isSystemNamespace(r)) continue;
      const podSpec = getPodSpec(r);
      if (!podSpec) continue;
      const containers = (podSpec.containers as Array<{ resources?: { requests?: unknown; limits?: unknown } }>) || [];
      const hasRes =
        containers.length > 0 &&
        containers.every((ct) => ct.resources?.requests && ct.resources?.limits);
      if (!hasRes) matched.push(resourceIdOf(r));
    }
    return { passed: matched.length === 0, matchedResources: matched };
  }

  if (c === 'controller-managed-pods') {
    const orphans = resources.filter((r) => {
      if (r.kind !== 'Pod') return false;
      const meta = r.metadata as { ownerReferences?: unknown[] } | undefined;
      return !meta?.ownerReferences || meta.ownerReferences.length === 0;
    });
    return { passed: orphans.length === 0, matchedResources: orphans.map(resourceIdOf) };
  }

  const keyword = rule.title.toLowerCase();
  const related = findings.filter((f) => f.rawError.toLowerCase().includes(keyword));
  return { passed: related.length === 0, matchedResources: related.map((r) => r.resourceId) };
}

/**
 * Evaluates a cluster's resources and diagnostic findings against the Agent Package's
 * S0-S3 rated/ranked Quality Gate rules. Skipped (N/A) rules are excluded from the denominator.
 */
export function assessClusterMaturity(
  rules: AgentRule[],
  resources: K8sResource[],
  findings: DiagnosticFinding[],
  aiConfig: AIConfiguration
): ClusterMaturityReport {
  const skippedCount = rules.filter((r) => !r.enabled || r.skipped).length;
  const activeRules = [...rules].filter((r) => r.enabled && !r.skipped).sort((a, b) => a.rank - b.rank);
  const ruleResults: RuleAssessmentResult[] = [];
  const categoryTotals: Record<string, { score: number; maxScore: number }> = {};

  let totalMax = 0;
  let totalEarned = 0;
  let hasS0Failure = false;
  let hasS1Failure = false;

  for (const rule of activeRules) {
    const { passed, matchedResources } = evaluateRule(rule, resources, findings, aiConfig);
    const maxScore = rule.scoreWeight;
    const earnedScore = passed ? maxScore : 0;
    const gain = maxScore - earnedScore;

    if (!passed) {
      if (rule.severityBand === 'S0' || rule.severity === 'Blocker') hasS0Failure = true;
      else if (rule.severityBand === 'S1' || rule.severity === 'Critical') hasS1Failure = true;
    }

    totalMax += maxScore;
    totalEarned += earnedScore;

    if (!categoryTotals[rule.category]) {
      categoryTotals[rule.category] = { score: 0, maxScore: 0 };
    }
    categoryTotals[rule.category].maxScore += maxScore;
    categoryTotals[rule.category].score += earnedScore;

    ruleResults.push({
      ruleId: rule.id,
      title: rule.title,
      category: rule.category,
      severity: rule.severity,
      rank: rule.rank,
      maxScore,
      earnedScore,
      rating: passed ? 'A' : rule.severity === 'Blocker' ? 'E' : rule.severity === 'Critical' ? 'D' : 'C',
      passed,
      matchedResources,
      proposal: passed ? undefined : rule.remediationProposal,
      potentialScoreGain: gain,
    });
  }

  const overallScore = totalMax > 0 ? Math.round((totalEarned / totalMax) * 100) : 100;
  const overallRating = scoreToRating(overallScore);

  let gateColor: ClusterMaturityReport['gateColor'] = 'GREEN';
  let qualityGate: ClusterMaturityReport['qualityGate'] = 'PASSED';

  if (hasS0Failure || overallScore < 75) {
    gateColor = 'RED';
    qualityGate = 'FAILED';
  } else if (hasS1Failure || overallScore < 90) {
    gateColor = 'AMBER';
    qualityGate = 'WARN';
  }

  const categoryRatings: ClusterMaturityReport['categoryRatings'] = {};
  for (const [cat, vals] of Object.entries(categoryTotals)) {
    const pct = vals.maxScore > 0 ? Math.round((vals.score / vals.maxScore) * 100) : 100;
    categoryRatings[cat] = {
      score: vals.score,
      maxScore: vals.maxScore,
      rating: scoreToRating(pct),
    };
  }

  const improvementProposals = ruleResults
    .filter((r) => !r.passed)
    .sort((a, b) => b.potentialScoreGain - a.potentialScoreGain || a.rank - b.rank)
    .map((r) => ({
      ruleId: r.ruleId,
      title: r.title,
      severity: r.severity,
      rank: r.rank,
      scoreGain: totalMax > 0 ? Math.round((r.potentialScoreGain / totalMax) * 100) : 0,
      proposal: r.proposal || 'Resolve detected violation to improve maturity score.',
      affectedCount: r.matchedResources.length,
    }));

  return {
    overallScore,
    overallRating,
    maturityLevel: scoreToMaturityLevel(overallScore),
    qualityGate,
    gateColor,
    skippedCount,
    categoryRatings,
    ruleResults,
    improvementProposals,
  };
}
