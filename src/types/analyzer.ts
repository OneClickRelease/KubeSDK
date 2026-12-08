export type ClusterIngestionVector =
  | 'kubeconfig'
  | 'cloud-autodiscovery'
  | 'in-cluster'
  | 'explicit-token';

export type CloudProviderType = 'eks' | 'aks' | 'gke';

export interface ClusterContext {
  id: string;
  name: string;
  vector: ClusterIngestionVector;
  apiServerUrl: string;
  authMethod?: 'token' | 'mtls' | 'exec-oidc' | 'in-cluster';
  k8sVersion?: string;
  latencyMs?: number;
  nodeCount?: number;
  namespaceCount?: number;
  cloudProvider?: CloudProviderType;
  region?: string;
  environment?: 'local' | 'staging' | 'production';
  namespaces?: string[];
  connected: boolean;
  lastError?: string;
  lastCheckedAt?: string;
}

export const CORE_ANALYZERS = [
  'podAnalyzer',
  'pvcAnalyzer',
  'rsAnalyzer',
  'deploymentAnalyzer',
  'serviceAnalyzer',
  'eventAnalyzer',
  'ingressAnalyzer',
  'statefulSetAnalyzer',
  'jobAnalyzer',
  'cronJobAnalyzer',
  'nodeAnalyzer',
  'mutatingWebhookAnalyzer',
  'validatingWebhookAnalyzer',
  'configMapAnalyzer',
] as const;

export const OPTIONAL_ANALYZERS = [
  'hpaAnalyzer',
  'pdbAnalyzer',
  'networkPolicyAnalyzer',
  'gatewayClass',
  'gateway',
  'httproute',
  'logAnalyzer',
  'storageAnalyzer',
  'securityAnalyzer',
  'ValidatingAdmissionPolicy',
  'CatalogSource',
  'ClusterCatalog',
  'ClusterExtension',
  'ClusterService',
  'ClusterServiceVersion',
  'OperatorGroup',
  'InstallPlan',
  'Subscription',
  'NodeClaim',
  'NodePool',
] as const;

export type CoreAnalyzerId = (typeof CORE_ANALYZERS)[number];
export type OptionalAnalyzerId = (typeof OPTIONAL_ANALYZERS)[number];
export type AnalyzerId = CoreAnalyzerId | OptionalAnalyzerId | string;

export type DiagnosticSeverity = 'critical' | 'error' | 'warning' | 'info';

export interface DiagnosticFinding {
  id: string;
  analyzer: AnalyzerId;
  severity: DiagnosticSeverity;
  resourceId: string;
  kind: string;
  namespace: string;
  rawError: string;
  sanitizedPayload?: string;
  rootCauseExplanation?: string;
  remediationGuidance?: string;
  docsUrl?: string;
}

export interface AnalyzerExecutionStat {
  analyzer: AnalyzerId;
  durationMs: number;
  findingsCount: number;
  status: 'completed' | 'skipped' | 'failed';
  error?: string;
}

export interface DiagnosticScanPayload {
  scanId: string;
  clusterName: string;
  timestamp: string;
  namespaceFilter: string[];
  resourceFilter: string[];
  totalDurationMs: number;
  analyzerStats: AnalyzerExecutionStat[];
  findings: DiagnosticFinding[];
}

