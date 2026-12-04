import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  validateNoCodeGraph,
  compileWorkflowToK8sYaml,
  NoCodeAppStore,
  NOCODE_CONNECTORS,
} from '../nocodeEngine';

describe('KubeNoCode Workflow Engine & App Store', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubenocode-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates acyclic type-compatible DAG and compiles to KttmApp YAML', () => {
    const def = {
      name: 'ledger-etl',
      nodes: [
        { id: 'n1', name: 'S3', type: 'connector/s3', outputType: 'records' },
        { id: 'n2', name: 'Python', type: 'script/python', inputType: 'records', outputType: 'records' },
      ],
      edges: [{ source: 'n1', target: 'n2' }],
    };

    expect(validateNoCodeGraph(def).valid).toBe(true);
    const yamlOut = compileWorkflowToK8sYaml(def);
    expect(yamlOut).toContain('kind: KttmApp');
    expect(yamlOut).toContain('name: ledger-etl');
  });

  it('rejects cyclic graphs, type mismatches, and unknown edge nodes', () => {
    const cycleRes = validateNoCodeGraph({
      name: 'cyclic',
      nodes: [
        { id: 'a', name: 'A', type: 'logic/fanout' },
        { id: 'b', name: 'B', type: 'logic/barrier' },
      ],
      edges: [
        { source: 'a', target: 'b' },
        { source: 'b', target: 'a' },
      ],
    });
    expect(cycleRes.valid).toBe(false);
    expect(cycleRes.error).toContain('cycle');

    const mismatchRes = validateNoCodeGraph({
      name: 'mismatch',
      nodes: [
        { id: 'a', name: 'Kafka', type: 'connector/kafka', outputType: 'events' },
        { id: 'b', name: 'PG', type: 'connector/postgres', inputType: 'records' },
      ],
      edges: [{ source: 'a', target: 'b' }],
    });
    expect(mismatchRes.valid).toBe(false);
    expect(mismatchRes.error).toContain('outputs "events"');

    const unknownRes = validateNoCodeGraph({
      name: 'unknown',
      nodes: [{ id: 'a', name: 'A', type: 'connector/s3' }],
      edges: [{ source: 'a', target: 'missing' }],
    });
    expect(unknownRes.valid).toBe(false);
    expect(unknownRes.error).toContain('unknown node');
  });

  it('persists, lists, retrieves, and deletes KubeNoCode apps', () => {
    const store = new NoCodeAppStore(tmpDir);
    store.syncApp('orders-flow', {
      nodes: [{ id: 's1', name: 'Webhook', type: 'trigger/webhook' }],
      edges: [],
    });

    expect(store.listApps()).toEqual(['orders-flow']);
    const loaded = store.getApp('orders-flow');
    expect(loaded.nodes).toHaveLength(1);
    expect(loaded.nodes[0].id).toBe('s1');

    store.deleteApp('orders-flow');
    expect(store.listApps()).toEqual([]);
  });

  it('exposes all 20 KubeNoCode connectors', () => {
    expect(NOCODE_CONNECTORS).toHaveLength(20);
  });
});
