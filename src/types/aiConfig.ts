import { z } from 'zod';

export const AIProviderTypeSchema = z.enum([
  'openai',
  'azure-openai',
  'gemini',
  'vertex-ai',
  'cohere',
  'bedrock',
  'bedrock-converse',
  'sagemaker',
  'watsonx',
  'litellm',
  'gpt2giga',
  'ollama',
  'localai',
  'custom-rest',
]);

export type AIProviderType = z.infer<typeof AIProviderTypeSchema>;

export const AIBackendDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  provider: AIProviderTypeSchema,
  model: z.string().min(1),
  endpoint: z.string().optional(),
  region: z.string().optional(),
  projectId: z.string().optional(),
  location: z.string().optional(),
  inferenceProfileId: z.string().optional(),
  customHeaders: z.record(z.string(), z.string()).optional(),
  vaultSecretRef: z.string().optional(),
  isLocalDmz: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export type AIBackendDefinition = z.infer<typeof AIBackendDefinitionSchema>;

export const DEFAULT_MASKED_ANALYZERS = [
  'StatefulSet',
  'Service',
  'PodDisruptionBudget',
  'Node',
  'NetworkPolicy',
  'Ingress',
  'HPA',
  'Deployment',
  'CronJob',
] as const;

export const DEFAULT_UNMASKED_ANALYZERS = [
  'ReplicaSet',
  'PersistentVolumeClaim',
  'Pod',
  'Log',
  'Events',
] as const;

export const AnonymizationConfigSchema = z.object({
  enabled: z.boolean().default(true),
  requireLocalForProduction: z.boolean().default(false),
  maskedAnalyzers: z.array(z.string()).default([...DEFAULT_MASKED_ANALYZERS]),
});

export type AnonymizationConfig = z.infer<typeof AnonymizationConfigSchema>;

export const MCPModeSchema = z.enum(['stdio', 'http', 'full']);
export type MCPMode = z.infer<typeof MCPModeSchema>;

export const MCPConfigSchema = z.object({
  enabled: z.boolean().default(false),
  mode: MCPModeSchema.default('http'),
  httpPort: z.number().int().min(1).max(65535).default(8089),
  grpcPort: z.number().int().min(1).max(65535).default(8080),
  metricsPort: z.number().int().min(1).max(65535).default(8081),
});

export type MCPConfig = z.infer<typeof MCPConfigSchema>;

export const RemoteCacheProviderSchema = z.enum(['s3', 'azure-blob', 'gcs']);
export type RemoteCacheProvider = z.infer<typeof RemoteCacheProviderSchema>;

export const RemoteCacheConfigSchema = z.object({
  enabled: z.boolean().default(false),
  provider: RemoteCacheProviderSchema.default('s3'),
  bucketOrContainer: z.string().default(''),
  region: z.string().optional(),
  endpoint: z.string().optional(),
  projectId: z.string().optional(),
  storageAccount: z.string().optional(),
  useTls: z.boolean().default(true),
});

export type RemoteCacheConfig = z.infer<typeof RemoteCacheConfigSchema>;

export const CustomAnalyzerDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  endpoint: z.string().min(1),
  enabled: z.boolean().default(true),
  description: z.string().optional(),
});

export type CustomAnalyzerDefinition = z.infer<typeof CustomAnalyzerDefinitionSchema>;

export const AIConfigurationSchema = z.object({
  activeBackendId: z.string().nullable().default(null),
  backends: z.array(AIBackendDefinitionSchema).default([]),
  anonymization: AnonymizationConfigSchema.default({
    enabled: true,
    requireLocalForProduction: false,
    maskedAnalyzers: [...DEFAULT_MASKED_ANALYZERS],
  }),
  mcp: MCPConfigSchema.default({
    enabled: false,
    mode: 'http',
    httpPort: 8089,
    grpcPort: 8080,
    metricsPort: 8081,
  }),
  remoteCache: RemoteCacheConfigSchema.default({
    enabled: false,
    provider: 's3',
    bucketOrContainer: '',
    useTls: true,
  }),
  customAnalyzers: z.array(CustomAnalyzerDefinitionSchema).default([]),
});

export type AIConfiguration = z.infer<typeof AIConfigurationSchema>;

export const DEFAULT_AI_CONFIGURATION: AIConfiguration = {
  activeBackendId: 'default-ollama',
  backends: [
    {
      id: 'default-ollama',
      name: 'Local Ollama (DMZ)',
      provider: 'ollama',
      model: 'llama3.2',
      endpoint: 'http://localhost:11434',
      isLocalDmz: true,
      enabled: true,
    },
  ],
  anonymization: {
    enabled: true,
    requireLocalForProduction: false,
    maskedAnalyzers: [...DEFAULT_MASKED_ANALYZERS],
  },
  mcp: {
    enabled: false,
    mode: 'http',
    httpPort: 8089,
    grpcPort: 8080,
    metricsPort: 8081,
  },
  remoteCache: {
    enabled: false,
    provider: 's3',
    bucketOrContainer: '',
    useTls: true,
  },
  customAnalyzers: [],
};

