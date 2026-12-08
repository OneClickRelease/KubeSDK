import crypto from 'crypto';
import {
  AnalyzerExecutionStat,
  AnalyzerId,
  CORE_ANALYZERS,
  DiagnosticFinding,
  DiagnosticScanPayload,
} from '../../src/types/analyzer';
import { AIConfiguration } from '../../src/types/aiConfig';
import { K8sResource, buildTopologyAndValidate } from './topology';
import { createAnonymizationSession } from './anonymizer';
import { assertDmzPolicy, generateDiagnosticCompletion } from './aiProviders';
import { defaultVault } from './vault';
import { defaultAuditLog } from './auditLog';
import { defaultAgentPackageStore } from './agentPackage';
import { assessClusterMaturity } from './maturityScorer';

export interface ScanOptions {
  clusterName: string;
  clusterEnvironment?: 'local' | 'staging' | 'production';
  resources: K8sResource[];
  namespaceFilter?: string[];
  resourceFilter?: string[];
  enabledAnalyzers?: AnalyzerId[];
  aiConfig: AIConfiguration;
  enableAiEnrichment?: boolean;
}

const DOCS_BY_ANALYZER: Record<string, string> = {
  podAnalyzer: 'https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/',
  pvcAnalyzer: 'https://kubernetes.io/docs/concepts/storage/persistent-volumes/',
  deploymentAnalyzer: 'https://kubernetes.io/docs/concepts/workloads/controllers/deployment/',
  serviceAnalyzer: 'https://kubernetes.io/docs/concepts/services-networking/service/',
  ingressAnalyzer: 'https://kubernetes.io/docs/concepts/services-networking/ingress/',
  nodeAnalyzer: 'https://kubernetes.io/docs/concepts/architecture/nodes/',
  hpaAnalyzer: 'https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/',
  pdbAnalyzer: 'https://kubernetes.io/docs/tasks/run-application/disruptions/',
  networkPolicyAnalyzer: 'https://kubernetes.io/docs/concepts/services-networking/network-policies/',
  configMapAnalyzer: 'https://kubernetes.io/docs/concepts/configuration/configmap/',
};

function runSingleAnalyzer(analyzer: AnalyzerId, resources: K8sResource[]): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];

  if (analyzer === 'podAnalyzer') {
    for (const r of resources.filter((x) => x.kind === 'Pod')) {
      const ns = r.metadata?.namespace || 'default';
      const name = r.metadata?.name || 'unnamed';
      const containerStatuses = (r.status?.containerStatuses || []) as Array<{
        name?: string;
        state?: { waiting?: { reason?: string; message?: string }; terminated?: { exitCode?: number; reason?: string } };
      }>;
      for (const cs of containerStatuses) {
        const waitingReason = cs.state?.waiting?.reason;
        if (waitingReason && ['CrashLoopBackOff', 'ImagePullBackOff', 'ErrImagePull'].includes(waitingReason)) {
          findings.push({
            id: `pod-${ns}-${name}-${cs.name}`,
            analyzer: 'podAnalyzer',
            severity: 'error',
            resourceId: `Pod/${ns}/${name}`,
            kind: 'Pod',
            namespace: ns,
            rawError: `Container ${cs.name} in Pod ${name} is in ${waitingReason}: ${cs.state?.waiting?.message || 'check image or entrypoint'}`,
            docsUrl: DOCS_BY_ANALYZER.podAnalyzer,
          });
        }
        const exitCode = cs.state?.terminated?.exitCode;
        if (exitCode && exitCode !== 0) {
          findings.push({
            id: `pod-exit-${ns}-${name}-${cs.name}`,
            analyzer: 'podAnalyzer',
            severity: 'error',
            resourceId: `Pod/${ns}/${name}`,
            kind: 'Pod',
            namespace: ns,
            rawError: `Container ${cs.name} terminated with non-zero exit code ${exitCode} (${cs.state?.terminated?.reason || 'Error'}).`,
            docsUrl: DOCS_BY_ANALYZER.podAnalyzer,
          });
        }
      }
    }
  }

  if (analyzer === 'nodeAnalyzer') {
    for (const r of resources.filter((x) => x.kind === 'Node')) {
      const name = r.metadata?.name || 'node';
      const conditions = (r.status?.conditions || []) as Array<{ type: string; status: string; message?: string }>;
      for (const cond of conditions) {
        if (
          ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'NetworkUnavailable'].includes(cond.type) &&
          cond.status === 'True'
        ) {
          findings.push({
            id: `node-${name}-${cond.type}`,
            analyzer: 'nodeAnalyzer',
            severity: 'critical',
            resourceId: `Node/cluster/${name}`,
            kind: 'Node',
            namespace: 'cluster',
            rawError: `Node ${name} reports ${cond.type}=True: ${cond.message || 'resource pressure detected'}`,
            docsUrl: DOCS_BY_ANALYZER.nodeAnalyzer,
          });
        }
      }
    }
  }

  if (analyzer === 'deploymentAnalyzer') {
    for (const r of resources.filter((x) => x.kind === 'Deployment')) {
      const ns = r.metadata?.namespace || 'default';
      const name = r.metadata?.name || 'deployment';
      if (r.spec?.paused === true) {
        findings.push({
          id: `deploy-paused-${ns}-${name}`,
          analyzer: 'deploymentAnalyzer',
          severity: 'warning',
          resourceId: `Deployment/${ns}/${name}`,
          kind: 'Deployment',
          namespace: ns,
          rawError: `Deployment ${name} rollout is currently paused.`,
          docsUrl: DOCS_BY_ANALYZER.deploymentAnalyzer,
        });
      }
      const desired = Number(r.spec?.replicas ?? 1);
      const ready = Number(r.status?.readyReplicas ?? desired);
      if (r.status && ready < desired) {
        findings.push({
          id: `deploy-replicas-${ns}-${name}`,
          analyzer: 'deploymentAnalyzer',
          severity: 'error',
          resourceId: `Deployment/${ns}/${name}`,
          kind: 'Deployment',
          namespace: ns,
          rawError: `Deployment ${name} has ${ready}/${desired} ready replicas.`,
          docsUrl: DOCS_BY_ANALYZER.deploymentAnalyzer,
        });
      }
    }
  }

  if (analyzer === 'pvcAnalyzer') {
    for (const r of resources.filter((x) => x.kind === 'PersistentVolumeClaim')) {
      const ns = r.metadata?.namespace || 'default';
      const name = r.metadata?.name || 'pvc';
      if (r.status?.phase && r.status.phase !== 'Bound') {
        findings.push({
          id: `pvc-unbound-${ns}-${name}`,
          analyzer: 'pvcAnalyzer',
          severity: 'error',
          resourceId: `PersistentVolumeClaim/${ns}/${name}`,
          kind: 'PersistentVolumeClaim',
          namespace: ns,
          rawError: `PersistentVolumeClaim ${name} is in phase ${String(r.status.phase)} instead of Bound.`,
          docsUrl: DOCS_BY_ANALYZER.pvcAnalyzer,
        });
      }
    }
  }

  if (analyzer === 'hpaAnalyzer') {
    const workloadNames = new Set(
      resources
        .filter((x) => ['Deployment', 'StatefulSet'].includes(x.kind))
        .map((x) => `${x.metadata?.namespace || 'default'}/${x.kind}/${x.metadata?.name}`)
    );
    for (const r of resources.filter((x) => x.kind === 'HorizontalPodAutoscaler')) {
      const ns = r.metadata?.namespace || 'default';
      const name = r.metadata?.name || 'hpa';
      const ref = r.spec?.scaleTargetRef as { kind?: string; name?: string } | undefined;
      if (ref?.kind && ref?.name && !workloadNames.has(`${ns}/${ref.kind}/${ref.name}`)) {
        findings.push({
          id: `hpa-target-${ns}-${name}`,
          analyzer: 'hpaAnalyzer',
          severity: 'error',
          resourceId: `HorizontalPodAutoscaler/${ns}/${name}`,
          kind: 'HorizontalPodAutoscaler',
          namespace: ns,
          rawError: `HPA ${name} scaleTargetRef ${ref.kind}/${ref.name} does not exist in namespace ${ns}.`,
          docsUrl: DOCS_BY_ANALYZER.hpaAnalyzer,
        });
      }
    }
  }

  if (analyzer === 'eventAnalyzer') {
    for (const r of resources.filter((x) => x.kind === 'Event')) {
      const ns = r.metadata?.namespace || 'default';
      const name = r.metadata?.name || 'event';
      const raw = r as unknown as { type?: string; reason?: string; message?: string };
      if (raw.type === 'Warning') {
        findings.push({
          id: `event-${ns}-${name}`,
          analyzer: 'eventAnalyzer',
          severity: 'warning',
          resourceId: `Event/${ns}/${name}`,
          kind: 'Event',
          namespace: ns,
          rawError: `Warning Event (${raw.reason || 'Unknown'}): ${raw.message || ''}`,
          docsUrl: 'https://kubernetes.io/docs/reference/kubernetes-api/cluster-resources/event-v1/',
        });
      }
    }
  }

  return findings;
}

export async function runDiagnosticScan(options: ScanOptions): Promise<DiagnosticScanPayload> {
  const scanStart = performance.now();
  const scanId = crypto.randomUUID();
  const nsFilter = options.namespaceFilter || [];
  const resFilter = options.resourceFilter || [];

  const filteredResources = options.resources.filter((r) => {
    const ns = r.metadata?.namespace || 'default';
    const nsOk = nsFilter.length === 0 || nsFilter.includes(ns) || r.kind === 'Node' || r.kind === 'StorageClass';
    const kindOk = resFilter.length === 0 || resFilter.map((x) => x.toLowerCase()).includes(r.kind.toLowerCase());
    return nsOk && kindOk;
  });

  const activeAnalyzers: AnalyzerId[] = options.enabledAnalyzers || [...CORE_ANALYZERS];
  const analyzerStats: AnalyzerExecutionStat[] = [];
  const rawFindings: DiagnosticFinding[] = [];

  for (const analyzer of activeAnalyzers) {
    const t0 = performance.now();
    try {
      const found = runSingleAnalyzer(analyzer, filteredResources);
      rawFindings.push(...found);
      analyzerStats.push({
        analyzer,
        durationMs: Number((performance.now() - t0).toFixed(2)),
        findingsCount: found.length,
        status: 'completed',
      });
    } catch (err) {
      analyzerStats.push({
        analyzer,
        durationMs: Number((performance.now() - t0).toFixed(2)),
        findingsCount: 0,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Analyzer failed',
      });
    }
  }

  const topo = buildTopologyAndValidate(filteredResources);
  for (const ci of topo.crossManifestIssues) {
    if (!rawFindings.some((f) => f.id === ci.id)) rawFindings.push(ci);
  }

  const anonSession = createAnonymizationSession(options.aiConfig.anonymization.maskedAnalyzers);
  const activeBackend = options.aiConfig.backends.find(
    (b) => b.id === options.aiConfig.activeBackendId && b.enabled
  );

  if (options.enableAiEnrichment && activeBackend) {
    assertDmzPolicy(options.aiConfig, activeBackend, options.clusterEnvironment);
  }

  const apiKey =
    activeBackend?.vaultSecretRef ? defaultVault.getSecret(activeBackend.vaultSecretRef) : null;

  const processedFindings: DiagnosticFinding[] = [];
  for (const f of rawFindings) {
    const masked = anonSession.maskFinding(
      f,
      options.aiConfig.anonymization.enabled,
      options.aiConfig.anonymization.maskedAnalyzers
    );

    if (options.enableAiEnrichment && activeBackend) {
      const completion = await generateDiagnosticCompletion(
        activeBackend,
        apiKey,
        masked.sanitizedPayload || masked.rawError,
        masked.docsUrl || DOCS_BY_ANALYZER[masked.analyzer] || 'https://kubernetes.io/docs/home/'
      );
      masked.rootCauseExplanation = anonSession.unmaskText(completion.explanation);
      masked.remediationGuidance = anonSession.unmaskText(completion.remediation);
      masked.docsUrl = completion.docsUrl;
    }

    processedFindings.push(masked);
  }

  const agentPkg = defaultAgentPackageStore.load();
  const maturityReport = assessClusterMaturity(
    agentPkg.rules,
    filteredResources,
    processedFindings,
    options.aiConfig
  );

  const payload: DiagnosticScanPayload = {
    scanId,
    clusterName: options.clusterName,
    timestamp: new Date().toISOString(),
    namespaceFilter: nsFilter,
    resourceFilter: resFilter,
    totalDurationMs: Number((performance.now() - scanStart).toFixed(2)),
    analyzerStats,
    findings: processedFindings,
    maturityReport,
  };

  defaultAuditLog.record('diagnostic.scan', {
    scanId,
    clusterName: options.clusterName,
    findingsCount: processedFindings.length,
    anonymizationEnabled: options.aiConfig.anonymization.enabled,
    backendId: activeBackend?.id || null,
  });

  return payload;
}
