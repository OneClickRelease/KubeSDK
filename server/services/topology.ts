import yaml from 'js-yaml';
import { DiagnosticFinding } from '../../src/types/analyzer';

export interface K8sResource {
  apiVersion?: string;
  kind: string;
  metadata?: {
    name?: string;
    namespace?: string;
    labels?: Record<string, string>;
  };
  spec?: Record<string, unknown>;
  status?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

export interface TopologyNode {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  status: 'healthy' | 'warning' | 'error';
  layer: 'edge' | 'service' | 'workload' | 'pod' | 'storage' | 'config';
}

export interface TopologyEdge {
  from: string;
  to: string;
  relation: string;
}

export interface TopologyGraph {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  crossManifestIssues: DiagnosticFinding[];
}

export function parseManifestsYaml(yamlText: string): K8sResource[] {
  const docs: K8sResource[] = [];
  yaml.loadAll(yamlText, (doc) => {
    if (doc && typeof doc === 'object' && 'kind' in doc) {
      docs.push(doc as K8sResource);
    }
  });
  return docs;
}

const layerForKind = (kind: string): TopologyNode['layer'] => {
  if (kind === 'Ingress' || kind === 'Gateway' || kind === 'HTTPRoute') return 'edge';
  if (kind === 'Service' || kind === 'NetworkPolicy') return 'service';
  if (['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob'].includes(kind)) return 'workload';
  if (kind === 'Pod') return 'pod';
  if (kind === 'PersistentVolumeClaim' || kind === 'StorageClass') return 'storage';
  return 'config';
};

/**
 * Correlates resources from edge Ingress -> Service -> Workload -> Pod -> PVC/ConfigMap/Secret
 * and detects cross-manifest semantic conflicts.
 */
export function buildTopologyAndValidate(resources: K8sResource[]): TopologyGraph {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const issues: DiagnosticFinding[] = [];

  const byKey = new Map<string, K8sResource>();
  const configMaps = new Set<string>();
  const secrets = new Set<string>();
  const storageClasses = new Set<string>();

  for (const r of resources) {
    const ns = r.metadata?.namespace || 'default';
    const name = r.metadata?.name || 'unnamed';
    const id = `${r.kind}/${ns}/${name}`;
    byKey.set(id, r);

    if (r.kind === 'ConfigMap') configMaps.add(`${ns}/${name}`);
    if (r.kind === 'Secret') secrets.add(`${ns}/${name}`);
    if (r.kind === 'StorageClass') storageClasses.add(name);

    nodes.push({
      id,
      kind: r.kind,
      name,
      namespace: ns,
      status: 'healthy',
      layer: layerForKind(r.kind),
    });
  }

  const workloads = resources.filter((r) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(r.kind));
  const services = resources.filter((r) => r.kind === 'Service');
  const ingresses = resources.filter((r) => r.kind === 'Ingress');

  for (const svc of services) {
    const ns = svc.metadata?.namespace || 'default';
    const svcName = svc.metadata?.name || 'unnamed';
    const svcId = `Service/${ns}/${svcName}`;
    const selector = ((svc.spec?.selector as Record<string, string>) || {});
    const selectorEntries = Object.entries(selector);

    if (selectorEntries.length > 0) {
      const matchingWorkloads = workloads.filter((w) => {
        if ((w.metadata?.namespace || 'default') !== ns) return false;
        const tmpl = w.spec?.template as { metadata?: { labels?: Record<string, string> } } | undefined;
        const podLabels = tmpl?.metadata?.labels || {};
        return selectorEntries.every(([k, v]) => podLabels[k] === v);
      });

      if (matchingWorkloads.length === 0) {
        issues.push({
          id: `cross-selector-${ns}-${svcName}`,
          analyzer: 'serviceAnalyzer',
          severity: 'error',
          resourceId: svcId,
          kind: 'Service',
          namespace: ns,
          rawError: `Service ${svcName} selector ${JSON.stringify(selector)} matches no Deployment/StatefulSet Pod template in namespace ${ns}.`,
          docsUrl: 'https://kubernetes.io/docs/concepts/services-networking/service/',
        });
      } else {
        for (const w of matchingWorkloads) {
          const wId = `${w.kind}/${ns}/${w.metadata?.name}`;
          edges.push({ from: svcId, to: wId, relation: 'routes-to' });

          const tmpl = w.spec?.template as {
            spec?: { containers?: Array<{ ports?: Array<{ containerPort?: number; name?: string }> }> };
          } | undefined;
          const containers = tmpl?.spec?.containers || [];
          const containerPorts = new Set<number | string>();
          for (const c of containers) {
            for (const p of c.ports || []) {
              if (p.containerPort !== undefined) containerPorts.add(p.containerPort);
              if (p.name) containerPorts.add(p.name);
            }
          }
          const svcPorts = (svc.spec?.ports as Array<{ targetPort?: number | string; port?: number }>) || [];
          for (const sp of svcPorts) {
            const target = sp.targetPort ?? sp.port;
            if (target !== undefined && containerPorts.size > 0 && !containerPorts.has(target)) {
              issues.push({
                id: `cross-port-${ns}-${svcName}-${target}`,
                analyzer: 'serviceAnalyzer',
                severity: 'warning',
                resourceId: svcId,
                kind: 'Service',
                namespace: ns,
                rawError: `Service ${svcName} targetPort ${String(target)} does not match any containerPort in ${w.kind}/${w.metadata?.name}.`,
                docsUrl: 'https://kubernetes.io/docs/concepts/services-networking/service/#defining-a-service',
              });
            }
          }
        }
      }
    }
  }

  const seenIngressRoutes = new Map<string, { ingressId: string; backend: string }>();
  for (const ing of ingresses) {
    const ns = ing.metadata?.namespace || 'default';
    const ingName = ing.metadata?.name || 'unnamed';
    const ingId = `Ingress/${ns}/${ingName}`;
    const rules = (ing.spec?.rules as Array<{
      host?: string;
      http?: { paths?: Array<{ path?: string; backend?: { service?: { name?: string } } }> };
    }>) || [];

    for (const rule of rules) {
      const host = rule.host || '*';
      for (const p of rule.http?.paths || []) {
        const pathPrefix = p.path || '/';
        const backendSvc = p.backend?.service?.name;
        if (backendSvc) {
          const targetId = `Service/${ns}/${backendSvc}`;
          if (byKey.has(targetId)) {
            edges.push({ from: ingId, to: targetId, relation: 'ingress-backend' });
          } else {
            issues.push({
              id: `cross-ing-missing-svc-${ns}-${ingName}-${backendSvc}`,
              analyzer: 'ingressAnalyzer',
              severity: 'error',
              resourceId: ingId,
              kind: 'Ingress',
              namespace: ns,
              rawError: `Ingress ${ingName} references missing backend Service ${backendSvc} in namespace ${ns}.`,
              docsUrl: 'https://kubernetes.io/docs/concepts/services-networking/ingress/',
            });
          }

          const routeKey = `${host}${pathPrefix}`;
          const prev = seenIngressRoutes.get(routeKey);
          if (prev && prev.backend !== backendSvc) {
            issues.push({
              id: `cross-ing-collision-${ns}-${ingName}-${routeKey}`,
              analyzer: 'ingressAnalyzer',
              severity: 'error',
              resourceId: ingId,
              kind: 'Ingress',
              namespace: ns,
              rawError: `Ingress host/path collision on "${routeKey}": ${ingId} targets "${backendSvc}" while ${prev.ingressId} targets "${prev.backend}".`,
              docsUrl: 'https://kubernetes.io/docs/concepts/services-networking/ingress/',
            });
          } else {
            seenIngressRoutes.set(routeKey, { ingressId: ingId, backend: backendSvc });
          }
        }
      }
    }
  }

  for (const w of [...workloads, ...resources.filter((r) => r.kind === 'Pod')]) {
    const ns = w.metadata?.namespace || 'default';
    const wName = w.metadata?.name || 'unnamed';
    const wId = `${w.kind}/${ns}/${wName}`;
    const podSpec =
      w.kind === 'Pod'
        ? (w.spec as { volumes?: unknown[] } | undefined)
        : ((w.spec?.template as { spec?: { volumes?: unknown[] } } | undefined)?.spec);
    if (!podSpec) continue;

    for (const v of (podSpec.volumes || []) as Array<{
      configMap?: { name?: string };
      secret?: { secretName?: string };
      persistentVolumeClaim?: { claimName?: string };
    }>) {
      if (v.configMap?.name) {
        if (!configMaps.has(`${ns}/${v.configMap.name}`)) {
          issues.push({
            id: `cross-cm-vol-${ns}-${wName}-${v.configMap.name}`,
            analyzer: 'configMapAnalyzer',
            severity: 'error',
            resourceId: wId,
            kind: w.kind,
            namespace: ns,
            rawError: `${w.kind} ${wName} mounts missing ConfigMap "${v.configMap.name}" in namespace ${ns}.`,
            docsUrl: 'https://kubernetes.io/docs/concepts/configuration/configmap/',
          });
        } else {
          edges.push({ from: wId, to: `ConfigMap/${ns}/${v.configMap.name}`, relation: 'mounts' });
        }
      }
      if (v.secret?.secretName && !secrets.has(`${ns}/${v.secret.secretName}`)) {
        issues.push({
          id: `cross-sec-vol-${ns}-${wName}-${v.secret.secretName}`,
          analyzer: 'podAnalyzer',
          severity: 'error',
          resourceId: wId,
          kind: w.kind,
          namespace: ns,
          rawError: `${w.kind} ${wName} mounts missing Secret "${v.secret.secretName}" in namespace ${ns}.`,
          docsUrl: 'https://kubernetes.io/docs/concepts/configuration/secret/',
        });
      }
      if (v.persistentVolumeClaim?.claimName) {
        edges.push({
          from: wId,
          to: `PersistentVolumeClaim/${ns}/${v.persistentVolumeClaim.claimName}`,
          relation: 'claims',
        });
      }
    }
  }

  if (storageClasses.size > 0) {
    for (const pvc of resources.filter((r) => r.kind === 'PersistentVolumeClaim')) {
      const ns = pvc.metadata?.namespace || 'default';
      const name = pvc.metadata?.name || 'unnamed';
      const sc = pvc.spec?.storageClassName as string | undefined;
      if (sc && !storageClasses.has(sc)) {
        issues.push({
          id: `cross-pvc-sc-${ns}-${name}`,
          analyzer: 'pvcAnalyzer',
          severity: 'error',
          resourceId: `PersistentVolumeClaim/${ns}/${name}`,
          kind: 'PersistentVolumeClaim',
          namespace: ns,
          rawError: `PVC ${name} references unknown StorageClass "${sc}".`,
          docsUrl: 'https://kubernetes.io/docs/concepts/storage/persistent-volumes/',
        });
      }
    }
  }

  const issueMap = new Map<string, 'warning' | 'error'>();
  for (const iss of issues) {
    const prev = issueMap.get(iss.resourceId);
    if (iss.severity === 'error' || iss.severity === 'critical') issueMap.set(iss.resourceId, 'error');
    else if (!prev) issueMap.set(iss.resourceId, 'warning');
  }
  for (const n of nodes) n.status = issueMap.get(n.id) || 'healthy';

  return { nodes, edges, crossManifestIssues: issues };
}
