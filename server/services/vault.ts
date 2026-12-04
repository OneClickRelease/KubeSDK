import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

interface EncryptedEntry {
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

type VaultStore = Record<string, EncryptedEntry>;

const ALGORITHM = 'aes-256-gcm';

export class EncryptedVault {
  private readonly storeDir: string;
  private readonly storePath: string;
  private readonly keyPath: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk')) {
    this.storeDir = storeDir;
    this.storePath = path.join(storeDir, 'vault.enc.json');
    this.keyPath = path.join(storeDir, 'vault.key');
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.storeDir)) {
      fs.mkdirSync(this.storeDir, { recursive: true, mode: 0o700 });
    }
  }

  private getMasterKey(): Buffer {
    const envKey = process.env.KUBESDK_VAULT_KEY;
    if (envKey) {
      return crypto.createHash('sha256').update(envKey).digest();
    }
    this.ensureDir();
    if (fs.existsSync(this.keyPath)) {
      const hex = fs.readFileSync(this.keyPath, 'utf8').trim();
      return Buffer.from(hex, 'hex');
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, key.toString('hex'), { mode: 0o600 });
    return key;
  }

  private readStore(): VaultStore {
    if (!fs.existsSync(this.storePath)) return {};
    try {
      return JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as VaultStore;
    } catch {
      return {};
    }
  }

  private writeStore(store: VaultStore): void {
    this.ensureDir();
    fs.writeFileSync(this.storePath, JSON.stringify(store, null, 2), { mode: 0o600 });
  }

  /** Encrypts and stores a secret under `ref` using AES-256-GCM. */
  setSecret(ref: string, plaintext: string): void {
    const key = this.getMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const store = this.readStore();
    store[ref] = {
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      ciphertext: encrypted.toString('hex'),
      updatedAt: new Date().toISOString(),
    };
    this.writeStore(store);
  }

  /** Decrypts and returns a secret for `ref`, or null if absent. */
  getSecret(ref: string): string | null {
    const store = this.readStore();
    const entry = store[ref];
    if (!entry) return null;

    const key = this.getMasterKey();
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(entry.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(entry.authTag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  hasSecret(ref: string): boolean {
    return Boolean(this.readStore()[ref]);
  }

  deleteSecret(ref: string): boolean {
    const store = this.readStore();
    if (!store[ref]) return false;
    delete store[ref];
    this.writeStore(store);
    return true;
  }

  listSecretRefs(): string[] {
    return Object.keys(this.readStore());
  }
}

export const defaultVault = new EncryptedVault();
