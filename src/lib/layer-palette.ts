export interface LayerStyle {
  gradient: string;
  bg: string;
  border: string;
  leftBorder: string;
  bgGradient: string;
  text: string;
  badge: string;
}

const PALETTE: Record<string, LayerStyle> = {
  storage: {
    gradient: 'from-amber-500 to-orange-600',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    leftBorder: 'border-l-4 border-l-amber-500',
    bgGradient: 'bg-gradient-to-r from-amber-500/5 to-white',
    text: 'text-amber-700',
    badge: 'bg-amber-100 text-amber-700',
  },
  workload: {
    gradient: 'from-blue-500 to-indigo-600',
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    leftBorder: 'border-l-4 border-l-blue-500',
    bgGradient: 'bg-gradient-to-r from-blue-500/5 to-white',
    text: 'text-blue-700',
    badge: 'bg-blue-100 text-blue-700',
  },
  pod: {
    gradient: 'from-emerald-500 to-teal-600',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    leftBorder: 'border-l-4 border-l-emerald-500',
    bgGradient: 'bg-gradient-to-r from-emerald-500/5 to-white',
    text: 'text-emerald-700',
    badge: 'bg-emerald-100 text-emerald-700',
  },
  edge: {
    gradient: 'from-purple-500 to-violet-600',
    bg: 'bg-purple-50',
    border: 'border-purple-200',
    leftBorder: 'border-l-4 border-l-purple-500',
    bgGradient: 'bg-gradient-to-r from-purple-500/5 to-white',
    text: 'text-purple-700',
    badge: 'bg-purple-100 text-purple-700',
  },
  service: {
    gradient: 'from-sky-500 to-cyan-600',
    bg: 'bg-sky-50',
    border: 'border-sky-200',
    leftBorder: 'border-l-4 border-l-sky-500',
    bgGradient: 'bg-gradient-to-r from-sky-500/5 to-white',
    text: 'text-sky-700',
    badge: 'bg-sky-100 text-sky-700',
  },
  sink: {
    gradient: 'from-pink-500 to-rose-600',
    bg: 'bg-pink-50',
    border: 'border-pink-200',
    leftBorder: 'border-l-4 border-l-pink-500',
    bgGradient: 'bg-gradient-to-r from-pink-500/5 to-white',
    text: 'text-pink-700',
    badge: 'bg-pink-100 text-pink-700',
  },
  config: {
    gradient: 'from-violet-500 to-purple-700',
    bg: 'bg-violet-50',
    border: 'border-violet-200',
    leftBorder: 'border-l-4 border-l-violet-500',
    bgGradient: 'bg-gradient-to-r from-violet-500/5 to-white',
    text: 'text-violet-700',
    badge: 'bg-violet-100 text-violet-700',
  },
  security: {
    gradient: 'from-red-500 to-rose-700',
    bg: 'bg-red-50',
    border: 'border-red-200',
    leftBorder: 'border-l-4 border-l-red-500',
    bgGradient: 'bg-gradient-to-r from-red-500/5 to-white',
    text: 'text-red-700',
    badge: 'bg-red-100 text-red-700',
  },
};

export function getLayerStyle(key: string): LayerStyle {
  const k = key.toLowerCase();
  if (k === 'storage' || k === 'pvc' || k === 'storageclass') return PALETTE.storage;
  if (k === 'database' || k === 'pod' || k === 'node') return PALETTE.pod;
  if (k === 'messaging' || k === 'edge' || k === 'ingress') return PALETTE.edge;
  if (k === 'trigger' || k === 'service' || k === 'applications') return PALETTE.service;
  if (k === 'sink' || k === 'data') return PALETTE.sink;
  if (k === 'script' || k === 'config' || k === 'ai-ml') return PALETTE.config;
  if (k === 'security' || k === 'error') return PALETTE.security;
  return PALETTE.workload;
}
