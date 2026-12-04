import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface AuditEntry {
  seq: number;
  timestamp: string;
  action: string;
  details: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

/**
 * Append-only, SHA-256 hash-chained local audit log aligned with SOC 2 Type 1 controls.
 */
export class TamperEvidentAuditLog {
  private readonly filePath: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk')) {
    this.filePath = path.join(storeDir, 'audit.jsonl');
  }

  private readAll(): AuditEntry[] {
    if (!fs.existsSync(this.filePath)) return [];
    return fs
      .readFileSync(this.filePath, 'utf8')
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as AuditEntry);
  }

  private computeHash(
    seq: number,
    timestamp: string,
    action: string,
    details: Record<string, unknown>,
    prevHash: string
  ): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify({ seq, timestamp, action, details, prevHash }))
      .digest('hex');
  }

  record(action: string, details: Record<string, unknown>): AuditEntry {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    const existing = this.readAll();
    const last = existing[existing.length - 1];
    const seq = last ? last.seq + 1 : 1;
    const prevHash = last ? last.hash : '0'.repeat(64);
    const timestamp = new Date().toISOString();
    const hash = this.computeHash(seq, timestamp, action, details, prevHash);

    const entry: AuditEntry = { seq, timestamp, action, details, prevHash, hash };
    fs.appendFileSync(this.filePath, JSON.stringify(entry) + '\n', { mode: 0o600 });
    return entry;
  }

  list(limit = 100): AuditEntry[] {
    return this.readAll().slice(-limit);
  }

  verifyChain(): { valid: boolean; brokenAtSeq?: number } {
    const entries = this.readAll();
    let expectedPrev = '0'.repeat(64);
    for (const e of entries) {
      if (e.prevHash !== expectedPrev) return { valid: false, brokenAtSeq: e.seq };
      const recomputed = this.computeHash(e.seq, e.timestamp, e.action, e.details, e.prevHash);
      if (recomputed !== e.hash) return { valid: false, brokenAtSeq: e.seq };
      expectedPrev = e.hash;
    }
    return { valid: true };
  }
}

export const defaultAuditLog = new TamperEvidentAuditLog();
