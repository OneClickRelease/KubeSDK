import fs from 'fs';
import path from 'path';
import { DiagnosticScanPayload } from '../../src/types/analyzer';

export interface StoredReportMeta {
  reportId: string;
  version: number;
  clusterName: string;
  timestamp: string;
  overallScore?: number;
  overallRating?: string;
  gateColor?: string;
  qualityGate?: string;
  findingsCount: number;
  ignoredCount: number;
}

export interface StoredReportRecord {
  meta: StoredReportMeta;
  ignoredFindingIds: string[];
  scan: DiagnosticScanPayload;
}

export interface ReportComparison {
  base: StoredReportMeta;
  target: StoredReportMeta;
  scoreDelta: number;
  resolvedFindings: Array<{ id: string; resourceId: string; analyzer: string; rawError: string }>;
  newFindings: Array<{ id: string; resourceId: string; analyzer: string; rawError: string }>;
  unchangedCount: number;
}

export class ReportStore {
  private readonly dir: string;

  constructor(baseDir: string = path.join(process.cwd(), '.kubesdk', 'reports')) {
    this.dir = baseDir;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  private filePath(reportId: string): string {
    const safe = reportId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `${safe}.json`);
  }

  list(clusterName?: string): StoredReportMeta[] {
    this.ensureDir();
    const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    const metas: StoredReportMeta[] = [];
    for (const f of files) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')) as StoredReportRecord;
        if (!clusterName || rec.meta.clusterName === clusterName) {
          metas.push(rec.meta);
        }
      } catch {
        // skip corrupted file
      }
    }
    return metas.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  saveScan(scan: DiagnosticScanPayload): StoredReportRecord {
    this.ensureDir();
    const existingForCluster = this.list(scan.clusterName);
    const maxVersion = existingForCluster.reduce((m, r) => Math.max(m, r.version), 0);
    const version = maxVersion + 1;

    const record: StoredReportRecord = {
      meta: {
        reportId: scan.scanId,
        version,
        clusterName: scan.clusterName,
        timestamp: scan.timestamp,
        overallScore: scan.maturityReport?.overallScore,
        overallRating: scan.maturityReport?.overallRating,
        gateColor: scan.maturityReport?.gateColor,
        qualityGate: scan.maturityReport?.qualityGate,
        findingsCount: scan.findings.length,
        ignoredCount: 0,
      },
      ignoredFindingIds: [],
      scan,
    };

    fs.writeFileSync(this.filePath(scan.scanId), JSON.stringify(record, null, 2), { mode: 0o600 });
    return record;
  }

  get(reportId: string): StoredReportRecord | null {
    const file = this.filePath(reportId);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as StoredReportRecord;
    } catch {
      return null;
    }
  }

  delete(reportId: string): boolean {
    const file = this.filePath(reportId);
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }

  setFindingIgnored(reportId: string, findingId: string, ignored: boolean): StoredReportRecord | null {
    const record = this.get(reportId);
    if (!record) return null;

    const set = new Set(record.ignoredFindingIds || []);
    if (ignored) set.add(findingId);
    else set.delete(findingId);

    record.ignoredFindingIds = Array.from(set);
    record.meta.ignoredCount = record.ignoredFindingIds.length;
    fs.writeFileSync(this.filePath(reportId), JSON.stringify(record, null, 2), { mode: 0o600 });
    return record;
  }

  compare(baseId: string, targetId: string): ReportComparison | null {
    const baseRec = this.get(baseId);
    const targetRec = this.get(targetId);
    if (!baseRec || !targetRec) return null;

    const baseKey = (f: { resourceId: string; analyzer: string; rawError: string }) =>
      `${f.analyzer}::${f.resourceId}::${f.rawError}`;

    const baseMap = new Map(baseRec.scan.findings.map((f) => [baseKey(f), f]));
    const targetMap = new Map(targetRec.scan.findings.map((f) => [baseKey(f), f]));

    const resolvedFindings: ReportComparison['resolvedFindings'] = [];
    const newFindings: ReportComparison['newFindings'] = [];
    let unchangedCount = 0;

    for (const [k, f] of baseMap.entries()) {
      if (!targetMap.has(k)) {
        resolvedFindings.push({
          id: f.id,
          resourceId: f.resourceId,
          analyzer: f.analyzer,
          rawError: f.rawError,
        });
      } else {
        unchangedCount += 1;
      }
    }

    for (const [k, f] of targetMap.entries()) {
      if (!baseMap.has(k)) {
        newFindings.push({
          id: f.id,
          resourceId: f.resourceId,
          analyzer: f.analyzer,
          rawError: f.rawError,
        });
      }
    }

    const scoreDelta =
      (targetRec.meta.overallScore ?? 0) - (baseRec.meta.overallScore ?? 0);

    return {
      base: baseRec.meta,
      target: targetRec.meta,
      scoreDelta,
      resolvedFindings,
      newFindings,
      unchangedCount,
    };
  }
}

export const defaultReportStore = new ReportStore();
