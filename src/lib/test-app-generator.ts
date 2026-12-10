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
  version?: string;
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

export function buildInterfaceTryCommand(iface: TestInterfaceSpec): string {
  const localPort = iface.port === 80 ? 8080 : iface.port;
  const pf = `kubectl port-forward -n ${iface.namespace} svc/${iface.serviceName} ${localPort}:${iface.port}`;
  const lower = iface.name.toLowerCase();
  if (lower.includes('postgres')) {
    return `${pf} &\npsql -h 127.0.0.1 -p ${localPort} -U postgres`;
  }
  if (lower.includes('mongo')) {
    return `${pf} &\nmongosh "mongodb://127.0.0.1:${localPort}"`;
  }
  if (lower.includes('redis')) {
    return `${pf} &\nredis-cli -h 127.0.0.1 -p ${localPort} ping`;
  }
  if (lower.includes('kafka')) {
    return `${pf} &\nnc -zv 127.0.0.1 ${localPort}`;
  }
  return `${pf} &\ncurl -i http://127.0.0.1:${localPort}/`;
}

export function generateSampleCodeForLanguage(
  language: string,
  interfaces: TestInterfaceSpec[],
  testNamespace = 'test'
): string {
  const lang = language.toLowerCase();
  const list = interfaces.length > 0 ? interfaces : [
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
    },
  ];

  if (lang === 'python') {
    const entries = list
      .map(
        (i) =>
          `    {"name": "${i.name}", "host": "${i.dnsName}", "port": ${i.port}, "layer": "${i.layerName}"}`
      )
      .join(',\n');
    return `"""KubeSDK Test App (${testNamespace} namespace) - Python Interface Verifier"""
import socket
import json

INTERFACES = [
${entries}
]

def check_interface(iface: dict) -> dict:
    try:
        with socket.create_connection((iface["host"], iface["port"]), timeout=3):
            return {**iface, "status": "UP"}
    except OSError as exc:
        return {**iface, "status": "DOWN", "error": str(exc)}

if __name__ == "__main__":
    results = [check_interface(i) for i in INTERFACES]
    print(json.dumps(results, indent=2))
`;
  }

  if (lang === 'nodejs' || lang === 'javascript' || lang === 'typescript') {
    const entries = list
      .map(
        (i) =>
          `  { name: '${i.name}', host: '${i.dnsName}', port: ${i.port}, layer: '${i.layerName}' }`
      )
      .join(',\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Node.js Interface Verifier
const net = require('node:net');

const INTERFACES = [
${entries}
];

function checkInterface(iface) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: iface.host, port: iface.port, timeout: 3000 }, () => {
      socket.destroy();
      resolve({ ...iface, status: 'UP' });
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
      .map(
        (i) =>
          `\t\t{Name: "${i.name}", Host: "${i.dnsName}", Port: ${i.port}},`
      )
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Go Interface Verifier
package main

import (
\t"fmt"
\t"net"
\t"time"
)

type InterfaceTarget struct {
\tName string
\tHost string
\tPort int
}

func main() {
\ttargets := []InterfaceTarget{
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
\t\tfmt.Printf("[UP]   %s (%s)\\n", t.Name, addr)
\t}
}
`;
  }

  if (lang === 'java') {
    const entries = list
      .map((i) => `        check("${i.name}", "${i.dnsName}", ${i.port});`)
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Java Interface Verifier
import java.net.InetSocketAddress;
import java.net.Socket;

public class KubeSdkInterfaceTest {
    public static void main(String[] args) {
${entries}
    }

    private static void check(String name, String host, int port) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), 3000);
            System.out.println("[UP]   " + name + " -> " + host + ":" + port);
        } catch (Exception e) {
            System.out.println("[DOWN] " + name + " -> " + host + ":" + port + " (" + e.getMessage() + ")");
        }
    }
}
`;
  }

  if (lang === 'dotnet' || lang === 'csharp') {
    const entries = list
      .map((i) => `    ("${i.name}", "${i.dnsName}", ${i.port})`)
      .join(',\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - .NET Interface Verifier
using System.Net.Sockets;

var targets = new (string Name, string Host, int Port)[]
{
${entries}
};

foreach (var t in targets)
{
    using var client = new TcpClient();
    try
    {
        await client.ConnectAsync(t.Host, t.Port).WaitAsync(TimeSpan.FromSeconds(3));
        Console.WriteLine($"[UP]   {t.Name} ({t.Host}:{t.Port})");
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
      .map((i) => `        ("${i.name}", "${i.dnsName}:${i.port}"),`)
      .join('\n');
    return `// KubeSDK Test App (${testNamespace} namespace) - Rust Interface Verifier
use std::net::TcpStream;
use std::time::Duration;

fn main() {
    let targets = [
${entries}
    ];
    for (name, addr) in targets {
        match TcpStream::connect(addr) {
            Ok(_) => println!("[UP]   {} ({})", name, addr),
            Err(e) => println!("[DOWN] {} ({}) - {}", name, addr, e),
        }
        let _ = Duration::from_secs(3);
    }
}
`;
  }

  if (lang === 'php') {
    const entries = list
      .map((i) => `    ['name' => '${i.name}', 'host' => '${i.dnsName}', 'port' => ${i.port}],`)
      .join('\n');
    return `<?php
// KubeSDK Test App (${testNamespace} namespace) - PHP Interface Verifier
$targets = [
${entries}
];
foreach ($targets as $t) {
    $fp = @fsockopen($t['host'], $t['port'], $errno, $errstr, 3);
    if ($fp) {
        echo "[UP]   {$t['name']} ({$t['host']}:{$t['port']})\\n";
        fclose($fp);
    } else {
        echo "[DOWN] {$t['name']} ({$t['host']}:{$t['port']}) - $errstr\\n";
    }
}
`;
  }

  if (lang === 'ruby') {
    const entries = list
      .map((i) => `  { name: '${i.name}', host: '${i.dnsName}', port: ${i.port} },`)
      .join('\n');
    return `# KubeSDK Test App (${testNamespace} namespace) - Ruby Interface Verifier
require 'socket'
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

  // Fallback for cpp / scala / other recognized languages in languages.yaml
  const entries = list
    .map((i) => `  nc -zv -w 2 ${i.dnsName} ${i.port} && echo "[UP] ${i.name}" || echo "[DOWN] ${i.name}"`)
    .join('\n');
  return `# KubeSDK Test App (${testNamespace} namespace) - ${language.toUpperCase()} / Shell Connectivity Check
# Use these in-cluster Service DNS targets from your ${language} application:
${entries}
`;
}

export function generateTestAppHtml(
  interfaces: TestInterfaceSpec[],
  testNamespace = 'test'
): string {
  const rows = interfaces
    .map(
      (i) => `
      <tr>
        <td><strong>${i.name}</strong><br><small>${i.layerName}</small></td>
        <td><code>${i.platformGroup}</code></td>
        <td><code>${i.namespace}</code></td>
        <td><code>${i.dnsName}:${i.port}</code></td>
        <td><span class="badge">Configured</span></td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KubeSDK Test App (${testNamespace})</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; }
    .card { max-width: 960px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 4px 20px rgba(0,0,0,.04); }
    h1 { margin: 0 0 6px; font-size: 22px; }
    p { margin: 0 0 20px; color: #475569; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; }
    th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #475569; }
    code { background: #f1f5f9; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
    .badge { background: #dcfce7; color: #166534; padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>KubeSDK Platform Interface Test App</h1>
    <p>Namespace: <code>${testNamespace}</code> &bull; Selected Platform Interfaces: <strong>${interfaces.length}</strong></p>
    <table>
      <thead>
        <tr>
          <th>Interface</th>
          <th>Platform Group</th>
          <th>Namespace</th>
          <th>Service DNS &amp; Port</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
</body>
</html>`;
}
