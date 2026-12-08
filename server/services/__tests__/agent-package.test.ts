import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import AdmZip from 'adm-zip';
import express from 'express';
import request from 'supertest';
import {
  AgentPackageStore,
  DEFAULT_AGENT_PACKAGE,
  DEFAULT_AGENT_RULES,
  renderAgentContextMarkdown,
  buildMarkdownIndex,
  searchIndexedMarkdown,
} from '../agentPackage';
import { assessClusterMaturity } from '../maturityScorer';
import { discoverProviderModels, estimateModelCost } from '../aiProviders';
import { DEFAULT_AI_CONFIGURATION } from '../../../src/types/aiConfig';
import aiConfigRouter from '../../routes/aiConfig';

describe('Verified-Only AI Backends & Agent Package Builder', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kubesdk-agentpkg-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('saves AgentPackage, renders AGENT_CONTEXT.md, and builds zip with .md files', () => {
    const store = new AgentPackageStore(tmpDir);
    const saved = store.save({
      ...DEFAULT_AGENT_PACKAGE,
      name: 'sre-prod-agent',
      principles: ['Always dry-run mutations'],
      guidelines: ['Verify selector labels before deploy'],
      markdownFiles: [
        { filename: 'RUNBOOK.md', title: 'SRE Runbook', content: '# Runbook\nCheck pods.' },
      ],
    });

    const contextMd = renderAgentContextMarkdown(saved, DEFAULT_AI_CONFIGURATION);
    expect(contextMd).toContain('# Agent Context: sre-prod-agent');
    expect(contextMd).toContain('Always dry-run mutations');
    expect(contextMd).toContain('`RUNBOOK.md`');

    const zipBuf = store.buildZipBuffer(saved, DEFAULT_AI_CONFIGURATION);
    const zip = new AdmZip(zipBuf);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain('AGENT_CONTEXT.md');
    expect(names).toContain('INDEX.md');
    expect(names).toContain('agent.json');
    expect(names).toContain('RUNBOOK.md');

    const mdIdx = buildMarkdownIndex(saved);
    expect(mdIdx).toHaveLength(1);
    expect(mdIdx[0].filename).toBe('RUNBOOK.md');
    expect(mdIdx[0].headings).toEqual(['Runbook']);
    expect(mdIdx[0].wordCount).toBe(4);
    expect(mdIdx[0].sha256).toHaveLength(12);
  });

  it('discovers provider models with estimated cost tiers', async () => {
    const freeLocal = estimateModelCost('ollama', 'llama3.2', true);
    expect(freeLocal.tier).toBe('free-local');
    expect(freeLocal.estimatedCost).toContain('$0.00');

    const economy = estimateModelCost('openai', 'gpt-4o-mini', false);
    expect(economy.tier).toBe('economy');

    const res = await discoverProviderModels('openai', 'http://127.0.0.1:59999/v1', null, false);
    expect(res.models.length).toBeGreaterThan(0);
    expect(res.models[0].estimatedCost).toBeTruthy();
  });

  it('searches indexed .md files and serves POST /api/ai-config/agent-chat with citations', async () => {
    const matches = searchIndexedMarkdown(DEFAULT_AGENT_PACKAGE, 'Pod Security Standards PKI');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].filename).toBe('PRINCIPLES.md');

    const app = express();
    app.use(express.json());
    app.use('/api', aiConfigRouter);

    const res = await request(app)
      .post('/api/ai-config/agent-chat')
      .send({ message: 'What are the S0 Critical gates and kube-bench?' });

    expect(res.status).toBe(200);
    expect(res.body.reply).toBeTruthy();
    expect(Array.isArray(res.body.citedFiles)).toBe(true);
    expect(res.body.citedFiles.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.markdownIndex)).toBe(true);
  }, 15000);

  it('rejects unverified AI backend additions on POST /api/ai-config/backends/verified', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiConfigRouter);

    const res = await request(app)
      .post('/api/ai-config/backends/verified')
      .send({
        backend: {
          id: 'untested-openai',
          name: 'Untested OpenAI',
          provider: 'openai',
          model: 'gpt-4o',
          endpoint: 'http://127.0.0.1:59999/v1',
          isLocalDmz: false,
          enabled: true,
        },
        apiKey: 'sk-invalid-test',
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Connection test failed');
  });

  it('assesses cluster maturity with S0/S1 GREEN/AMBER/RED gates and excludes skipped N/A rules', () => {
    expect(DEFAULT_AGENT_PACKAGE.markdownFiles[0].content).toContain('S0 - Critical');
    expect(DEFAULT_AGENT_PACKAGE.markdownFiles[1].content).toContain('CNCF Component-Specific Review');

    const compliantDeployment = {
      kind: 'Deployment',
      metadata: { name: 'api', namespace: 'prod' },
      spec: {
        replicas: 2,
        template: {
          spec: {
            securityContext: { runAsNonRoot: true },
            containers: [
              {
                name: 'api',
                image: 'ghcr.io/acme/api:1.2.0',
                securityContext: { runAsNonRoot: true, allowPrivilegeEscalation: false },
                readinessProbe: { httpGet: { path: '/healthz', port: 8080 } },
                livenessProbe: { httpGet: { path: '/healthz', port: 8080 } },
                resources: { requests: { cpu: '100m' }, limits: { memory: '256Mi' } },
              },
            ],
          },
        },
      },
    };

    const healthyReport = assessClusterMaturity(
      DEFAULT_AGENT_RULES,
      [compliantDeployment],
      [],
      DEFAULT_AI_CONFIGURATION
    );

    expect(healthyReport.overallScore).toBe(100);
    expect(healthyReport.overallRating).toBe('A');
    expect(healthyReport.gateColor).toBe('GREEN');
    expect(healthyReport.qualityGate).toBe('PASSED');
    expect(healthyReport.improvementProposals).toHaveLength(0);

    // Privileged container triggers S0 failure -> forces RED / FAILED
    const privDeployment = {
      kind: 'Deployment',
      metadata: { name: 'priv-api', namespace: 'prod' },
      spec: {
        replicas: 2,
        template: {
          spec: {
            containers: [
              {
                name: 'api',
                image: 'ghcr.io/acme/api:latest',
                securityContext: { privileged: true },
              },
            ],
          },
        },
      },
    };

    const s0FailedReport = assessClusterMaturity(
      DEFAULT_AGENT_RULES,
      [privDeployment],
      [],
      DEFAULT_AI_CONFIGURATION
    );

    expect(s0FailedReport.gateColor).toBe('RED');
    expect(s0FailedReport.qualityGate).toBe('FAILED');
    expect(s0FailedReport.improvementProposals.some((p) => p.ruleId === 'S0-PRIV-02')).toBe(true);

    // Skipping S0-PRIV-02 and non-compliant S1 rules excludes them from denominator
    const withSkipped = DEFAULT_AGENT_RULES.map((r) =>
      ['S0-PRIV-02', 'S1-SEC-02', 'S1-IMG-03', 'S1-PRB-06', 'S1-RES-07'].includes(r.id)
        ? { ...r, skipped: true }
        : r
    );
    const skippedReport = assessClusterMaturity(
      withSkipped,
      [privDeployment],
      [],
      DEFAULT_AI_CONFIGURATION
    );
    expect(skippedReport.skippedCount).toBe(5);
    expect(skippedReport.overallScore).toBe(100);
    expect(skippedReport.gateColor).toBe('GREEN');
  });
});
