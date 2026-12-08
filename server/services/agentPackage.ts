import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { z } from 'zod';
import { AIConfiguration } from '../../src/types/aiConfig';

export const AgentMarkdownFileSchema = z.object({
  filename: z.string().min(1).regex(/\.md$/i, 'Markdown files must end with .md'),
  title: z.string().min(1),
  content: z.string(),
});

export const AgentRuleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().default(''),
  kind: z.enum(['principle', 'guideline']).default('principle'),
  category: z
    .enum(['Security', 'Reliability', 'Maintainability', 'Resilience', 'Cost & Scale'])
    .default('Reliability'),
  severity: z.enum(['Blocker', 'Critical', 'Major', 'Minor', 'Info']).default('Major'),
  severityBand: z.enum(['S0', 'S1', 'S2', 'S3']).default('S2'),
  targetRating: z.enum(['A', 'B', 'C', 'D', 'E']).default('A'),
  rank: z.number().int().min(1).default(1),
  scoreWeight: z.number().int().min(1).max(100).default(10),
  criterion: z.string().default('custom'),
  remediationProposal: z.string().default('Review and align resource configuration with platform standards.'),
  enabled: z.boolean().default(true),
  skipped: z.boolean().default(false),
});

export const AgentPackageSchema = z.object({
  name: z.string().min(1).default('kubesdk-sre-agent'),
  description: z.string().default('Kubernetes AI Diagnostic & Configuration Agent Package'),
  activeProfile: z
    .enum(['production-strict', 'staging-baseline', 'local-sandbox', 'custom'])
    .default('production-strict'),
  principles: z.array(z.string()).default([]),
  guidelines: z.array(z.string()).default([]),
  rules: z.array(AgentRuleSchema).default([]),
  markdownFiles: z.array(AgentMarkdownFileSchema).default([]),
  updatedAt: z.string().optional(),
});

export type AgentMarkdownFile = z.infer<typeof AgentMarkdownFileSchema>;
export type AgentRule = z.infer<typeof AgentRuleSchema>;
export type AgentPackage = z.infer<typeof AgentPackageSchema>;

export const DEFAULT_AGENT_RULES: AgentRule[] = [
  // S0 - Critical Gates
  {
    id: 'S0-AUTH-01',
    title: 'API access is authenticated and authorized',
    description: 'No anonymous or unauthenticated path grants useful access; restrict API server network exposure.',
    kind: 'principle',
    category: 'Security',
    severity: 'Blocker',
    severityBand: 'S0',
    targetRating: 'A',
    rank: 1,
    scoreWeight: 20,
    criterion: 'anonymization-enabled',
    remediationProposal: 'Remove unjustified system:unauthenticated bindings and enforce authenticated RBAC.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S0-PRIV-02',
    title: 'No dangerous workload privileges without exception',
    description: 'Reject privileged containers, hostPID/hostIPC/hostNetwork namespaces, and unrestricted hostPath mounts.',
    kind: 'principle',
    category: 'Security',
    severity: 'Blocker',
    severityBand: 'S0',
    targetRating: 'A',
    rank: 2,
    scoreWeight: 20,
    criterion: 'no-privileged-containers',
    remediationProposal: 'Remove privileged: true, hostPID/hostIPC/hostNetwork, and hostPath mounts from Pod specs.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S0-RBAC-03',
    title: 'No cluster-admin or wildcard access for routine identities',
    description: 'Human and workload identities must use least-privilege RBAC.',
    kind: 'principle',
    category: 'Security',
    severity: 'Blocker',
    severityBand: 'S0',
    targetRating: 'A',
    rank: 3,
    scoreWeight: 15,
    criterion: 'custom',
    remediationProposal: 'Replace cluster-admin and wildcard (*) Role/ClusterRole rules with scoped permissions.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S0-SEC-04',
    title: 'Sensitive data is not exposed through manifests or logs',
    description: 'Prevent credentials/private keys in ConfigMaps, images, or unmasked LLM payloads.',
    kind: 'principle',
    category: 'Security',
    severity: 'Blocker',
    severityBand: 'S0',
    targetRating: 'A',
    rank: 4,
    scoreWeight: 15,
    criterion: 'anonymization-enabled',
    remediationProposal: 'Enable Deterministic Data Anonymization and store secrets in EncryptedVault or external secret managers.',
    enabled: true,
    skipped: false,
  },

  // S1 - Production Baseline Gates
  {
    id: 'S1-REL-01',
    title: 'Zero CrashLoop or ImagePull Pod Failures',
    description: 'Workloads must start cleanly without CrashLoopBackOff, ImagePullBackOff, or non-zero exits.',
    kind: 'guideline',
    category: 'Reliability',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 5,
    scoreWeight: 15,
    criterion: 'no-pod-failures',
    remediationProposal: 'Inspect failing Pod logs, verify container image tags/pull secrets, and fix startup probes.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-SEC-02',
    title: 'Containers run with reduced privilege (non-root)',
    description: 'Enforce runAsNonRoot, disable privilege escalation, and drop unnecessary Linux capabilities.',
    kind: 'guideline',
    category: 'Security',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 6,
    scoreWeight: 15,
    criterion: 'non-root-security-context',
    remediationProposal: 'Set securityContext.runAsNonRoot: true and allowPrivilegeEscalation: false on containers.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-IMG-03',
    title: 'Images are trusted and pinned (no :latest)',
    description: 'Avoid :latest and mutable tags in production; pin immutable tags or digests from approved registries.',
    kind: 'guideline',
    category: 'Maintainability',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 7,
    scoreWeight: 10,
    criterion: 'no-latest-mutable-tags',
    remediationProposal: 'Pin container images to explicit semantic versions or SHA-256 digests instead of :latest.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-NET-04',
    title: 'Service Selectors, Ports & Ingresses Match Workloads',
    description: 'Every Service selector/targetPort and Ingress backend must resolve cleanly without collisions.',
    kind: 'guideline',
    category: 'Maintainability',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 8,
    scoreWeight: 15,
    criterion: 'valid-service-wiring',
    remediationProposal: 'Align Service spec.selector labels, targetPort, and Ingress host/path routes.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-CFG-05',
    title: 'All referenced ConfigMaps and Secrets exist',
    description: 'ConfigMaps and Secrets mounted or referenced by workloads must exist in the target namespace.',
    kind: 'guideline',
    category: 'Reliability',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 9,
    scoreWeight: 10,
    criterion: 'no-missing-configs',
    remediationProposal: 'Provision missing ConfigMaps/Secrets or fix volume/envFrom references.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-PRB-06',
    title: 'Health checks (readiness/liveness) match purpose',
    description: 'Configure readiness probes to control traffic and liveness probes for recoverable failures.',
    kind: 'guideline',
    category: 'Reliability',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'B',
    rank: 10,
    scoreWeight: 10,
    criterion: 'probes-configured',
    remediationProposal: 'Define readinessProbe and livenessProbe on workload containers.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-RES-07',
    title: 'Resources are declared and bounded',
    description: 'Declare CPU and memory requests/limits for schedulable workloads.',
    kind: 'guideline',
    category: 'Cost & Scale',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'B',
    rank: 11,
    scoreWeight: 10,
    criterion: 'resources-declared',
    remediationProposal: 'Add spec.containers[].resources.requests and limits for CPU and memory.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-HA-08',
    title: 'Critical services tolerate node maintenance (>= 2 replicas)',
    description: 'Use multiple replicas, anti-affinity, and sized PodDisruptionBudgets.',
    kind: 'principle',
    category: 'Resilience',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'B',
    rank: 12,
    scoreWeight: 15,
    criterion: 'ha-replicas',
    remediationProposal: 'Increase Deployment spec.replicas to >= 2 and configure a PodDisruptionBudget.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S1-CTL-09',
    title: 'Workloads are controller-managed (no orphan Pods)',
    description: 'Use Deployment, StatefulSet, DaemonSet, or Job instead of standalone Pods.',
    kind: 'guideline',
    category: 'Resilience',
    severity: 'Critical',
    severityBand: 'S1',
    targetRating: 'A',
    rank: 13,
    scoreWeight: 10,
    criterion: 'controller-managed-pods',
    remediationProposal: 'Wrap standalone Pods in a Deployment, StatefulSet, or Job controller.',
    enabled: true,
    skipped: false,
  },

  // S2 - Operational Controls & S3 - Maturity
  {
    id: 'S2-INF-01',
    title: 'Healthy Nodes without resource pressure',
    description: 'Cluster Nodes must not report MemoryPressure, DiskPressure, PIDPressure, or NetworkUnavailable.',
    kind: 'guideline',
    category: 'Cost & Scale',
    severity: 'Major',
    severityBand: 'S2',
    targetRating: 'A',
    rank: 14,
    scoreWeight: 10,
    criterion: 'healthy-nodes',
    remediationProposal: 'Provision additional agent/worker nodes or right-size container resource requests.',
    enabled: true,
    skipped: false,
  },
  {
    id: 'S3-MAT-01',
    title: 'CNCF Cloud Native Maturity & SLOs tracked',
    description: 'Use SLOs, error budgets, progressive delivery, and recurring recovery tests.',
    kind: 'principle',
    category: 'Resilience',
    severity: 'Minor',
    severityBand: 'S3',
    targetRating: 'B',
    rank: 15,
    scoreWeight: 10,
    criterion: 'custom',
    remediationProposal: 'Document SLOs, runbooks, and CNCF Cloud Native Maturity Model improvement targets.',
    enabled: true,
    skipped: false,
  },
];

const ENRICHED_PRINCIPLES_MD = `# Kubernetes Cluster and Cloud-Native Deployment Principles

This document consolidates authoritative guidance from official Kubernetes documentation, CIS Benchmarks, and CNCF design principles into severity-ranked controls (**S0–S3**) for evaluating cluster posture and deployment readiness.

## 1. Authoritative Foundations
- **Cluster Setup & Hardening** ([Kubernetes Best Practices](https://kubernetes.io/docs/setup/best-practices/)):
  - **Multi-Zone & Large Clusters**: Use \`TopologySpreadConstraints\` across \`topology.kubernetes.io/zone\` and \`region\`; configure \`internalTrafficPolicy: Local\` / \`externalTrafficPolicy: Local\` to reduce cross-AZ latency and egress; monitor etcd disk sync latency on NVMe storage and tune \`--node-status-update-frequency\`.
  - **PKI & Cryptographic Trust**: Protect Root CA offline or in KMS/HSM; enforce short-lived leaf certificates (<= 3 years) with automated rotation; never use \`system:masters\` for routine auth; run \`kube-controller-manager\` with \`--use-service-account-credentials\`.
  - **Pod Security Standards (PSS)**: Enforce namespace-level Pod Security Admission (\`Privileged\`, \`Baseline\`, \`Restricted\`) using phased rollout: \`warn\` -> \`audit\` -> \`enforce\`.
- **Application & Workload Security** ([Application Security Checklist](https://kubernetes.io/docs/concepts/security/application-security-checklist/)):
  - Dedicated ServiceAccounts per workload with \`automountServiceAccountToken: false\` unless API access is required.
  - Hardened \`securityContext\`: \`runAsNonRoot: true\`, explicit non-root UID/GID, \`allowPrivilegeEscalation: false\`, \`capabilities: { drop: ["ALL"] }\`, \`readOnlyRootFilesystem: true\`, and \`seccompProfile: RuntimeDefault\`.
  - Default-deny Ingress and Egress \`NetworkPolicy\` enforced by a policy-capable CNI (e.g., Cilium, Calico).
- **Cloud-Native Design Principles** ([CNCF Scalable Application Principles](https://www.cncf.io/blog/2022/02/17/principles-for-designing-and-deploying-scalable-applications-on-kubernetes/)):
  - **Probes Triad**: \`startupProbe\` for slow boots, \`readinessProbe\` to gate Service endpoints, and \`livenessProbe\` strictly for unrecoverable internal deadlocks (never couple liveness to fragile downstream DBs).
  - **Resources**: Declare explicit CPU/memory \`requests\` (for accurate scheduling & HPA/VPA) and \`limits\` (preventing node starvation and unexpected OOMKills), paired with namespace \`LimitRange\`.
  - **Pod Disruption Budgets (PDBs)**: Define \`minAvailable\` or \`maxUnavailable\` on replicated workloads so voluntary node drains never cause downtime without blocking maintenance indefinitely.

## 2. Severity and Gate Model

| Severity | Meaning | Gate decision |
| --- | --- | --- |
| **S0 - Critical** | Direct path to cluster compromise, unauthorized access, or severe data exposure. | **RED / NO-GO** — Block production deployment unless a documented, time-bounded exception exists. |
| **S1 - High** | Significant security or availability weakness. | **AMBER / HOLD** — Block production promotion by default; require approved exception with remediation date. |
| **S2 - Moderate** | Important resilience, operations, or defense-in-depth control. | Track to a defined due date; gate where criticality or regulation requires. |
| **S3 - Maturity** | Optimization or organizational practice improving consistency. | Measure and improve; normally not a release blocker. |

## 3. Assessment & Gate Thresholds
- **Score Formula**: \`score = PASS / (PASS + FAIL + PARTIAL + UNKNOWN) * 100\` (excluding approved \`N/A\` / skipped controls).
- **GREEN (>= 90%)**: No S0 or S1 failures, no expired exceptions, evidence current.
- **AMBER (75–89%, or >= 90% with S1 failure)**: No unaccepted S0 issue; S1 failures have approved remediation dates.
- **RED (< 75% or any unaccepted S0)**: An unresolved S0 failure always forces **RED / NO-GO** regardless of aggregate percentage.
`;

const ENRICHED_GUIDELINES_MD = `# Operational Guidelines, Scanner Boundaries & CNCF Component Review

## 1. Recommended Assessment & Gating Workflow
1. **Baseline the Infrastructure**: Run \`kube-bench\` on control-plane and worker nodes to audit etcd, kubelet, and API server flags against the CIS Kubernetes Benchmark (\`PASS\` / \`FAIL\` / \`WARN\`).
2. **Score Running Workloads**: Run \`Kubescape\` (NSA-CISA, MITRE ATT&CK, CIS percentage risk score) or \`Polaris\` (reliability, resource efficiency, security letter grade) in read-only mode to establish a baseline.
3. **Enforce Continuous Gating**: Deploy admission controllers (\`Kyverno\`, \`OPA Gatekeeper\`, or \`Polaris\` webhook) in **audit** mode first, remediate existing violations or record time-bounded exceptions, then switch to **enforce** mode.

## 2. Automated Scanner Tool Matrix & Boundaries

| Tool | Primary Purpose | Rating & Gating Mechanism | Important Boundary |
| --- | --- | --- | --- |
| [kube-bench](https://github.com/aquasecurity/kube-bench) | Infrastructure & Control Plane Security | Audits nodes, etcd, and API server against CIS profiles (\`PASS/FAIL/WARN\`). | Managed control planes (EKS/AKS/GKE) hide master nodes; retain provider evidence. |
| [Kubescape](https://github.com/kubescape/kubescape) | Multi-Framework Security Posture | Scans clusters/manifests against NSA-CISA, MITRE ATT&CK, and CIS (% risk score). | Verify framework versions and scope; percentage alone is not a certification. |
| [Polaris](https://github.com/fairwindsops/polaris) | Workload & Deployment Best Practices | Audits YAML and running pods for reliability, limits, and security (letter grade + webhook). | Does not replace host/CIS auditing or image CVE/VEX triage. |
| [Kyverno](https://kyverno.io/) / [OPA Gatekeeper](https://open-policy-agent.github.io/gatekeeper/) | Continuous Policy Gating | Admission controller blocking non-compliant workloads in real time. | Policy enforcement engine only; manage webhook failurePolicy and HA carefully. |

## 3. CNCF Component-Specific Review
For every CNCF add-on or operator (CNI, CSI, Ingress/Gateway, Service Mesh, GitOps, Metrics, Policy Engine):
1. Verify project lifecycle, release cadence, supported Kubernetes versions, and security policy.
2. Use official versioned installation methods (avoid unreviewed manifests and mutable \`:latest\` tags).
3. Audit required ClusterRoles, host mounts, Linux capabilities, webhooks, CRDs, and network exposure.
4. Validate HA replicas, resource requests/limits, probes, backup/restore, and failure behavior during API server outages.
`;

const ENRICHED_MATURITY_MD = `# CNCF Maturity Models & Platform Assessment Frameworks

## 1. CNCF Cloud Native Maturity Model
Source: [maturitymodel.cncf.io](https://maturitymodel.cncf.io/)
Evaluates overall ecosystem adoption across **5 Pillars** (*Business Outcomes, People, Policy, Process, Technology*) and **5 Levels**:
1. **Level 1 - Build**: Initial containerization and ad-hoc cluster creation.
2. **Level 2 - Operate**: Repeatable deployments, basic monitoring, and standard CI/CD.
3. **Level 3 - Scale**: Automated policy enforcement, multi-cluster/multi-zone patterns, and GitOps.
4. **Level 4 - Improve**: Continuous feedback loops, SLO-driven reliability, and cost/security optimization.
5. **Level 5 - Adapt**: Self-healing, automated governance, and full cloud-native organizational agility.

## 2. CNCF Platform Engineering Maturity Model
Source: [CNCF Platform Engineering Maturity Model](https://cloudnativeplatforms.com/whitepapers/platform-eng-maturity-model/)
Assesses developer self-service and platform operations across **5 Pillars** (*Investment, Adoption, Interfaces, Operations, Measurement*) and **4 Stages**:
1. **Provisional**: Ad-hoc, siloed scripts and reactive troubleshooting.
2. **Operational**: Dedicated platform team, consistent workflows, and baseline guardrails.
3. **Scalable**: Platform treated as a product with self-service portals/APIs/CLIs and automated compliance gates.
4. **Optimizing**: Metrics-driven continuous improvement, automated cost/security optimization, and AI-assisted SRE diagnostics.
`;

export const DEFAULT_AGENT_PACKAGE: AgentPackage = {
  name: 'kubesdk-sre-agent',
  description: 'Kubernetes Cluster & Cloud-Native Deployment Standards Agent Context',
  activeProfile: 'production-strict',
  principles: [
    'S0: Enforce authenticated RBAC, zero privileged/host-namespace workloads, and zero exposed secrets.',
    'S1: Require non-root security contexts, immutable image tags, valid probes, resource bounds, and HA replicas.',
    'S2/S3: Maintain centralized audit logs, GitOps reproducibility, and CNCF component lifecycle hygiene.',
  ],
  guidelines: [
    'Score = PASS / (PASS + FAIL + PARTIAL + UNKNOWN) * 100, excluding approved N/A (skipped) controls.',
    'An unresolved S0 failure always forces RED / NO-GO regardless of aggregate percentage.',
    'Follow Baseline (kube-bench) -> Score (Polaris/Kubescape) -> Enforce (Kyverno/PSA warn->audit->enforce).',
  ],
  rules: DEFAULT_AGENT_RULES,
  markdownFiles: [
    {
      filename: 'PRINCIPLES.md',
      title: 'Kubernetes & Cloud-Native Deployment Principles (S0–S3)',
      content: ENRICHED_PRINCIPLES_MD,
    },
    {
      filename: 'GUIDELINES.md',
      title: 'Operational Guidelines, Scanners & CNCF Review',
      content: ENRICHED_GUIDELINES_MD,
    },
    {
      filename: 'MATURITY_FRAMEWORKS.md',
      title: 'CNCF Cloud Native & Platform Engineering Maturity Models',
      content: ENRICHED_MATURITY_MD,
    },
  ],
};

export interface MarkdownIndexEntry {
  filename: string;
  title: string;
  headings: string[];
  wordCount: number;
  sha256: string;
}

/**
 * Indexes all Markdown reference files in the Agent Package so AI agents can
 * quickly discover sections, headings, and integrity hashes.
 */
export function buildMarkdownIndex(pkg: AgentPackage): MarkdownIndexEntry[] {
  return (pkg.markdownFiles || []).map((file) => {
    const headings = file.content
      .split('\n')
      .filter((line) => /^#{1,3}\s+/.test(line.trim()))
      .map((line) => line.trim().replace(/^#+\s+/, ''));
    const wordCount = file.content.trim() ? file.content.trim().split(/\s+/).length : 0;
    const sha256 = crypto.createHash('sha256').update(file.content).digest('hex').slice(0, 12);
    return {
      filename: file.filename,
      title: file.title,
      headings,
      wordCount,
      sha256,
    };
  });
}

export function renderMarkdownIndexDocument(pkg: AgentPackage): string {
  const entries = buildMarkdownIndex(pkg);
  const lines = [
    `# Markdown Knowledge Index (${pkg.name})`,
    '',
    '| File | Title | Headings | Words | Hash |',
    '| --- | --- | --- | --- | --- |',
    ...entries.map(
      (e) =>
        `| \`${e.filename}\` | ${e.title} | ${e.headings.slice(0, 4).join(', ') || '—'} | ${e.wordCount} | \`${e.sha256}\` |`
    ),
    '',
  ];
  return lines.join('\n');
}

/**
 * Retrieves the most relevant indexed Markdown files and excerpts for a chat prompt.
 */
export function searchIndexedMarkdown(
  pkg: AgentPackage,
  query: string
): Array<{ filename: string; title: string; excerpt: string; score: number }> {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((t) => t.length >= 2);

  const scored = (pkg.markdownFiles || []).map((file) => {
    const lower = `${file.filename}\n${file.title}\n${file.content}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) score += 1;
    }
    const excerpt = file.content.slice(0, 900);
    return { filename: file.filename, title: file.title, excerpt, score };
  });

  const matched = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  return matched.length > 0 ? matched : scored.slice(0, 3);
}

export function renderAgentContextMarkdown(pkg: AgentPackage, aiConfig: AIConfiguration): string {
  const activeBackend = aiConfig.backends.find((b) => b.id === aiConfig.activeBackendId);
  const sortedRules = [...(pkg.rules || [])].sort((a, b) => a.rank - b.rank);
  const lines: string[] = [
    `# Agent Context: ${pkg.name}`,
    '',
    pkg.description,
    '',
    '## Active AI Runtime',
    activeBackend
      ? `- **Provider**: ${activeBackend.provider} (${activeBackend.name})\n- **Model**: ${activeBackend.model}\n- **DMZ / Local**: ${activeBackend.isLocalDmz ? 'Yes' : 'No'}`
      : '- **Provider**: None configured',
    `- **Data Anonymization**: ${aiConfig.anonymization.enabled ? 'Enabled' : 'Disabled'}`,
    `- **Production DMZ Enforcement**: ${aiConfig.anonymization.requireLocalForProduction ? 'Required' : 'Optional'}`,
    `- **MCP Mode**: ${aiConfig.mcp.mode} (HTTP :${aiConfig.mcp.httpPort})`,
    '',
    '## Rated & Ranked Rules (S0–S3 Quality Profile & Gate)',
    ...sortedRules.map(
      (r) =>
        `- **#${r.rank} [${r.id}] (${r.severityBand}${r.skipped ? ' · N/A SKIPPED' : ''}) ${r.title}** — Category: ${r.category} | Severity: ${r.severity} | Target: ${r.targetRating} | Weight: ${r.scoreWeight} pts\n  - Proposal: ${r.remediationProposal}`
    ),
    '',
    '## Core Principles',
    ...pkg.principles.map((p, i) => `${i + 1}. ${p}`),
    '',
    '## Operational Guidelines',
    ...pkg.guidelines.map((g) => `- ${g}`),
    '',
    '## Included Reference Documents',
    ...pkg.markdownFiles.map((f) => `- \`${f.filename}\` — ${f.title}`),
    '',
  ];
  return lines.join('\n');
}

export class AgentPackageStore {
  private readonly filePath: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk')) {
    this.filePath = path.join(storeDir, 'agent-package.json');
  }

  load(): AgentPackage {
    if (!fs.existsSync(this.filePath)) {
      return structuredClone(DEFAULT_AGENT_PACKAGE);
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const parsed = AgentPackageSchema.parse(raw);
      if (parsed.rules.length === 0) {
        parsed.rules = structuredClone(DEFAULT_AGENT_RULES);
      }
      return parsed;
    } catch {
      return structuredClone(DEFAULT_AGENT_PACKAGE);
    }
  }

  save(pkg: AgentPackage): AgentPackage {
    const validated = AgentPackageSchema.parse({
      ...pkg,
      updatedAt: new Date().toISOString(),
    });
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.filePath, JSON.stringify(validated, null, 2), { mode: 0o600 });
    return validated;
  }

  buildZipBuffer(pkg: AgentPackage, aiConfig: AIConfiguration): Buffer {
    const zip = new AdmZip();
    const contextMd = renderAgentContextMarkdown(pkg, aiConfig);
    const indexMd = renderMarkdownIndexDocument(pkg);
    const indexEntries = buildMarkdownIndex(pkg);
    zip.addFile('AGENT_CONTEXT.md', Buffer.from(contextMd, 'utf8'));
    zip.addFile('INDEX.md', Buffer.from(indexMd, 'utf8'));
    zip.addFile(
      'agent.json',
      Buffer.from(
        JSON.stringify(
          {
            name: pkg.name,
            description: pkg.description,
            activeBackendId: aiConfig.activeBackendId,
            mcp: aiConfig.mcp,
            anonymization: aiConfig.anonymization,
            rules: pkg.rules,
            markdownIndex: indexEntries,
            files: ['AGENT_CONTEXT.md', 'INDEX.md', ...pkg.markdownFiles.map((f) => f.filename)],
          },
          null,
          2
        ),
        'utf8'
      )
    );

    for (const file of pkg.markdownFiles) {
      const safeName = path.basename(file.filename);
      zip.addFile(safeName, Buffer.from(file.content, 'utf8'));
    }

    return zip.toBuffer();
  }
}

export const defaultAgentPackageStore = new AgentPackageStore();
