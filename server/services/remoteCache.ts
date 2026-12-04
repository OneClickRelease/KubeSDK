import fs from 'fs';
import path from 'path';
import { RemoteCacheConfig } from '../../src/types/aiConfig';

export interface CacheEntryMeta {
  key: string;
  provider: string;
  bucketOrContainer: string;
  createdAt: string;
  sizeBytes: number;
}

export class RemoteCacheManager {
  private readonly dir: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk', 'cache')) {
    this.dir = storeDir;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  put(key: string, value: unknown, config: RemoteCacheConfig): CacheEntryMeta {
    this.ensureDir();
    const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const serialized = JSON.stringify(value);
    fs.writeFileSync(path.join(this.dir, `${safeKey}.json`), serialized, 'utf8');
    return {
      key: safeKey,
      provider: config.provider,
      bucketOrContainer: config.bucketOrContainer || 'default',
      createdAt: new Date().toISOString(),
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
    };
  }

  get<T = unknown>(key: string): T | null {
    const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const file = path.join(this.dir, `${safeKey}.json`);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  listKeys(): string[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''));
  }

  purgeKey(key: string): boolean {
    const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const file = path.join(this.dir, `${safeKey}.json`);
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }

  purgeAll(): number {
    const keys = this.listKeys();
    for (const k of keys) this.purgeKey(k);
    return keys.length;
  }
}

export const defaultRemoteCache = new RemoteCacheManager();
