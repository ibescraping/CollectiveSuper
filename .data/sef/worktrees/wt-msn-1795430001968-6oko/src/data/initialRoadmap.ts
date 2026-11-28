import { RoadmapItem } from '../types/roadmap';

export const INITIAL_ROADMAP_ITEMS: RoadmapItem[] = [
  {
    id: 'AUTH-01',
    title: 'Cryptographic Identity & Auth Mesh',
    phaseNumber: 1,
    phaseTitle: 'Core Foundation & Secure Pipeline',
    quarter: '2026 Q1',
    status: 'completed',
    priority: 'critical',
    category: 'Security & Auth',
    owner: 'SecOps Team',
    completion: 100,
    specs: [
      'Mutual TLS (mTLS) termination with automated certificate rotation via HashiCorp Vault.',
      'Zero-Trust session validation with JWT ES512 asymmetric signature verification.',
      'Granular RBAC and ABAC access control policies with real-time revocation cascades.'
    ],
    deliverables: [
      { id: 'AUTH-01-d1', text: 'Automated token revocation integration tests under high-concurrency simulation.', done: true },
      { id: 'AUTH-01-d2', text: 'SOC 2 Type II controls documentation and key ceremony sign-off.', done: true },
      { id: 'AUTH-01-d3', text: 'Client session invalidation webhooks across multi-region edge caches.', done: true }
    ],
    dependencies: []
  },
  {
    id: 'DATA-01',
    title: 'Unified Data Access Layer & Relational Schemas',
    phaseNumber: 1,
    phaseTitle: 'Core Foundation & Secure Pipeline',
    quarter: '2026 Q1',
    status: 'completed',
    priority: 'critical',
    category: 'Data Platform',
    owner: 'Data Platform',
    completion: 100,
    specs: [
      'Strongly typed relational database abstraction with PostgreSQL 16 and read-replica routing.',
      'Connection pooling with PgBouncer utilizing transaction pooling mode to sustain 10,000 concurrent client sessions.',
      'Automated schema migration runner with zero-downtime blue/green deployment strategy.'
    ],
    deliverables: [
      { id: 'DATA-01-d1', text: 'Sub-5ms p95 query latency across all primary read indices.', done: true },
      { id: 'DATA-01-d2', text: 'Failover test demonstrating replica promotion in under 8 seconds.', done: true },
      { id: 'DATA-01-d3', text: 'Automated backward-compatibility validation in continuous integration pipeline.', done: true }
    ],
    dependencies: ['AUTH-01']
  },
  {
    id: 'INFRA-01',
    title: 'Containerized Edge Proxy & Ingress Gateway',
    phaseNumber: 1,
    phaseTitle: 'Core Foundation & Secure Pipeline',
    quarter: '2026 Q1',
    status: 'completed',
    priority: 'high',
    category: 'Infrastructure',
    owner: 'Cloud Infrastructure',
    completion: 100,
    specs: [
      'Envoy-based gateway with distributed rate limiting (sliding window token bucket algorithm).',
      'Web Application Firewall (WAF) rule sets protecting against OWASP Top 10 vulnerabilities.',
      'Dynamic HTTP/2 and HTTP/3 multiplexing with Brotli compression pipelines.'
    ],
    deliverables: [
      { id: 'INFRA-01-d1', text: 'Ingress benchmark: 45,000 req/sec at 1.2ms added latency.', done: true },
      { id: 'INFRA-01-d2', text: 'Distributed DDoS mitigation drill executed with 50Gbps synthetic load.', done: true },
      { id: 'INFRA-01-d3', text: 'Automated Canary ingress routing supporting weighted traffic shifting.', done: true }
    ],
    dependencies: []
  },
  {
    id: 'STREAM-02',
    title: 'Event-Driven Kafka Streaming Architecture',
    phaseNumber: 2,
    phaseTitle: 'Distributed Processing & High-Throughput Pipelines',
    quarter: '2026 Q2',
    status: 'in_progress',
    priority: 'critical',
    category: 'Distributed Systems',
    owner: 'Distributed Systems',
    completion: 85,
    specs: [
      '3-cluster Apache Kafka deployment partitioned by tenant ID with replication factor 3.',
      'Avro schema registry integration enforcing strict backward and forward schema compatibility.',
      'Idempotent producer configurations with exactly-once processing semantics (EOS).'
    ],
    deliverables: [
      { id: 'STREAM-02-d1', text: 'Cluster stress test exceeding 120,000 events/second with zero dropped messages.', done: true },
      { id: 'STREAM-02-d2', text: 'Schema evolution CI checks rejecting breaking field deletions.', done: true },
      { id: 'STREAM-02-d3', text: 'Dead-letter queue automated replay UI and operator triage controls.', done: false }
    ],
    dependencies: ['DATA-01', 'INFRA-01']
  },
  {
    id: 'CACHE-02',
    title: 'Low-Latency Distributed Cache Tier',
    phaseNumber: 2,
    phaseTitle: 'Distributed Processing & High-Throughput Pipelines',
    quarter: '2026 Q2',
    status: 'in_progress',
    priority: 'high',
    category: 'Infrastructure',
    owner: 'Core Platform',
    completion: 75,
    specs: [
      'Distributed Redis Cluster deployment with cross-datacenter asynchronous replication.',
      'Consistent hashing ring for deterministic key distribution and minimal redistribution on node scaling.',
      'Cache stampede prevention using probabilistic early expiration (XFetch algorithm).'
    ],
    deliverables: [
      { id: 'CACHE-02-d1', text: 'Cache hit ratio benchmark exceeding 96.4% on warm traffic patterns.', done: true },
      { id: 'CACHE-02-d2', text: 'Cluster rebalancing benchmark demonstrating zero dropped keys during node addition.', done: true },
      { id: 'CACHE-02-d3', text: 'Adaptive TTL calculation based on downstream mutation frequency.', done: false }
    ],
    dependencies: ['DATA-01']
  },
  {
    id: 'SYNC-02',
    title: 'Real-Time WebSocket Notification Bus',
    phaseNumber: 2,
    phaseTitle: 'Distributed Processing & High-Throughput Pipelines',
    quarter: '2026 Q2',
    status: 'in_review',
    priority: 'high',
    category: 'Distributed Systems',
    owner: 'Frontend Platform',
    completion: 90,
    specs: [
      'Epoll-based WebSocket gateway handling 250,000 concurrent persistent socket connections.',
      'Binary framing protocol utilizing Protocol Buffers for 68% payload size reduction compared to JSON.',
      'Heartbeat ping/pong telemetry with exponential backoff automatic reconnect.'
    ],
    deliverables: [
      { id: 'SYNC-02-d1', text: 'Socket load test across 10 edge pods with 25k connections each.', done: true },
      { id: 'SYNC-02-d2', text: 'Protocol buffer serialization benchmarks showing <0.4ms overhead.', done: true },
      { id: 'SYNC-02-d3', text: 'Edge connection failover validation during rolling deployment.', done: false }
    ],
    dependencies: ['INFRA-01', 'STREAM-02']
  },
  {
    id: 'OBS-03',
    title: 'Distributed Tracing & OpenTelemetry Fabric',
    phaseNumber: 3,
    phaseTitle: 'Analytics Engine & Distributed Observability',
    quarter: '2026 Q3',
    status: 'planned',
    priority: 'high',
    category: 'Observability',
    owner: 'SRE & Reliability',
    completion: 40,
    specs: [
      'W3C Trace Context propagation across all synchronous HTTP and asynchronous messaging hops.',
      'High-cardinality metrics pipeline leveraging VictoriaMetrics and OpenTelemetry Collector daemons.',
      'Tail-based sampling strategy capturing 100% of errors and 1% of nominal traces.'
    ],
    deliverables: [
      { id: 'OBS-03-d1', text: 'OpenTelemetry SDK injection across all Node.js and Go microservices.', done: true },
      { id: 'OBS-03-d2', text: 'Trace latency overhead validation (<1% CPU consumption increase).', done: false },
      { id: 'OBS-03-d3', text: 'Automated alerting on distributed bottleneck span regressions.', done: false }
    ],
    dependencies: ['STREAM-02', 'CACHE-02']
  },
  {
    id: 'ANALYTICS-03',
    title: 'Real-Time Analytical OLAP Warehouse Integration',
    phaseNumber: 3,
    phaseTitle: 'Analytics Engine & Distributed Observability',
    quarter: '2026 Q3',
    status: 'planned',
    priority: 'medium',
    category: 'Data Platform',
    owner: 'Data Platform',
    completion: 25,
    specs: [
      'ClickHouse analytical storage engine fed via Kafka Changestream connectors.',
      'Columnar compression optimized for aggregations over multi-billion row event tables.',
      'Materialized views computing real-time hourly and daily rollups for user-facing dashboards.'
    ],
    deliverables: [
      { id: 'ANALYTICS-03-d1', text: 'P90 aggregation queries across 500 million records resolving in under 120ms.', done: false },
      { id: 'ANALYTICS-03-d2', text: 'Kafka-to-ClickHouse ingestion lag bounded at under 1.5 seconds.', done: false },
      { id: 'ANALYTICS-03-d3', text: 'Automated disk tiering policy transitioning historical partitions to cold S3 storage.', done: false }
    ],
    dependencies: ['STREAM-02', 'DATA-01']
  },
  {
    id: 'SENTINEL-03',
    title: 'Automated Rollback & Anomaly Sentinel',
    phaseNumber: 3,
    phaseTitle: 'Analytics Engine & Distributed Observability',
    quarter: '2026 Q3',
    status: 'planned',
    priority: 'critical',
    category: 'Observability',
    owner: 'Reliability Engineering',
    completion: 30,
    specs: [
      'Statistical anomaly detection on p99 error rates and latency deviation during canary releases.',
      'Automated Kubernetes deployment rollback triggers firing without human intervention on breach.',
      'Post-mortem artifact bundle generation containing snapshot logs, traces, and memory dumps.'
    ],
    deliverables: [
      { id: 'SENTINEL-03-d1', text: 'Synthetic fault injection drills validating automated rollback within 45 seconds of canary degradation.', done: false },
      { id: 'SENTINEL-03-d2', text: 'False-positive rate tuning to below 1.5% under volatile production traffic spikes.', done: false }
    ],
    dependencies: ['OBS-03', 'INFRA-01']
  },
  {
    id: 'GEO-04',
    title: 'Multi-Region Active-Active Replication',
    phaseNumber: 4,
    phaseTitle: 'Enterprise Integrations & Global Mesh',
    quarter: '2026 Q4',
    status: 'backlog',
    priority: 'critical',
    category: 'Infrastructure',
    owner: 'Cloud Architecture',
    completion: 10,
    specs: [
      'Multi-region database synchronization with conflict-free replicated data types (CRDTs).',
      'Geo-DNS Anycast routing directing users to nearest latency point-of-presence.',
      'Cross-region egress traffic optimization through VPC peering and wire-guard encryption.'
    ],
    deliverables: [
      { id: 'GEO-04-d1', text: 'Transatlantic failover testing maintaining transactional consistency.', done: false },
      { id: 'GEO-04-d2', text: 'RPO = 0 and RTO < 30 seconds across secondary region hot standby.', done: false }
    ],
    dependencies: ['DATA-01', 'CACHE-02']
  },
  {
    id: 'SDK-04',
    title: 'Developer SDK & Open API 3.1 Spec Generator',
    phaseNumber: 4,
    phaseTitle: 'Enterprise Integrations & Global Mesh',
    quarter: '2026 Q4',
    status: 'backlog',
    priority: 'medium',
    category: 'Developer Platform',
    owner: 'Developer Experience',
    completion: 15,
    specs: [
      'Automatic code generation for TypeScript, Python, and Go SDKs directly from OpenAPI 3.1 specs.',
      'Interactive API playground with simulated sandbox credentials and request inspection.',
      'Webhook delivery infrastructure with HMAC SHA-256 signature verification and automatic retry policies.'
    ],
    deliverables: [
      { id: 'SDK-04-d1', text: 'Automated SDK generation workflow running on every semantic version tag.', done: false },
      { id: 'SDK-04-d2', text: 'Webhook delivery test verifying exponential backoff over 72-hour network partition.', done: false }
    ],
    dependencies: ['AUTH-01', 'SYNC-02']
  },
  {
    id: 'AUDIT-04',
    title: 'Fine-Grained Audit Log & Tamper-Evident Ledger',
    phaseNumber: 4,
    phaseTitle: 'Enterprise Integrations & Global Mesh',
    quarter: '2026 Q4',
    status: 'backlog',
    priority: 'high',
    category: 'Security & Auth',
    owner: 'SecOps Team',
    completion: 0,
    specs: [
      'Immutable audit trail backed by cryptographic Merkle tree hashing.',
      'SIEM integration streaming security events to Splunk, Datadog, and AWS CloudWatch in CEF format.',
      'Self-service compliance export delivering cryptographically verifiable audit reports.'
    ],
    deliverables: [
      { id: 'AUDIT-04-d1', text: 'Merkle root verification test detecting single-byte record tampering.', done: false },
      { id: 'AUDIT-04-d2', text: 'SOC 2 / HIPAA compliance auditor sign-off.', done: false }
    ],
    dependencies: ['AUTH-01', 'DATA-01']
  }
];

export function serializeToMarkdown(items: RoadmapItem[]): string {
  // Group by Phase
  const phasesMap = new Map<number, { title: string; items: RoadmapItem[] }>();
  
  items.forEach(item => {
    if (!phasesMap.has(item.phaseNumber)) {
      phasesMap.set(item.phaseNumber, {
        title: item.phaseTitle || `Phase ${item.phaseNumber}`,
        items: []
      });
    }
    phasesMap.get(item.phaseNumber)!.items.push(item);
  });

  const sortedPhases = Array.from(phasesMap.entries()).sort(([a], [b]) => a - b);

  let md = `# Strategic Engineering & Product Architecture Roadmap\n\n`;
  md += `This document serves as the authoritative technical roadmap and milestone execution matrix for the unified platform architecture.\n\n---\n\n`;
  
  // Executive Summary
  const totalDeliverables = items.reduce((acc, i) => acc + i.deliverables.length, 0);
  const completedDeliverables = items.reduce((acc, i) => acc + i.deliverables.filter(d => d.done).length, 0);
  const avgCompletion = Math.round(items.reduce((acc, i) => acc + i.completion, 0) / (items.length || 1));

  md += `## Executive Summary & Delivery Metrics\n\n`;
  md += `- **Current Architecture Phase**: Phase 2 — Scalable Core & Distributed Services\n`;
  md += `- **Target Cycle**: 2026 Q1 – Q4\n`;
  md += `- **Overall Completion Rate**: ${avgCompletion}% (${completedDeliverables} of ${totalDeliverables} Core Deliverables Verified)\n`;
  md += `- **Active Milestones**: ${items.length} track items\n\n---\n\n`;

  sortedPhases.forEach(([phaseNum, phaseData]) => {
    const statusNote = phaseData.items.every(i => i.status === 'completed') 
      ? '(Delivered)' 
      : phaseData.items.some(i => i.status === 'in_progress' || i.status === 'in_review')
      ? '(In Progress)'
      : phaseData.items.some(i => i.status === 'planned')
      ? '(Planned)'
      : '(Backlog)';

    md += `## Phase ${phaseNum}: ${phaseData.title} ${statusNote}\n\n`;

    phaseData.items.forEach((item, idx) => {
      const statusLabel = item.status === 'completed' ? 'Completed' :
        item.status === 'in_progress' ? 'In Progress' :
        item.status === 'in_review' ? 'In Review' :
        item.status === 'planned' ? 'Planned' : 'Backlog';

      const priorityLabel = item.priority.charAt(0).toUpperCase() + item.priority.slice(1);

      md += `### ${phaseNum}.${idx + 1} ${item.title}\n`;
      md += `- **ID**: \`${item.id}\`\n`;
      md += `- **Target Quarter**: ${item.quarter}\n`;
      md += `- **Status**: ${statusLabel}\n`;
      md += `- **Priority**: ${priorityLabel}\n`;
      md += `- **Lead Owner**: ${item.owner}\n`;
      md += `- **Completion**: ${item.completion}%\n`;
      if (item.dependencies && item.dependencies.length > 0) {
        md += `- **Dependencies**: ${item.dependencies.join(', ')}\n`;
      }

      if (item.specs && item.specs.length > 0) {
        md += `- **Scope & Specifications**:\n`;
        item.specs.forEach(spec => {
          md += `  - ${spec}\n`;
        });
      }

      if (item.deliverables && item.deliverables.length > 0) {
        md += `- **Verification Deliverables**:\n`;
        item.deliverables.forEach(deliv => {
          md += `  - [${deliv.done ? 'x' : ' '}] ${deliv.text}\n`;
        });
      }

      md += `\n`;
    });
  });

  return md;
}

export function parseFromMarkdown(mdContent: string): RoadmapItem[] {
  const items: RoadmapItem[] = [];
  const lines = mdContent.split('\n');

  let currentPhaseNum = 1;
  let currentPhaseTitle = 'Core Foundation & Secure Pipeline';
  let currentItem: Partial<RoadmapItem> | null = null;
  let inSpecs = false;
  let inDeliverables = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Check Phase header: ## Phase 1: Core Foundation & Secure Pipeline (Delivered)
    const phaseMatch = line.match(/^##\s+Phase\s+(\d+)[:\s]+(.*?)(?:\s+\(.*?\))?$/i);
    if (phaseMatch) {
      currentPhaseNum = parseInt(phaseMatch[1], 10);
      currentPhaseTitle = phaseMatch[2].trim();
      continue;
    }

    // Check Item header: ### 1.1 Cryptographic Identity & Auth Mesh
    const itemMatch = line.match(/^###\s+(?:\d+\.\d+\s+)?(.*)$/);
    if (itemMatch && !line.startsWith('####')) {
      if (currentItem && currentItem.id && currentItem.title) {
        items.push(finalizeItem(currentItem));
      }
      currentItem = {
        title: itemMatch[1].trim(),
        phaseNumber: currentPhaseNum,
        phaseTitle: currentPhaseTitle,
        specs: [],
        deliverables: [],
        dependencies: []
      };
      inSpecs = false;
      inDeliverables = false;
      continue;
    }

    if (!currentItem) continue;

    // Check metadata fields
    const idMatch = line.match(/^-\s+\*\*ID\*\*:\s*`?([A-Z0-9-_]+)`?/i);
    if (idMatch) {
      currentItem.id = idMatch[1].trim();
      continue;
    }

    const quarterMatch = line.match(/^-\s+\*\*Target Quarter\*\*:\s*(.*)$/i);
    if (quarterMatch) {
      currentItem.quarter = quarterMatch[1].trim();
      continue;
    }

    const statusMatch = line.match(/^-\s+\*\*Status\*\*:\s*(.*)$/i);
    if (statusMatch) {
      const s = statusMatch[1].toLowerCase().replace(/\s+/g, '_');
      if (s.includes('complete') || s.includes('shipped') || s.includes('delivered')) {
        currentItem.status = 'completed';
      } else if (s.includes('in_progress') || s.includes('progress')) {
        currentItem.status = 'in_progress';
      } else if (s.includes('review')) {
        currentItem.status = 'in_review';
      } else if (s.includes('planned')) {
        currentItem.status = 'planned';
      } else {
        currentItem.status = 'backlog';
      }
      continue;
    }

    const priorityMatch = line.match(/^-\s+\*\*Priority\*\*:\s*(.*)$/i);
    if (priorityMatch) {
      const p = priorityMatch[1].toLowerCase();
      if (p.includes('critical')) currentItem.priority = 'critical';
      else if (p.includes('high')) currentItem.priority = 'high';
      else if (p.includes('low')) currentItem.priority = 'low';
      else currentItem.priority = 'medium';
      continue;
    }

    const ownerMatch = line.match(/^-\s+\*\*Lead Owner\*\*:\s*(.*)$/i);
    if (ownerMatch) {
      currentItem.owner = ownerMatch[1].trim();
      continue;
    }

    const completionMatch = line.match(/^-\s+\*\*Completion\*\*:\s*(\d+)%?/i);
    if (completionMatch) {
      currentItem.completion = parseInt(completionMatch[1], 10);
      continue;
    }

    const depMatch = line.match(/^-\s+\*\*Dependencies\*\*:\s*(.*)$/i);
    if (depMatch) {
      const deps = depMatch[1].split(',').map(d => d.trim().replace(/`/g, '')).filter(Boolean);
      currentItem.dependencies = deps;
      continue;
    }

    // Check Scope & Specifications section
    if (line.match(/^-\s+\*\*Scope & Specifications\*\*/i)) {
      inSpecs = true;
      inDeliverables = false;
      continue;
    }

    // Check Verification Deliverables section
    if (line.match(/^-\s+\*\*Verification Deliverables\*\*/i)) {
      inDeliverables = true;
      inSpecs = false;
      continue;
    }

    // Bullet items
    if (inSpecs && line.startsWith('-')) {
      const specText = line.replace(/^-\s+/, '').trim();
      if (specText) currentItem.specs?.push(specText);
      continue;
    }

    if (inDeliverables && (line.includes('[ ]') || line.includes('[x]') || line.includes('[X]'))) {
      const isDone = line.includes('[x]') || line.includes('[X]');
      const cleanText = line.replace(/^[-\s]*\[[ xX]\]\s*/, '').trim();
      if (cleanText) {
        currentItem.deliverables?.push({
          id: `${currentItem.id || 'item'}-d-${currentItem.deliverables.length + 1}`,
          text: cleanText,
          done: isDone
        });
      }
      continue;
    }
  }

  if (currentItem && currentItem.id && currentItem.title) {
    items.push(finalizeItem(currentItem));
  }

  return items.length > 0 ? items : INITIAL_ROADMAP_ITEMS;
}

function finalizeItem(item: Partial<RoadmapItem>): RoadmapItem {
  return {
    id: item.id || `ITEM-${Math.floor(Math.random() * 1000)}`,
    title: item.title || 'Untitled Milestone',
    phaseNumber: item.phaseNumber || 1,
    phaseTitle: item.phaseTitle || 'Foundation',
    quarter: item.quarter || '2026 Q1',
    status: item.status || 'planned',
    priority: item.priority || 'medium',
    category: (item.category as any) || 'Infrastructure',
    owner: item.owner || 'Engineering Team',
    completion: item.completion !== undefined ? item.completion : 0,
    specs: item.specs || [],
    deliverables: item.deliverables || [],
    dependencies: item.dependencies || []
  };
}
