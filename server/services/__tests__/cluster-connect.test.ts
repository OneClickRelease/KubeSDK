import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import kubeviewRouter from '../../routes/kubeview';
import { ReportStore } from '../reportStore';
import {
  parseKubeconfigYaml,
  discoverLocalKubeconfig,
  resolveResourceApiPath,
} from '../kubeClient';

describe('Headlamp-style Vendor-Agnostic Cluster Onboarding', () => {
  let tmpDir: string;
  let prevKubeconfig: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubesdk-kubeconfig-'));
    prevKubeconfig = process.env.KUBECONFIG;
  });

  afterEach(() => {
    if (prevKubeconfig === undefined) delete process.env.KUBECONFIG;
    else process.env.KUBECONFIG = prevKubeconfig;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects mTLS, exec/OIDC, and bearer-token auth methods in kubeconfig', () => {
    const kc = `
apiVersion: v1
kind: Config
clusters:
  - name: kind-local
    cluster:
      server: https://127.0.0.1:6443
  - name: eks-prod
    cluster:
      server: https://eks.us-east-1.amazonaws.com
contexts:
  - name: kind-local
    context:
      cluster: kind-local
      user: kind-admin
  - name: eks-prod
    context:
      cluster: eks-prod
      user: aws-oidc
users:
  - name: kind-admin
    user:
      client-certificate-data: LS0t
      client-key-data: LS0t
  - name: aws-oidc
    user:
      exec:
        command: aws
`;

    const contexts = parseKubeconfigYaml(kc, false);
    expect(contexts).toHaveLength(2);
    expect(contexts[0].authMethod).toBe('mtls');
    expect(contexts[0].environment).toBe('local');
    expect(contexts[1].authMethod).toBe('exec-oidc');
    expect(contexts[1].environment).toBe('staging');
  });

  it('discovers contexts from $KUBECONFIG without mutating registry', () => {
    const kcPath = path.join(tmpDir, 'config');
    fs.writeFileSync(
      kcPath,
      `
apiVersion: v1
kind: Config
clusters:
  - name: k3d-dev
    cluster:
      server: https://0.0.0.0:6443
contexts:
  - name: k3d-dev
    context:
      cluster: k3d-dev
      user: k3d-user
users:
  - name: k3d-user
    user:
      token: k3d-token
`
    );
    process.env.KUBECONFIG = kcPath;

    const result = discoverLocalKubeconfig();
    expect(result.pathsChecked).toEqual([kcPath]);
    expect(result.contexts).toHaveLength(1);
    expect(result.contexts[0].name).toBe('k3d-dev');
    expect(result.contexts[0].authMethod).toBe('token');
    expect(result.contexts[0].environment).toBe('local');
  });

  it('resolves Kubernetes API paths for core and grouped CRUD resources', () => {
    expect(resolveResourceApiPath('Namespace')).toBe('/api/v1/namespaces');
    expect(resolveResourceApiPath('Namespace', undefined, 'payments')).toBe('/api/v1/namespaces/payments');
    expect(resolveResourceApiPath('Node', undefined, 'worker-1')).toBe('/api/v1/nodes/worker-1');
    expect(resolveResourceApiPath('Pod', 'prod', 'api-0')).toBe('/api/v1/namespaces/prod/pods/api-0');
    expect(resolveResourceApiPath('Deployment', 'prod', 'web')).toBe('/apis/apps/v1/namespaces/prod/deployments/web');
    expect(resolveResourceApiPath('Ingress', 'prod', 'web-ing')).toBe('/apis/networking.k8s.io/v1/namespaces/prod/ingresses/web-ing');
    expect(() => resolveResourceApiPath('UnknownKind')).toThrow(/Unsupported Kubernetes resource kind/);
  });

  it('rejects cluster fix application without explicit user approval (approved: true)', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', kubeviewRouter);

    const res = await request(app)
      .post('/api/kubeview/clusters/any-cluster/apply-fix')
      .send({
        kind: 'Deployment',
        namespace: 'default',
        name: 'web',
        patchYaml: 'spec:\n  replicas: 2\n',
        approved: false,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Explicit user approval');
  });

  it('stores, versions, ignores findings, compares, and deletes scan reports', () => {
    const store = new ReportStore(path.join(tmpDir, 'reports'));

    const v1 = store.saveScan({
      scanId: 'scan-1',
      clusterName: 'k3d-dev',
      timestamp: '2026-12-08T10:00:00Z',
      namespaceFilter: [],
      resourceFilter: [],
      totalDurationMs: 120,
      analyzerStats: [],
      findings: [
        {
          id: 'f1',
          analyzer: 'podAnalyzer',
          severity: 'error',
          resourceId: 'Pod/default/api-0',
          kind: 'Pod',
          namespace: 'default',
          rawError: 'CrashLoopBackOff',
        },
        {
          id: 'f2',
          analyzer: 'serviceAnalyzer',
          severity: 'error',
          resourceId: 'Service/default/api-svc',
          kind: 'Service',
          namespace: 'default',
          rawError: 'Selector mismatch',
        },
      ],
      maturityReport: {
        overallScore: 60,
        overallRating: 'C',
        maturityLevel: 'Level 3: Defined',
        qualityGate: 'FAILED',
        gateColor: 'RED',
        categoryRatings: {},
        ruleResults: [],
        improvementProposals: [],
      },
    });

    expect(v1.meta.version).toBe(1);

    const v2 = store.saveScan({
      scanId: 'scan-2',
      clusterName: 'k3d-dev',
      timestamp: '2026-12-08T11:00:00Z',
      namespaceFilter: [],
      resourceFilter: [],
      totalDurationMs: 95,
      analyzerStats: [],
      findings: [
        {
          id: 'f2-new',
          analyzer: 'serviceAnalyzer',
          severity: 'error',
          resourceId: 'Service/default/api-svc',
          kind: 'Service',
          namespace: 'default',
          rawError: 'Selector mismatch',
        },
      ],
      maturityReport: {
        overallScore: 90,
        overallRating: 'A',
        maturityLevel: 'Level 5: Optimized',
        qualityGate: 'PASSED',
        gateColor: 'GREEN',
        categoryRatings: {},
        ruleResults: [],
        improvementProposals: [],
      },
    });

    expect(v2.meta.version).toBe(2);
    expect(store.list('k3d-dev')).toHaveLength(2);

    const ignoredRec = store.setFindingIgnored('scan-1', 'f1', true);
    expect(ignoredRec?.meta.ignoredCount).toBe(1);

    const cmp = store.compare('scan-1', 'scan-2');
    expect(cmp?.scoreDelta).toBe(30);
    expect(cmp?.resolvedFindings).toHaveLength(1);
    expect(cmp?.resolvedFindings[0].resourceId).toBe('Pod/default/api-0');
    expect(cmp?.unchangedCount).toBe(1);

    expect(store.delete('scan-1')).toBe(true);
    expect(store.list('k3d-dev')).toHaveLength(1);
  });
});
