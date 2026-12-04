import fs from 'fs';
import path from 'path';
import {
  AIConfiguration,
  AIConfigurationSchema,
  DEFAULT_AI_CONFIGURATION,
} from '../../src/types/aiConfig';

export class AIConfigStore {
  private readonly filePath: string;

  constructor(storeDir: string = path.join(process.cwd(), '.kubesdk')) {
    this.filePath = path.join(storeDir, 'ai-config.json');
  }

  load(): AIConfiguration {
    if (!fs.existsSync(this.filePath)) {
      return structuredClone(DEFAULT_AI_CONFIGURATION);
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return AIConfigurationSchema.parse(raw);
    } catch {
      return structuredClone(DEFAULT_AI_CONFIGURATION);
    }
  }

  save(config: AIConfiguration): AIConfiguration {
    const validated = AIConfigurationSchema.parse(config);
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.filePath, JSON.stringify(validated, null, 2), { mode: 0o600 });
    return validated;
  }
}

export const defaultConfigStore = new AIConfigStore();
