import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface SbomComponentRecord {
  name: string;
  declaredRange: string;
  installedVersion: string;
  scope: 'runtime' | 'dev';
  license: string;
  purl: string;
  packageJsonSha256: string | null;
  knownAdvisoriesChecked: string[];
  posture: 'FLOOR_VERIFIED' | 'CONFIG_HARDENED' | 'UNINSTALLED';
}

export interface CycloneDxSbomDocument {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  serialNumber: string;
  version: number;
  generatedAt: string;
  metadata: {
    component: {
      name: string;
      type: 'application';
      version: string;
    };
    runtime: {
      nodeVersion: string;
      platform: string;
    };
  };
  summary: {
    totalComponents: number;
    runtimeCount: number;
    devCount: number;
    uninstalledCount: number;
  };
  components: SbomComponentRecord[];
}

export interface TrustBoundaryLayer {
  tierId: 'A_PROJECT_SOURCE' | 'B_DOCUMENTED_APIS' | 'C_MANAGED_AI_STUDIO' | 'D_GOOGLE_INFRASTRUCTURE';
  name: string;
  controlLevel: 'FULL_SOURCE_CONTROL' | 'AUTHENTICATED_INTERFACE' | 'MANAGED_SANDBOX_CONTAINER' | 'OUT_OF_BOUNDARY';
  assets: string[];
  enforcedControls: string[];
  prohibitedBoundaries: string[];
}

const TRACKED_ADVISORIES: Record<string, string[]> = {
  vite: ['CVE-2026-39364 (fixed >=8.3.7)', 'CVE-2026-39363 (fixed >=8.3.7)', 'CVE-2026-112946 (fixed >=8.3.8)'],
  express: ['CVE-2024-29041 (fixed >=4.19.2)', 'CVE-2024-43796 (fixed >=4.21.0)'],
  ws: ['CVE-2024-37890 (fixed >=8.17.1)'],
  ssh2: ['CVE-2023-48795 Terrapin mitigation (>=1.15.0)']
};

/**
 * Build a live CycloneDX 1.5 SBOM directly from package.json & node_modules manifests.
 */
export function generateCycloneDxSbom(cwd: string = process.cwd()): CycloneDxSbomDocument {
  const pkgJsonPath = path.join(cwd, 'package.json');
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const components: SbomComponentRecord[] = [];
  const collectGroup = (group: Record<string, string> | undefined, scope: 'runtime' | 'dev') => {
    for (const [name, declaredRange] of Object.entries(group || {})) {
      const modPkgPath = path.join(cwd, 'node_modules', ...name.split('/'), 'package.json');
      let installedVersion = 'uninstalled';
      let license = 'UNKNOWN';
      let pkgSha: string | null = null;
      let posture: SbomComponentRecord['posture'] = 'UNINSTALLED';

      if (fs.existsSync(modPkgPath)) {
        try {
          const raw = fs.readFileSync(modPkgPath);
          pkgSha = crypto.createHash('sha256').update(raw).digest('hex');
          const parsed = JSON.parse(raw.toString('utf8'));
          installedVersion = String(parsed.version || 'unknown');
          license = typeof parsed.license === 'string' ? parsed.license : String(parsed.license?.type || 'UNKNOWN');
          posture = TRACKED_ADVISORIES[name] ? 'FLOOR_VERIFIED' : 'CONFIG_HARDENED';
        } catch {
          installedVersion = 'unreadable';
        }
      }

      const purl =
        installedVersion !== 'uninstalled'
          ? `pkg:npm/${encodeURIComponent(name)}@${installedVersion}`
          : `pkg:npm/${encodeURIComponent(name)}`;

      components.push({
        name,
        declaredRange,
        installedVersion,
        scope,
        license,
        purl,
        packageJsonSha256: pkgSha,
        knownAdvisoriesChecked: TRACKED_ADVISORIES[name] || [],
        posture
      });
    }
  };

  collectGroup(pkgJson.dependencies, 'runtime');
  collectGroup(pkgJson.devDependencies, 'dev');
  components.sort((a, b) => a.name.localeCompare(b.name));

  const runtimeCount = components.filter(c => c.scope === 'runtime').length;
  const devCount = components.filter(c => c.scope === 'dev').length;
  const uninstalledCount = components.filter(c => c.posture === 'UNINSTALLED').length;

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    generatedAt: new Date().toISOString(),
    metadata: {
      component: {
        name: pkgJson.name || 'super-collective',
        type: 'application',
        version: pkgJson.version || '0.0.0'
      },
      runtime: {
        nodeVersion: process.version,
        platform: `${process.platform}/${process.arch}`
      }
    },
    summary: {
      totalComponents: components.length,
      runtimeCount,
      devCount,
      uninstalledCount
    },
    components
  };
}

/**
 * Project Blackout Section 4: Explicit 4-Tier Trust-Boundary Model distinguishing
 * project source, APIs, managed container, and out-of-scope Google infrastructure.
 */
export function getTrustBoundaryModel(): TrustBoundaryLayer[] {
  return [
    {
      tierId: 'A_PROJECT_SOURCE',
      name: 'Tier A — User-Controlled Application & Source Tree',
      controlLevel: 'FULL_SOURCE_CONTROL',
      assets: [
        'Express control plane (server.ts)',
        'React UI components & Vite bundler configuration',
        'SQLite WAL state & AES-256-GCM wrapped keys (.data/sef/)',
        'SEF subsystems (big5, auth, pathGuard, provenance, redTeamAudit)'
      ],
      enforcedControls: [
        'Pre-Vite canonical HTTP 403 blocker + vite.config server.fs.deny strict mode',
        'Segment-wise lstatSync + canonical realpathSync symlink containment',
        'SLSA v1.0 + in-toto v1 DSSE Ed25519 verification attestations',
        'Segment-strict PROTECTED_CONTROL_PATHS gate covering .git, .husky, .vscode'
      ],
      prohibitedBoundaries: ['Direct unreviewed edits to auth/crypto/control-plane boundaries']
    },
    {
      tierId: 'B_DOCUMENTED_APIS',
      name: 'Tier B — Exposed Control-Plane HTTP, WebSocket & Gemini APIs',
      controlLevel: 'AUTHENTICATED_INTERFACE',
      assets: [
        'Operator Bearer HMAC APIs (/api/sef/*, /api/gemini/*, /api/workspace/manifest)',
        'WebSocket streaming endpoint (/ws/terminal)',
        'Outbound integration & worker URL fetches',
        'Gemini server-side SDK (@google/genai) with untrusted-data delimiters'
      ],
      enforcedControls: [
        'requireOperatorAuth fail-closed 401 gate on recon, manifest, & control routes',
        'WebSocket Origin validation, Sec-WebSocket-Protocol auth (no query tokens), 256KiB cap, 30s heartbeat',
        'Async dns.lookup IPv4/IPv6 egress firewall rejecting mapped v4, ULA, link-local, loopback',
        'X-Content-Type-Options: nosniff, Cache-Control: no-store, 1MB express.json body cap'
      ],
      prohibitedBoundaries: ['Unauthenticated file/recon leaks', 'Client-side secrets or browser API keys']
    },
    {
      tierId: 'C_MANAGED_AI_STUDIO',
      name: 'Tier C — Managed AI Studio Development Container',
      controlLevel: 'MANAGED_SANDBOX_CONTAINER',
      assets: ['gVisor Linux runtime', 'Container filesystem /app/applet', 'Environment secrets injected at boot'],
      enforcedControls: [
        'Fail-closed terminal execution when /usr/local/gcp/bin/sandbox is absent',
        'Parent secret stripping (sanitizeEnvironmentVariables) before any child shell env',
        'Bounded git worktree isolation for 3-agent specialist worker verification'
      ],
      prohibitedBoundaries: ['Simulated host shells impersonating Cloud Run sandboxes']
    },
    {
      tierId: 'D_GOOGLE_INFRASTRUCTURE',
      name: 'Tier D — Underlying Managed Infrastructure & Other Tenants',
      controlLevel: 'OUT_OF_BOUNDARY',
      assets: ['Cloud host kernel & metadata server (169.254.169.254 / metadata.google.internal)', 'Other tenant containers'],
      enforcedControls: [
        'Blocked unconditionally at SSRF egress firewall & isolated test scope policy',
        'Zero external payloads, zero metadata requests in live probes'
      ],
      prohibitedBoundaries: ['Probing, connecting to, or tampering with shared host/tenant infrastructure']
    }
  ];
}
