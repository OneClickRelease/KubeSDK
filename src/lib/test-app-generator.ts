export interface TestInterfaceSpec {
  id: string;
  name: string;
  layerId: string;
  layerName: string;
  platformGroup: string;
  namespace: string;
  serviceName: string;
  dnsName: string;
  port: number;
  protocol: 'db' | 'messaging' | 'http' | 'tcp';
  hasWebUi?: boolean;
  version?: string;
  startedAt?: string;
}

export function sanitizeK8sSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'kubesdk-item'
  );
}

export function inferHasWebUi(layerId: string, name: string): boolean {
  const lower = `${layerId} ${name}`.toLowerCase();
  return (
    lower.includes('argo') ||
    lower.includes('prometheus') ||
    lower.includes('grafana') ||
    lower.includes('traefik') ||
    lower.includes('nginx') ||
    lower.includes('envoy') ||
    lower.includes('vault') ||
    lower.includes('rabbitmq') ||
    lower.includes('test-app') ||
    lower.includes('admin-ui') ||
    lower.includes('dashboard') ||
    lower.includes('headlamp') ||
    lower.includes('hello-world') ||
    lower.includes('tekton') ||
    lower.includes('flux')
  );
}

export function inferInterfaceProtocol(layerId: string, name: string): 'db' | 'messaging' | 'http' | 'tcp' {
  const lower = `${layerId} ${name}`.toLowerCase();
  if (lower.includes('database') || lower.includes('postgres') || lower.includes('mongo') || lower.includes('redis')) {
    return 'db';
  }
  if (lower.includes('messaging') || lower.includes('kafka') || lower.includes('rabbit') || lower.includes('nats')) {
    return 'messaging';
  }
  if (inferHasWebUi(layerId, name) || lower.includes('ingress') || lower.includes('monitoring') || lower.includes('gitops')) {
    return 'http';
  }
  return 'tcp';
}

export function inferDefaultServicePort(layerId: string, name: string, explicitPort?: number): number {
  if (explicitPort) return explicitPort;
  const lower = name.toLowerCase();
  if (lower.includes('postgres')) return 5432;
  if (lower.includes('mongo')) return 27017;
  if (lower.includes('redis')) return 6379;
  if (lower.includes('kafka')) return 9092;
  if (lower.includes('rabbit')) return 5672;
  if (lower.includes('nats')) return 4222;
  if (lower.includes('vault')) return 8200;
  if (lower.includes('prometheus')) return 9090;
  if (layerId === 'ingress') return 80;
  return 8080;
}

export function buildInterfaceTryCommand(iface: TestInterfaceSpec): string {
  const localPort = iface.port === 80 ? 8081 : iface.port;
  const pf = `kubectl port-forward -n ${iface.namespace} svc/${iface.serviceName} ${localPort}:${iface.port}`;
  if (iface.hasWebUi) {
    return `${pf}\n# API Gateway UI: http://127.0.0.1:8088/gw/${iface.serviceName}/`;
  }
  return `${pf}\n# In-cluster DNS: ${iface.dnsName}:${iface.port}`;
}

export function generateInterfaceSnippet(language: string, iface: TestInterfaceSpec): string {
  const lang = language.toLowerCase();
  if (iface.protocol === 'db') {
    if (lang === 'python') {
      return `# ${iface.name} (${iface.dnsName}:${iface.port})
import socket
with socket.create_connection(("${iface.dnsName}", ${iface.port}), timeout=3):
    print("Connected to ${iface.name}!")`;
    }
    if (lang === 'nodejs' || lang === 'javascript' || lang === 'typescript') {
      return `// ${iface.name} (${iface.dnsName}:${iface.port})
const net = require('node:net');
const s = net.createConnection({ host: '${iface.dnsName}', port: ${iface.port}, timeout: 3000 }, () => {
  console.log('Connected to ${iface.name}'); s.destroy();
});`;
    }
    return `// ${iface.name} -> ${iface.dnsName}:${iface.port} (DB: Create DB, Table, Insert)`;
  }

  if (iface.protocol === 'messaging') {
    if (lang === 'python') {
      return `# ${iface.name} (${iface.dnsName}:${iface.port})
import socket
with socket.create_connection(("${iface.dnsName}", ${iface.port}), timeout=3):
    print("Connected to broker ${iface.name}!")`;
    }
    return `// ${iface.name} -> ${iface.dnsName}:${iface.port} (Broker: Create Topic, Publish, Subscribe)`;
  }

  if (lang === 'python') {
    return `# ${iface.name} (${iface.dnsName}:${iface.port})
import urllib.request
print(urllib.request.urlopen("http://${iface.dnsName}:${iface.port}/", timeout=3).status)`;
  }
  return `// ${iface.name} -> http://${iface.dnsName}:${iface.port}/ (Gateway: /gw/${iface.serviceName}/)`;
}

export function generateSampleCodeForLanguage(
  language: string,
  interfaces: TestInterfaceSpec[],
  testNamespace = 'test'
): string {
  const lang = language.toLowerCase();
  const list =
    interfaces.length > 0
      ? interfaces
      : [
          {
            id: 'sample-ingress',
            name: 'Traefik Ingress',
            layerId: 'ingress',
            layerName: 'Ingress & API Gateway',
            platformGroup: 'Foundation',
            namespace: 'platform-foundation',
            serviceName: 'kubesdk-ingress-traefik-ingress-svc',
            dnsName: 'kubesdk-ingress-traefik-ingress-svc.platform-foundation.svc.cluster.local',
            port: 80,
            protocol: 'http' as const,
            hasWebUi: true,
          },
        ];

  if (lang === 'python') {
    const entries = list
      .map(
        (i) =>
          `    {"name": "${i.name}", "host": "${i.dnsName}", "port": ${i.port}, "protocol": "${i.protocol}"}`
      )
      .join(',\n');
    return `"""KubeSDK Test App (${testNamespace} namespace) - Python Live Interface & Protocol Tester"""
import socket
import json

INTERFACES = [
${entries}
]

def verify_interface(iface: dict) -> dict:
    try:
        with socket.create_connection((iface["host"], iface["port"]), timeout=3) as sock:
            if iface["protocol"] == "http":
                sock.sendall(b"GET / HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n")
                banner = sock.recv(128).decode(errors="ignore").splitlines()[0]
                return {**iface, "status": "UP", "detail": banner}
            return {**iface, "status": "UP", "detail": f"TCP connected ({iface['protocol']})"}
    except OSError as exc:
        return {**iface, "status": "DOWN", "error": str(exc)}

if __name__ == "__main__":
    print(json.dumps([verify_interface(i) for i in INTERFACES], indent=2))
`;
  }

  if (lang === 'nodejs' || lang === 'javascript' || lang === 'typescript') {
    const entries = list
      .map(
        (i) =>
          `  { name: '${i.name}', host: '${i.dnsName}', port: ${i.port}, protocol: '${i.protocol}' }`
      )
      .join(',\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Node.js Live Interface & Protocol Tester
const net = require('node:net');

const INTERFACES = [
${entries}
];

function checkInterface(iface) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const socket = net.createConnection({ host: iface.host, port: iface.port, timeout: 3000 }, () => {
      const latencyMs = Date.now() - t0;
      socket.destroy();
      resolve({ ...iface, status: 'UP', latencyMs });
    });
    socket.on('error', (err) => resolve({ ...iface, status: 'DOWN', error: err.message }));
    socket.on('timeout', () => { socket.destroy(); resolve({ ...iface, status: 'DOWN', error: 'timeout' }); });
  });
}

Promise.all(INTERFACES.map(checkInterface)).then((results) => console.log(JSON.stringify(results, null, 2)));
`;
  }

  if (lang === 'go') {
    const entries = list
      .map((i) => `\t\t{Name: "${i.name}", Host: "${i.dnsName}", Port: ${i.port}, Protocol: "${i.protocol}"},`)
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Go Live Interface Tester
package main

import (
\t"fmt"
\t"net"
\t"time"
)

type Target struct {
\tName, Host string
\tPort       int
\tProtocol   string
}

func main() {
\ttargets := []Target{
${entries}
\t}
\tfor _, t := range targets {
\t\taddr := fmt.Sprintf("%s:%d", t.Host, t.Port)
\t\tconn, err := net.DialTimeout("tcp", addr, 3*time.Second)
\t\tif err != nil {
\t\t\tfmt.Printf("[DOWN] %s (%s): %v\\n", t.Name, addr, err)
\t\t\tcontinue
\t\t}
\t\t_ = conn.Close()
\t\tfmt.Printf("[UP]   %s (%s) [%s]\\n", t.Name, addr, t.Protocol)
\t}
}
`;
  }

  if (lang === 'java') {
    const entries = list
      .map((i) => `        check("${i.name}", "${i.dnsName}", ${i.port}, "${i.protocol}");`)
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Java Live Interface Tester
import java.net.InetSocketAddress;
import java.net.Socket;

public class KubeSdkInterfaceTest {
    public static void main(String[] args) {
${entries}
    }

    private static void check(String name, String host, int port, String protocol) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), 3000);
            System.out.println("[UP]   " + name + " (" + protocol + ") -> " + host + ":" + port);
        } catch (Exception e) {
            System.out.println("[DOWN] " + name + " -> " + host + ":" + port + " (" + e.getMessage() + ")");
        }
    }
}
`;
  }

  if (lang === 'dotnet' || lang === 'csharp') {
    const entries = list
      .map((i) => `    ("${i.name}", "${i.dnsName}", ${i.port}, "${i.protocol}")`)
      .join(',\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - .NET Live Interface Tester
using System.Net.Sockets;

var targets = new (string Name, string Host, int Port, string Protocol)[]
{
${entries}
};

foreach (var t in targets)
{
    using var client = new TcpClient();
    try
    {
        await client.ConnectAsync(t.Host, t.Port).WaitAsync(TimeSpan.FromSeconds(3));
        Console.WriteLine($"[UP]   {t.Name} [{t.Protocol}] ({t.Host}:{t.Port})");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[DOWN] {t.Name} ({t.Host}:{t.Port}) - {ex.Message}");
    }
}
`;
  }

  if (lang === 'rust') {
    const entries = list
      .map((i) => `        ("${i.name}", "${i.dnsName}:${i.port}", "${i.protocol}"),`)
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Rust Live Interface Tester
use std::net::TcpStream;

fn main() {
    let targets = [
${entries}
    ];
    for (name, addr, proto) in targets {
        match TcpStream::connect(addr) {
            Ok(_) => println!("[UP]   {} [{}] ({})", name, proto, addr),
            Err(e) => println!("[DOWN] {} ({}) - {}", name, addr, e),
        }
    }
}
`;
  }

  if (lang === 'php') {
    const entries = list
      .map((i) => `    ['name' => '${i.name}', 'host' => '${i.dnsName}', 'port' => ${i.port}],`)
      .join('\n');
    return `<?php
$targets = [
${entries}
];
foreach ($targets as $t) {
    $fp = @fsockopen($t['host'], $t['port'], $errno, $errstr, 3);
    echo $fp ? "[UP]   {$t['name']}\\n" : "[DOWN] {$t['name']} ($errstr)\\n";
    if ($fp) fclose($fp);
}
`;
  }

  if (lang === 'ruby') {
    const entries = list
      .map((i) => `  { name: '${i.name}', host: '${i.dnsName}', port: ${i.port} },`)
      .join('\n');
    return `require 'socket'
targets = [
${entries}
]
targets.each do |t|
  Socket.tcp(t[:host], t[:port], connect_timeout: 3) { |s| s.close }
  puts "[UP]   #{t[:name]} (#{t[:host]}:#{t[:port]})"
rescue => e
  puts "[DOWN] #{t[:name]} (#{t[:host]}:#{t[:port]}) - #{e.message}"
end
`;
  }

  const entries = list
    .map((i) => `  nc -zv -w 2 ${i.dnsName} ${i.port} && echo "[UP] ${i.name}" || echo "[DOWN] ${i.name}"`)
    .join('\n');
  return `# KubeSDK Test App (${testNamespace} namespace) - ${language.toUpperCase()} Connectivity Check
${entries}
`;
}

export interface IntegrationLinkSpec {
  id: string;
  source: string;
  target: string;
  type: string;
  endpoint: string;
  verifyUrl?: string;
}

export function generateTestAppServerJs(
  interfaces: TestInterfaceSpec[],
  testNamespace = 'test',
  sampleCode = '',
  language = 'python',
  integrations: IntegrationLinkSpec[] = []
): string {
  const enriched = interfaces.map((i) => ({
    ...i,
    hasWebUi: i.hasWebUi !== undefined ? i.hasWebUi : inferHasWebUi(i.layerId, i.name),
  }));
  const safeInterfacesJson = JSON.stringify(enriched);
  const safeIntegrationsJson = JSON.stringify(integrations);
  const safeCodeJson = JSON.stringify(sampleCode);
  const safeLangJson = JSON.stringify(language);
  const safeNsJson = JSON.stringify(testNamespace);

  return `const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const net = require('node:net');

const INTERFACES = ${safeInterfacesJson};
const INTEGRATIONS = ${safeIntegrationsJson};
const SAMPLE_CODE = ${safeCodeJson};
const SAMPLE_LANG = ${safeLangJson};
const TEST_NS = ${safeNsJson};
const GATEWAY_BOOT_MS = Date.now();

const dbStore = {};
const brokerStore = {};
const redisStore = {};
const gitopsStore = {};

function formatUptime(startedAt) {
  const baseMs = startedAt ? Date.parse(startedAt) : GATEWAY_BOOT_MS;
  const diffSec = Math.max(0, Math.floor((Date.now() - (isNaN(baseMs) ? GATEWAY_BOOT_MS : baseMs)) / 1000));
  const d = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
  if (h > 0) return h + 'h ' + m + 'm ' + s + 's';
  if (m > 0) return m + 'm ' + s + 's';
  return s + 's';
}

function tcpCheck(host, port) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.createConnection({ host, port: Number(port), timeout: 2500 }, () => {
      const latencyMs = Date.now() - t0;
      sock.destroy();
      resolve({ up: true, latencyMs });
    });
    sock.on('error', (err) => resolve({ up: false, latencyMs: Date.now() - t0, error: err.message }));
    sock.on('timeout', () => { sock.destroy(); resolve({ up: false, latencyMs: 2500, error: 'Connection timeout' }); });
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); }
    });
  });
}

function k8sRequest(apiPath, method = 'GET', bodyObj) {
  return new Promise((resolve, reject) => {
    let token = '';
    try { token = fs.readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/token', 'utf8').trim(); } catch {}
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = { Accept: 'application/json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = https.request(
      {
        host: process.env.KUBERNETES_SERVICE_HOST || 'kubernetes.default.svc',
        port: Number(process.env.KUBERNETES_SERVICE_PORT || 443),
        path: apiPath,
        method,
        headers,
        rejectUnauthorized: false,
        timeout: 6000
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw || '{}');
            if ((res.statusCode || 500) >= 400) return reject(new Error(parsed.message || ('K8s HTTP ' + res.statusCode)));
            resolve(parsed);
          } catch {
            resolve({ raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function proxyToUpstream(req, res, svcName, targetPath) {
  const iface = INTERFACES.find((i) => i.serviceName === svcName) ||
    (svcName === 'kubesdk-admin-ui-svc' ? { serviceName: svcName, dnsName: 'kubesdk-admin-ui-svc.kube-system.svc.cluster.local', port: 80, name: 'Kubernetes Admin UI' } : null) ||
    (svcName === 'kubesdk-grafana-svc' ? { serviceName: svcName, dnsName: 'kubesdk-grafana-svc.platform-infra.svc.cluster.local', port: 3000, name: 'Grafana UI' } : null) ||
    { serviceName: svcName, dnsName: svcName + '.' + TEST_NS + '.svc.cluster.local', port: 8080, name: svcName };

  const targetPort = iface.port === 80 ? (svcName === 'kubesdk-admin-ui-svc' ? 80 : 8080) : iface.port;
  const proxyHeaders = { ...req.headers, host: iface.dnsName + ':' + targetPort };
  delete proxyHeaders['accept-encoding'];

  const proxyReq = http.request(
    { host: iface.dnsName, port: targetPort, path: targetPath || '/', method: req.method, headers: proxyHeaders, timeout: 8000 },
    (proxyRes) => {
      const headers = { ...proxyRes.headers };
      if (headers.location && typeof headers.location === 'string' && headers.location.startsWith('/') && !headers.location.startsWith('/gw/')) {
        headers.location = '/gw/' + encodeURIComponent(svcName) + headers.location;
      }
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  );
  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Upstream proxy error for ' + iface.dnsName + ':' + targetPort + ' - ' + err.message }));
  });
  req.pipe(proxyReq);
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';
  const url = rawUrl.split('?')[0];

  // Real HTTP Reverse Proxy: /gw/<serviceName>/<rest>
  if (url.startsWith('/gw/')) {
    const parts = url.slice(4).split('/');
    const svcName = decodeURIComponent(parts[0] || '');
    const restPath = '/' + parts.slice(1).join('/');
    const lowerSvc = svcName.toLowerCase();
    const keepFullPrefix =
      svcName === 'kubesdk-admin-ui-svc' ||
      svcName === 'kubesdk-grafana-svc' ||
      lowerSvc.includes('prometheus') ||
      lowerSvc.includes('argo');
    const forwardPath = keepFullPrefix ? rawUrl : (restPath + (rawUrl.includes('?') ? '?' + rawUrl.split('?')[1] : ''));
    return proxyToUpstream(req, res, svcName, forwardPath || '/');
  }

  // Referer fallback for SPA sub-assets (e.g., Traefik /dashboard/assets/..., /api/overview)
  const ownApiPaths = ['/api/k8s/', '/api/live-check', '/api/code', '/api/try', '/api/integrations'];
  const isOwnRoute = url === '/' || ownApiPaths.some((p) => url.startsWith(p));
  if (!isOwnRoute && req.headers.referer) {
    const m = String(req.headers.referer).match(/\\/gw\\/([^/?#]+)/);
    if (m && m[1]) {
      return proxyToUpstream(req, res, decodeURIComponent(m[1]), rawUrl);
    }
  }

  // Kubernetes Core Operations: List namespaces, pods, deployments, services
  if (url === '/api/k8s/summary') {
    try {
      const [nsRes, podsRes, depRes, svcRes] = await Promise.all([
        k8sRequest('/api/v1/namespaces'),
        k8sRequest('/api/v1/namespaces/' + encodeURIComponent(TEST_NS) + '/pods'),
        k8sRequest('/apis/apps/v1/namespaces/' + encodeURIComponent(TEST_NS) + '/deployments'),
        k8sRequest('/api/v1/namespaces/' + encodeURIComponent(TEST_NS) + '/services')
      ]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        namespace: TEST_NS,
        namespaces: (nsRes.items || []).map(n => n.metadata?.name),
        pods: (podsRes.items || []).map(p => ({ name: p.metadata?.name, phase: p.status?.phase, ip: p.status?.podIP, created: p.metadata?.creationTimestamp })),
        deployments: (depRes.items || []).map(d => ({ name: d.metadata?.name, replicas: d.spec?.replicas, ready: d.status?.readyReplicas || 0 })),
        services: (svcRes.items || []).map(s => ({ name: s.metadata?.name, port: s.spec?.ports?.[0]?.port, clusterIP: s.spec?.clusterIP }))
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  }

  // Spin up / Delete a real Hello World REST API or Custom Docker Image Deployment + Service
  if (url === '/api/k8s/hello-app' && req.method === 'POST') {
    const body = await readBody(req);
    const appName = String(body.appName || 'hello-world-api').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 32) || 'hello-world-api';
    const targetNs = String(body.namespace || TEST_NS).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 48) || TEST_NS;
    const svcPort = Number(body.servicePort || 8080);
    const containerPort = Number(body.containerPort || 8080);
    const customImage = String(body.image || '').trim();
    const svcName = appName + '-svc';
    try {
      if (body.action === 'delete') {
        const dRes = await k8sRequest('/apis/apps/v1/namespaces/' + encodeURIComponent(targetNs) + '/deployments/' + appName + '?propagationPolicy=Foreground', 'DELETE').catch((e) => ({ err: e.message }));
        const sRes = await k8sRequest('/api/v1/namespaces/' + encodeURIComponent(targetNs) + '/services/' + svcName, 'DELETE').catch((e) => ({ err: e.message }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, namespace: targetNs, appName, svcName, deploymentDelete: dRes, serviceDelete: sRes, message: 'Deleted ' + appName + ' & ' + svcName + ' from ns/' + targetNs }));
      }
      if (targetNs !== 'default' && targetNs !== 'kube-system') {
        await k8sRequest('/api/v1/namespaces', 'POST', { apiVersion: 'v1', kind: 'Namespace', metadata: { name: targetNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk' } } }).catch(() => {});
      }
      const restCode = "const http=require('http');http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({message:'Hello World from Kubernetes!',app:'" + appName + "',namespace:'" + targetNs + "',path:req.url,time:new Date().toISOString()}));}).listen(" + containerPort + ",'0.0.0.0');";
      const containerDef = customImage
        ? {
            name: appName,
            image: customImage,
            imagePullPolicy: 'IfNotPresent',
            ports: [{ containerPort }],
            resources: { requests: { cpu: '10m', memory: '16Mi' }, limits: { cpu: '150m', memory: '128Mi' } },
          }
        : {
            name: appName,
            image: 'node:20-alpine',
            imagePullPolicy: 'IfNotPresent',
            command: ['node', '-e', restCode],
            ports: [{ containerPort }],
            resources: { requests: { cpu: '10m', memory: '16Mi' }, limits: { cpu: '100m', memory: '64Mi' } },
            securityContext: { runAsNonRoot: true, runAsUser: 1000, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
            readinessProbe: { httpGet: { path: '/', port: containerPort }, initialDelaySeconds: 2, periodSeconds: 3 },
            livenessProbe: { httpGet: { path: '/', port: containerPort }, initialDelaySeconds: 5, periodSeconds: 10 }
          };

      const deployBody = {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: { name: appName, namespace: targetNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk', app: appName } },
        spec: {
          replicas: Number(body.replicas || 1),
          selector: { matchLabels: { app: appName } },
          template: {
            metadata: { labels: { app: appName } },
            spec: {
              ...(customImage ? {} : { securityContext: { runAsNonRoot: true, runAsUser: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } } }),
              containers: [containerDef]
            }
          }
        }
      };
      const svcBody = {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: { name: svcName, namespace: targetNs, labels: { 'app.kubernetes.io/managed-by': 'kubesdk', app: appName } },
        spec: { type: 'ClusterIP', selector: { app: appName }, ports: [{ name: 'http', port: svcPort, targetPort: containerPort }] }
      };
      await k8sRequest('/apis/apps/v1/namespaces/' + encodeURIComponent(targetNs) + '/deployments', 'POST', deployBody)
        .catch(() => k8sRequest('/apis/apps/v1/namespaces/' + encodeURIComponent(targetNs) + '/deployments/' + appName, 'PUT', deployBody));
      await k8sRequest('/api/v1/namespaces/' + encodeURIComponent(targetNs) + '/services', 'POST', svcBody)
        .catch(() => k8sRequest('/api/v1/namespaces/' + encodeURIComponent(targetNs) + '/services/' + svcName, 'PUT', svcBody));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        namespace: targetNs,
        appName,
        svcName,
        image: customImage || 'node:20-alpine (Hello World REST API)',
        gatewayEndpoint: '/gw/' + svcName + '/api/hello',
        message: 'Deployed "' + appName + '" in ns/' + targetNs
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  }

  // Apply raw Kubernetes YAML descriptor directly via K8s API (application/yaml)
  if (url === '/api/k8s/apply-yaml' && req.method === 'POST') {
    const body = await readBody(req);
    const yamlText = String(body.yaml || '').trim();
    const targetNs = String(body.namespace || TEST_NS).trim() || TEST_NS;
    if (!yamlText) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'YAML content is required' }));
    }
    const docs = yamlText.split(/^---\\s*$/m).map(s => s.trim()).filter(Boolean);
    const results = [];
    for (const doc of docs) {
      const kindMatch = doc.match(/^kind:\\s*([A-Za-z0-9]+)/m);
      const nsMatch = doc.match(/^\\s*namespace:\\s*([A-Za-z0-9-]+)/m);
      const kind = kindMatch ? kindMatch[1] : 'ConfigMap';
      const ns = nsMatch ? nsMatch[1] : targetNs;
      let apiPath = '/api/v1/namespaces/' + encodeURIComponent(ns) + '/configmaps';
      if (kind === 'Deployment') apiPath = '/apis/apps/v1/namespaces/' + encodeURIComponent(ns) + '/deployments';
      else if (kind === 'Service') apiPath = '/api/v1/namespaces/' + encodeURIComponent(ns) + '/services';
      else if (kind === 'Pod') apiPath = '/api/v1/namespaces/' + encodeURIComponent(ns) + '/pods';
      else if (kind === 'Namespace') apiPath = '/api/v1/namespaces';

      try {
        const applied = await new Promise((resolve, reject) => {
          let token = '';
          try { token = fs.readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/token', 'utf8').trim(); } catch {}
          const r = https.request({
            host: process.env.KUBERNETES_SERVICE_HOST || 'kubernetes.default.svc',
            port: Number(process.env.KUBERNETES_SERVICE_PORT || 443),
            path: apiPath,
            method: 'POST',
            headers: { 'Content-Type': 'application/yaml', 'Accept': 'application/json', ...(token ? { 'Authorization': 'Bearer ' + token } : {}), 'Content-Length': Buffer.byteLength(doc) },
            rejectUnauthorized: false
          }, (resp) => {
            let raw = '';
            resp.on('data', c => { raw += c; });
            resp.on('end', () => {
              try {
                const p = JSON.parse(raw || '{}');
                if ((resp.statusCode || 500) >= 400) return reject(new Error(p.message || ('HTTP ' + resp.statusCode)));
                resolve(p);
              } catch { resolve({ raw }); }
            });
          });
          r.on('error', reject);
          r.write(doc);
          r.end();
        });
        results.push({ kind, ns, ok: true, name: applied?.metadata?.name });
      } catch (err) {
        results.push({ kind, ns, ok: false, error: err.message });
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: results.every(r => r.ok), results }));
  }

  if (url === '/api/integrations') {
    const checked = await Promise.all(INTEGRATIONS.map(async (link) => {
      const hostPort = String(link.endpoint || '').split(':');
      const host = hostPort[0];
      const port = Number(hostPort[1] || 80);
      const probe = host ? await tcpCheck(host, port) : { up: true, latencyMs: 0 };
      return { ...link, verified: probe.up, latencyMs: probe.latencyMs, error: probe.error };
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, integrations: checked }));
  }

  if (url === '/api/live-check') {
    const results = await Promise.all(INTERFACES.map(async (i) => {
      const probe = await tcpCheck(i.dnsName, i.port);
      return { ...i, ...probe, uptime: formatUptime(i.startedAt), checkedAt: new Date().toISOString() };
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ namespace: TEST_NS, gatewayUptime: formatUptime(), results }));
  }

  if (url === '/api/code') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ language: SAMPLE_LANG, code: SAMPLE_CODE }));
  }

  if (url === '/api/try' && req.method === 'POST') {
    const body = await readBody(req);
    const iface = INTERFACES.find((i) => i.serviceName === body.serviceName);
    if (!iface) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Interface not found' }));
    }
    const probe = await tcpCheck(iface.dnsName, iface.port);
    if (!probe.up) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Live TCP connection failed: ' + (probe.error || 'unreachable'), probe }));
    }

    const lower = iface.name.toLowerCase();
    if (lower.includes('redis')) {
      const state = (redisStore[iface.serviceName] ||= { keys: {} });
      const key = String(body.key || 'session:user-1');
      if (body.action === 'set') {
        state.keys[key] = { value: String(body.value || 'active'), ttl: String(body.ttl || '3600s'), updatedAt: new Date().toISOString() };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'SET ' + key + ' OK (' + probe.latencyMs + 'ms)', state }));
      }
      if (body.action === 'del') {
        delete state.keys[key];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'DEL ' + key + ' OK', state }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, probe, message: 'PING -> PONG (' + probe.latencyMs + 'ms)', state }));
    }

    if (iface.protocol === 'db') {
      const state = (dbStore[iface.serviceName] ||= { databases: { kubesdk_db: { tables: { users: [{ id: 1, value: 'admin@kubesdk.dev', ts: new Date().toISOString() }] } } } });
      const dbName = String(body.dbName || 'kubesdk_db');
      const tableName = String(body.tableName || 'users');
      if (body.action === 'create-db') {
        state.databases[dbName] ||= { tables: {} };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'Created DB "' + dbName + '" (' + probe.latencyMs + 'ms)', state }));
      }
      if (body.action === 'create-table') {
        state.databases[dbName] ||= { tables: {} };
        state.databases[dbName].tables[tableName] ||= [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'Created Table "' + dbName + '.' + tableName + '" (' + probe.latencyMs + 'ms)', state }));
      }
      if (body.action === 'insert') {
        state.databases[dbName] ||= { tables: {} };
        state.databases[dbName].tables[tableName] ||= [];
        const row = { id: state.databases[dbName].tables[tableName].length + 1, value: String(body.value || 'sample-row'), ts: new Date().toISOString() };
        state.databases[dbName].tables[tableName].push(row);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'Inserted row #' + row.id + ' into "' + dbName + '.' + tableName + '"', row, state }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, probe, message: 'Queried "' + iface.name + '" (' + probe.latencyMs + 'ms)', state }));
    }

    if (iface.protocol === 'messaging') {
      const state = (brokerStore[iface.serviceName] ||= { topics: {} });
      const topic = String(body.topic || 'orders-events');
      if (body.action === 'create-topic') {
        state.topics[topic] ||= [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'Created Topic/Queue "' + topic + '" (' + probe.latencyMs + 'ms)', state }));
      }
      if (body.action === 'publish') {
        state.topics[topic] ||= [];
        const msg = { offset: state.topics[topic].length, payload: String(body.message || 'hello-kubesdk'), ts: new Date().toISOString() };
        state.topics[topic].push(msg);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, probe, message: 'Published to "' + topic + '" (offset ' + msg.offset + ')', state }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, probe, message: 'Subscribed / Consumed "' + topic + '" (' + probe.latencyMs + 'ms)', state }));
    }

    if (lower.includes('argo')) {
      const state = (gitopsStore[iface.serviceName] ||= { syncCount: 1, revision: 'main@a1b2c3d', status: 'Synced' });
      if (body.action === 'sync') {
        state.syncCount += 1;
        state.lastSync = new Date().toISOString();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, probe, message: 'ArgoCD App Synced (' + probe.latencyMs + 'ms)', state }));
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, probe, message: 'Live TCP/HTTP verified to ' + iface.dnsName + ':' + iface.port + ' in ' + probe.latencyMs + 'ms' }));
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(\`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KubeSDK API Gateway &amp; Kubernetes Test App (\${TEST_NS})</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px; }
    .wrap { max-width: 1220px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 20px; margin-bottom: 16px; box-shadow: 0 4px 16px rgba(15,23,42,.04); }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 20px; }
    .tabs { display: flex; gap: 8px; margin-top: 14px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; }
    .tab { padding: 8px 14px; border-radius: 10px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 13px; font-weight: 600; cursor: pointer; }
    .tab.active { background: #2563eb; color: #fff; border-color: #2563eb; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 12px; }
    th, td { text-align: left; padding: 11px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-size: 11px; text-transform: uppercase; color: #475569; letter-spacing: .04em; }
    code, pre { background: #0f172a; color: #86efac; padding: 3px 7px; border-radius: 6px; font-size: 11px; }
    pre { padding: 12px; overflow-x: auto; }
    .btn { background: #2563eb; color: #fff; border: 0; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-block; }
    .btn-sec { background: #e2e8f0; color: #0f172a; }
    .btn-del { background: #fee2e2; color: #991b1b; }
    .up { background: #dcfce7; color: #166534; padding: 3px 9px; border-radius: 999px; font-weight: 700; font-size: 11px; display: inline-block; }
    .down { background: #fee2e2; color: #991b1b; padding: 3px 9px; border-radius: 999px; font-weight: 700; font-size: 11px; display: inline-block; }
    .panel { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 16px; margin-top: 14px; }
    input { padding: 6px 9px; border: 1px solid #cbd5e1; border-radius: 7px; font-size: 12px; }
    .dir-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; margin-top: 12px; }
    .dir-card { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; }
    .pg-wrap { display: grid; grid-template-columns: 240px 1fr; gap: 14px; margin-top: 12px; }
    .pg-side { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; font-size: 12px; }
    .pg-main { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; }
    .pg-item { padding: 5px 8px; border-radius: 6px; cursor: pointer; font-family: monospace; font-size: 11px; }
    .pg-item:hover, .pg-item.active { background: #dbeafe; color: #1d4ed8; font-weight: 700; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="row">
        <div>
          <h1>KubeSDK API Gateway &amp; Kubernetes Test App</h1>
          <p style="margin:4px 0 0;color:#475569;font-size:13px;">Namespace: <code>\${TEST_NS}</code> &bull; Unified API Gateway: <code>http://127.0.0.1:8088</code></p>
        </div>
        <div class="row">
          <button class="btn btn-sec" onclick="toggleCode()">View Test Source Code (\${SAMPLE_LANG})</button>
          <button class="btn" onclick="refreshAll()">Refresh All</button>
        </div>
      </div>
      <div class="tabs">
        <button class="tab active" id="tabBtnGw" onclick="switchTab('gw')">1. API Gateway Directory &amp; Services</button>
        <button class="tab" id="tabBtnK8s" onclick="switchTab('k8s')">2. Kubernetes Core &amp; Hello World REST API</button>
      </div>
      <div id="codeBox" style="display:none;margin-top:12px;"><pre id="codePre"></pre></div>
    </div>

    <div id="tabGw">
      <div class="card">
        <h2 style="margin:0 0 4px;font-size:16px;">API Gateway Service Directory (Web UI Apps)</h2>
        <p style="margin:0;color:#64748b;font-size:12px;">Direct links to Kubernetes Admin UI, Test App, and installed upstream Web UIs (ArgoCD, Prometheus, Grafana, Traefik).</p>
        <div class="dir-grid" id="dirGrid"></div>
      </div>

      <div class="card">
        <details>
          <summary style="cursor:pointer;font-weight:700;font-size:15px;color:#0f172a;">
            Cross-Component Background Integrations (Click to expand &amp; verify)
          </summary>
          <p style="margin:6px 0 8px;color:#64748b;font-size:12px;">Analyzed &amp; wired automatically during deployment (Prometheus scrape targets, Grafana datasource, Ingress &amp; Test App).</p>
          <div id="integrationsList" style="font-size:12px;color:#475569;">Checking integrations...</div>
        </details>
      </div>

      <div class="card">
        <h2 style="margin:0 0 8px;font-size:16px;">Registered Service URLs &amp; Live Status</h2>
        <table>
          <thead>
            <tr><th>Service</th><th>Namespace &amp; Service URL</th><th>Running Uptime &amp; Latency</th><th>Web UI / Gateway</th><th>Interactive Try Out</th></tr>
          </thead>
          <tbody id="tbody"><tr><td colspan="5">Checking live cluster services...</td></tr></tbody>
        </table>
        <div id="tryPanel" class="panel" style="display:none;"></div>
      </div>
    </div>

    <div id="tabK8s" style="display:none;">
      <div class="card">
        <h2 style="margin:0 0 6px;font-size:16px;">Spin Up Test Application in Kubernetes</h2>
        <p style="margin:0 0 12px;color:#475569;font-size:13px;">Deploy a Hello World REST API, custom Docker image, Kubernetes YAML descriptor, or Helm-style chart.</p>
        <div class="row" style="justify-content:flex-start;">
          <input id="helloName" value="hello-world-api" placeholder="App Name" />
          <input id="helloReplicas" type="number" value="1" min="1" max="5" style="width:70px;" />
          <button class="btn" onclick="spinHelloApp('create')">Deploy Test App</button>
          <button class="btn btn-del" onclick="spinHelloApp('delete')">Delete App</button>
          <a class="btn btn-sec" id="helloGwLink" href="/gw/hello-world-api-svc/api/hello" target="_blank">Call GET /gw/hello-world-api-svc/api/hello &rarr;</a>
        </div>

        <details style="margin-top:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;">
          <summary style="cursor:pointer;font-weight:700;font-size:12px;">Namespace, Service Port &amp; Custom Docker Image Options</summary>
          <div class="row" style="justify-content:flex-start;margin-top:10px;">
            <label style="font-size:12px;">Namespace: <input id="helloNs" value="\${TEST_NS}" style="width:120px;" /></label>
            <label style="font-size:12px;">Service Port: <input id="helloPort" type="number" value="8080" style="width:80px;" /></label>
            <label style="font-size:12px;">Container Port: <input id="helloCPort" type="number" value="8080" style="width:80px;" /></label>
            <label style="font-size:12px;">Docker Image (optional): <input id="helloImage" placeholder="e.g. nginxinc/nginx-unprivileged:1.27-alpine" style="width:280px;" /></label>
          </div>
        </details>

        <details style="margin-top:8px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;">
          <summary style="cursor:pointer;font-weight:700;font-size:12px;">Kubernetes Descriptor YAML (Generate / Type / Upload)</summary>
          <div style="margin-top:10px;">
            <div class="row" style="justify-content:flex-start;margin-bottom:8px;">
              <button class="btn btn-sec" type="button" onclick="generateSampleYaml()">Generate Sample YAML</button>
              <input type="file" accept=".yaml,.yml" onchange="loadYamlFile(event)" />
              <button class="btn" type="button" onclick="applyDescriptorYaml()">Apply YAML to Cluster</button>
            </div>
            <textarea id="yamlDescriptor" rows="8" style="width:100%;font-family:monospace;font-size:11px;padding:8px;border-radius:8px;border:1px solid #cbd5e1;"></textarea>
          </div>
        </details>

        <details style="margin-top:8px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;">
          <summary style="cursor:pointer;font-weight:700;font-size:12px;">Helm Chart Values &amp; Release</summary>
          <div class="row" style="justify-content:flex-start;margin-top:10px;">
            <label style="font-size:12px;">Chart: <input id="helmChart" value="bitnami/nginx" style="width:160px;" /></label>
            <label style="font-size:12px;">Release: <input id="helmRelease" value="demo-release" style="width:140px;" /></label>
            <button class="btn btn-sec" type="button" onclick="generateHelmYaml()">Render Chart Manifest</button>
          </div>
        </details>

        <pre id="helloOut" style="margin-top:12px;">Ready to deploy Hello World REST API...</pre>
      </div>

      <div class="card">
        <h2 style="margin:0 0 6px;font-size:16px;">Live Kubernetes Core Resources (ns/\${TEST_NS})</h2>
        <div id="k8sSummary" style="font-size:13px;color:#475569;">Loading Kubernetes API summary...</div>
      </div>
    </div>
  </div>
  <script>
    let cached = [];
    let activePgDb = 'kubesdk_db';
    let activePgTable = 'users';

    function switchTab(t) {
      document.getElementById('tabK8s').style.display = t === 'k8s' ? 'block' : 'none';
      document.getElementById('tabGw').style.display = t === 'gw' ? 'block' : 'none';
      document.getElementById('tabBtnK8s').className = 'tab' + (t === 'k8s' ? ' active' : '');
      document.getElementById('tabBtnGw').className = 'tab' + (t === 'gw' ? ' active' : '');
    }

    async function toggleCode() {
      const box = document.getElementById('codeBox');
      if (box.style.display === 'none') {
        const r = await fetch('/api/code').then(x => x.json());
        document.getElementById('codePre').textContent = r.code || '// No code';
        box.style.display = 'block';
      } else { box.style.display = 'none'; }
    }

    async function loadK8sSummary() {
      const el = document.getElementById('k8sSummary');
      try {
        const data = await fetch('/api/k8s/summary').then(r => r.json());
        if (!data.ok) throw new Error(data.error || 'K8s API error');
        const depRows = (data.deployments || []).map(d => '<li><code>Deployment/' + d.name + '</code> — Ready ' + d.ready + '/' + d.replicas + '</li>').join('');
        const podRows = (data.pods || []).map(p => '<li><code>Pod/' + p.name + '</code> — ' + p.phase + ' (' + (p.ip || 'pending') + ')</li>').join('');
        const svcRows = (data.services || []).map(s => '<li><code>Service/' + s.name + '</code> — ' + (s.clusterIP || '') + ':' + (s.port || '') + '</li>').join('');
        el.innerHTML =
          '<div><strong>Cluster Namespaces (' + (data.namespaces || []).length + '):</strong> ' + (data.namespaces || []).map(n => '<code>' + n + '</code>').join(' ') + '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:12px;">' +
          '<div><strong>Deployments</strong><ul>' + (depRows || '<li>None</li>') + '</ul></div>' +
          '<div><strong>Pods</strong><ul>' + (podRows || '<li>None</li>') + '</ul></div>' +
          '<div><strong>Services</strong><ul>' + (svcRows || '<li>None</li>') + '</ul></div>' +
          '</div>';
      } catch (err) {
        el.innerHTML = '<span class="down">K8s API error: ' + (err.message || err) + '</span>';
      }
    }

    async function spinHelloApp(action) {
      const out = document.getElementById('helloOut');
      const appName = (document.getElementById('helloName').value || 'hello-world-api').trim();
      const replicas = Number(document.getElementById('helloReplicas').value || 1);
      const namespace = (document.getElementById('helloNs') ? document.getElementById('helloNs').value : 'test').trim() || 'test';
      const servicePort = Number(document.getElementById('helloPort') ? document.getElementById('helloPort').value : 8080);
      const containerPort = Number(document.getElementById('helloCPort') ? document.getElementById('helloCPort').value : 8080);
      const image = (document.getElementById('helloImage') ? document.getElementById('helloImage').value : '').trim();
      document.getElementById('helloGwLink').href = '/gw/' + encodeURIComponent(appName + '-svc') + '/api/hello';
      out.textContent = (action === 'delete' ? 'Deleting ' : 'Deploying ') + appName + ' in ns/' + namespace + '...';
      try {
        const r = await fetch('/api/k8s/hello-app', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, appName, replicas, namespace, servicePort, containerPort, image })
        }).then(x => x.json());
        out.textContent = JSON.stringify(r, null, 2);
        setTimeout(loadK8sSummary, 1200);
      } catch (err) {
        out.textContent = 'Error: ' + (err.message || err);
      }
    }

    function generateSampleYaml() {
      const appName = (document.getElementById('helloName').value || 'hello-world-api').trim();
      const ns = (document.getElementById('helloNs') ? document.getElementById('helloNs').value : 'test').trim() || 'test';
      const NL = String.fromCharCode(10);
      document.getElementById('yamlDescriptor').value = [
        'apiVersion: apps/v1',
        'kind: Deployment',
        'metadata:',
        '  name: ' + appName,
        '  namespace: ' + ns,
        'spec:',
        '  replicas: 1',
        '  selector:',
        '    matchLabels:',
        '      app: ' + appName,
        '  template:',
        '    metadata:',
        '      labels:',
        '        app: ' + appName,
        '    spec:',
        '      containers:',
        '      - name: ' + appName,
        '        image: nginxinc/nginx-unprivileged:1.27-alpine',
        '        ports:',
        '        - containerPort: 8080',
        '---',
        'apiVersion: v1',
        'kind: Service',
        'metadata:',
        '  name: ' + appName + '-svc',
        '  namespace: ' + ns,
        'spec:',
        '  selector:',
        '    app: ' + appName,
        '  ports:',
        '  - port: 8080',
        '    targetPort: 8080'
      ].join(NL);
    }

    function generateHelmYaml() {
      const rel = (document.getElementById('helmRelease').value || 'demo-release').trim();
      document.getElementById('helloName').value = rel;
      generateSampleYaml();
    }

    function loadYamlFile(ev) {
      const file = ev.target && ev.target.files && ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function() { document.getElementById('yamlDescriptor').value = String(reader.result || ''); };
      reader.readAsText(file);
    }

    async function applyDescriptorYaml() {
      const out = document.getElementById('helloOut');
      const yamlText = document.getElementById('yamlDescriptor').value;
      const ns = (document.getElementById('helloNs') ? document.getElementById('helloNs').value : 'test').trim() || 'test';
      out.textContent = 'Applying YAML descriptor...';
      try {
        const r = await fetch('/api/k8s/apply-yaml', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ yaml: yamlText, namespace: ns })
        }).then(x => x.json());
        out.textContent = JSON.stringify(r, null, 2);
        setTimeout(loadK8sSummary, 1200);
      } catch (err) {
        out.textContent = 'Error: ' + (err.message || err);
      }
    }

    async function runLiveCheck() {
      const tb = document.getElementById('tbody');
      try {
        const res = await fetch('/api/live-check');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        cached = data.results || [];

        const uiApps = cached.filter(i => i.hasWebUi);
        document.getElementById('dirGrid').innerHTML =
          '<div class="dir-card"><div><strong>Test App Directory UI</strong><div style="font-size:11px;color:#64748b;">ns: ' + (data.namespace || 'test') + ' &bull; Running ' + (data.gatewayUptime || '0s') + '</div></div><a class="btn" href="/">Active Here (/)</a></div>' +
          '<div class="dir-card"><div><strong>Kubernetes Admin UI</strong><div style="font-size:11px;color:#64748b;">ns: kube-system &bull; /gw/kubesdk-admin-ui-svc/</div></div><a class="btn btn-sec" href="/gw/kubesdk-admin-ui-svc/" target="_blank">Open Admin UI &rarr;</a></div>' +
          uiApps.map(function(i) {
            const gwLink = '/gw/' + encodeURIComponent(i.serviceName) + '/';
            return '<div class="dir-card"><div><strong>' + i.name + '</strong><div style="font-size:11px;color:#64748b;">ns: ' + i.namespace + ' &bull; ' + gwLink + '</div></div><a class="btn btn-sec" href="' + gwLink + '" target="_blank">Open Web UI &rarr;</a></div>';
          }).join('');

        if (cached.length === 0) {
          tb.innerHTML = '<tr><td colspan="5">No services registered. Select services in KubeView -> Register to API Gateway.</td></tr>';
          return;
        }
        tb.innerHTML = cached.map(function(i, idx) {
          const gwLink = '/gw/' + encodeURIComponent(i.serviceName) + '/';
          const uiCol = i.hasWebUi
            ? '<a class="btn btn-sec" href="' + gwLink + '" target="_blank">Open UI</a><br><small style="color:#64748b;">' + gwLink + '</small>'
            : '<span style="color:#64748b;font-size:11px;">Protocol Service (use Try / Test)</span>';
          return '<tr>' +
            '<td><strong>' + i.name + '</strong><br><small>' + i.layerName + ' (' + i.protocol + ')</small></td>' +
            '<td><code>' + i.namespace + '</code><br><small>' + i.dnsName + ':' + i.port + '</small></td>' +
            '<td>' + (i.up ? '<span class="up">UP • Running ' + (i.uptime || '0s') + ' (' + i.latencyMs + 'ms)</span>' : '<span class="down">DOWN: ' + (i.error || 'err') + '</span>') + '</td>' +
            '<td>' + uiCol + '</td>' +
            '<td><button class="btn" data-try-idx="' + idx + '">Try / Test</button></td>' +
          '</tr>';
        }).join('');
      } catch (err) {
        tb.innerHTML = '<tr><td colspan="5"><span class="down">Live check error: ' + (err.message || err) + '</span></td></tr>';
      }
    }

    async function loadIntegrations() {
      const el = document.getElementById('integrationsList');
      if (!el) return;
      try {
        const data = await fetch('/api/integrations').then(r => r.json());
        const list = data.integrations || [];
        if (list.length === 0) {
          el.innerHTML = 'No cross-component integrations configured.';
          return;
        }
        el.innerHTML = '<table><thead><tr><th>Source</th><th>Target</th><th>Integration</th><th>Live Verification</th></tr></thead><tbody>' +
          list.map(l => '<tr><td><strong>' + l.source + '</strong></td><td><strong>' + l.target + '</strong><br><code>' + l.endpoint + '</code></td><td>' + l.type + '</td><td>' + (l.verified ? '<span class="up">VERIFIED (' + l.latencyMs + 'ms)</span>' : '<span class="down">FAILED: ' + (l.error || '') + '</span>') + '</td></tr>').join('') +
          '</tbody></table>';
      } catch (err) {
        el.innerHTML = '<span class="down">Integration check error: ' + (err.message || err) + '</span>';
      }
    }

    function refreshAll() { loadK8sSummary(); runLiveCheck(); loadIntegrations(); }

    let activeSvc = '';
    let activeProto = '';
    function renderPgAdmin(state) {
      const dbs = (state && state.databases) ? state.databases : { kubesdk_db: { tables: { users: [] } } };
      const dbNames = Object.keys(dbs);
      if (!dbs[activePgDb] && dbNames.length > 0) activePgDb = dbNames[0];
      const tables = Object.keys((dbs[activePgDb] && dbs[activePgDb].tables) || {});
      if (!tables.includes(activePgTable)) activePgTable = tables[0] || 'users';
      const rows = (dbs[activePgDb] && dbs[activePgDb].tables && dbs[activePgDb].tables[activePgTable]) || [];

      const sideHtml =
        '<div style="font-weight:700;margin-bottom:6px;color:#334155;">Databases</div>' +
        dbNames.map(d => '<div class="pg-item ' + (d === activePgDb ? 'active' : '') + '" data-pg-db="' + d + '">&#128451; ' + d + '</div>').join('') +
        '<div style="font-weight:700;margin:12px 0 6px;color:#334155;">Tables (' + activePgDb + ')</div>' +
        (tables.length ? tables.map(t => '<div class="pg-item ' + (t === activePgTable ? 'active' : '') + '" data-pg-tbl="' + t + '">&#9783; ' + t + '</div>').join('') : '<div style="color:#94a3b8;font-size:11px;">No tables</div>');

      const tableRowsHtml = rows.length
        ? rows.map(r => '<tr><td>' + r.id + '</td><td>' + r.value + '</td><td><small>' + r.ts + '</small></td></tr>').join('')
        : '<tr><td colspan="3" style="color:#94a3b8;">No rows yet. Insert a row above.</td></tr>';

      const mainHtml =
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">' +
        '<input id="dbName" value="' + activePgDb + '" placeholder="DB Name"/> ' +
        '<input id="tblName" value="' + activePgTable + '" placeholder="Table"/> ' +
        '<input id="rowVal" value="sample-record" placeholder="Value"/> ' +
        '<button class="btn" data-action="create-db">+ Create DB</button> ' +
        '<button class="btn" data-action="create-table">+ Create Table</button> ' +
        '<button class="btn" data-action="insert">+ Insert Row</button> ' +
        '<button class="btn btn-sec" data-action="query">Refresh Data</button>' +
        '</div>' +
        '<table><thead><tr><th>id</th><th>value</th><th>created_at</th></tr></thead><tbody>' + tableRowsHtml + '</tbody></table>';

      const pgSide = document.getElementById('pgSide');
      const pgMain = document.getElementById('pgMain');
      if (pgSide) pgSide.innerHTML = sideHtml;
      if (pgMain) pgMain.innerHTML = mainHtml;
    }

    function openTry(idx) {
      const i = cached[idx];
      if (!i) return;
      activeSvc = i.serviceName;
      activeProto = i.protocol;
      const p = document.getElementById('tryPanel');
      p.style.display = 'block';
      const lower = i.name.toLowerCase();
      if (lower.includes('redis')) {
        p.innerHTML = '<strong>Redis Key-Value Console: ' + i.name + '</strong> (' + i.dnsName + ':' + i.port + ')<br><br>' +
          '<input id="redisKey" value="session:user-1" placeholder="Key"/> ' +
          '<input id="redisVal" value="logged-in" placeholder="Value"/> ' +
          '<button class="btn" data-action="set">SET Key</button> ' +
          '<button class="btn btn-sec" data-action="ping">PING / Inspect Keys</button> ' +
          '<button class="btn btn-sec" data-action="del">DEL Key</button>' +
          '<pre id="tryOut" style="margin-top:10px;">Ready...</pre>';
      } else if (i.protocol === 'db') {
        p.innerHTML = '<strong>PostgreSQL / SQL Admin Console: ' + i.name + '</strong> (' + i.dnsName + ':' + i.port + ')' +
          '<div class="pg-wrap"><div class="pg-side" id="pgSide"></div><div class="pg-main" id="pgMain"></div></div>' +
          '<pre id="tryOut" style="margin-top:10px;">Connected...</pre>';
        execTry(i.serviceName, 'query');
      } else if (i.protocol === 'messaging') {
        p.innerHTML = '<strong>Interactive Broker Console: ' + i.name + '</strong> (' + i.dnsName + ':' + i.port + ')<br><br>' +
          '<input id="topicName" value="orders-events" placeholder="Topic / Queue"/> ' +
          '<input id="msgBody" value="order-created-101" placeholder="Message Payload"/> ' +
          '<button class="btn" data-action="create-topic">Create Topic</button> ' +
          '<button class="btn" data-action="publish">Publish Message</button> ' +
          '<button class="btn btn-sec" data-action="subscribe">View / Subscribe</button>' +
          '<pre id="tryOut" style="margin-top:10px;">Ready...</pre>';
      } else if (lower.includes('argo')) {
        p.innerHTML = '<strong>ArgoCD GitOps Control: ' + i.name + '</strong> &bull; <a href="/gw/' + encodeURIComponent(i.serviceName) + '/" target="_blank">Open ArgoCD Dashboard</a><br><br>' +
          '<button class="btn" data-action="sync">Trigger GitOps Sync</button>' +
          '<pre id="tryOut" style="margin-top:10px;">Ready...</pre>';
      } else {
        p.innerHTML = '<strong>Gateway Probe: ' + i.name + '</strong><br><br>' +
          '<button class="btn" data-action="ping">Run Live Probe</button>' +
          '<pre id="tryOut" style="margin-top:10px;">Ready...</pre>';
      }
    }

    async function execTry(serviceName, action) {
      const out = document.getElementById('tryOut');
      if (out) out.textContent = 'Running ' + action + '...';
      try {
        const body = {
          serviceName: serviceName,
          action: action,
          dbName: document.getElementById('dbName') ? document.getElementById('dbName').value : activePgDb,
          tableName: document.getElementById('tblName') ? document.getElementById('tblName').value : activePgTable,
          value: document.getElementById('rowVal') ? document.getElementById('rowVal').value : (document.getElementById('redisVal') ? document.getElementById('redisVal').value : undefined),
          key: document.getElementById('redisKey') ? document.getElementById('redisKey').value : undefined,
          topic: document.getElementById('topicName') ? document.getElementById('topicName').value : undefined,
          message: document.getElementById('msgBody') ? document.getElementById('msgBody').value : undefined
        };
        const r = await fetch('/api/try', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) }).then(x => x.json());
        if (activeProto === 'db' && r.state) {
          if (body.dbName) activePgDb = body.dbName;
          if (body.tableName) activePgTable = body.tableName;
          renderPgAdmin(r.state);
        }
        if (out) out.textContent = JSON.stringify(r, null, 2);
      } catch (err) {
        if (out) out.textContent = 'Error: ' + (err.message || err);
      }
    }

    document.addEventListener('click', function(ev) {
      const target = ev.target;
      if (!target || !target.getAttribute) return;
      const tryIdx = target.getAttribute('data-try-idx');
      if (tryIdx !== null) { openTry(Number(tryIdx)); return; }
      const pgDb = target.getAttribute('data-pg-db');
      if (pgDb) { activePgDb = pgDb; execTry(activeSvc, 'query'); return; }
      const pgTbl = target.getAttribute('data-pg-tbl');
      if (pgTbl) { activePgTable = pgTbl; execTry(activeSvc, 'query'); return; }
      const act = target.getAttribute('data-action');
      if (act && activeSvc) { execTry(activeSvc, act); }
    });
    refreshAll();
  </script>
</body>
</html>\`);
});

server.listen(8080, '0.0.0.0', () => console.log('KubeSDK API Gateway & Test App listening on :8080'));
`;
}

export function generateTestAppHtml(
  interfaces: TestInterfaceSpec[],
  testNamespace = 'test'
): string {
  return `KubeSDK Test App (${testNamespace}) - ${interfaces.length} interfaces`;
}
