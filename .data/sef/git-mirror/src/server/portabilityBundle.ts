/**
 * Cryptographic Portability Bundle & Verification Subsystem
 * Exports authoritative workspace state, file hash inventories, lockfile identity,
 * Project Brain records, and SLSA DSSE Ed25519 signatures with zero script execution.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { generateProjectManifest } from './workspaceManifest.ts';
import { WorkspaceManifest } from './sandboxTypes.ts';
import { ensureDefaultControlPlaneIdentities } from './sef/big5.ts';
import { issueSlsaDsseAttestation, verifySlsaDsseAttestation, DsseEnvelope } from './sef/provenance.ts';
import { listAdrs, listTasks, listDefects, listPatterns } from './projectBrainService.ts';
import { getParityAudit } from './unifiedCapabilityRegistry.ts';

export interface LockfileIdentity {
  hasBunLock: boolean;
  bunLockSha256: string | null;
  packageJsonSha256: string;
  packageDependenciesCount: number;
}

export interface PortabilityBundlePayload {
  bundleVersion: '1.0.0';
  exportedAt: string;
  projectId: string;
  workspaceManifest: WorkspaceManifest;
  lockfileIdentity: LockfileIdentity;
  projectBrain: {
    adrs: any[];
    tasks: any[];
    defects: any[];
    patterns: any[];
  };
  capabilityAudit: any;
}

export interface PortabilityBundle {
  payload: PortabilityBundlePayload;
  payloadSha256: string;
  dsseAttestation: DsseEnvelope;
}

export interface BundleVerificationReport {
  valid: boolean;
  signatureValid: boolean;
  payloadIntegrityValid: boolean;
  manifestSha256Matches: boolean;
  filesCount: number;
  adrsCount: number;
  tasksCount: number;
  signerKeyId: string;
  errors: string[];
  warnings: string[];
  verifiedAt: string;
}

function computeFileSha256(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Generate a complete, signed portability export bundle.
 */
export function generatePortabilityBundle(projectId: string = 'super-collective'): PortabilityBundle {
  ensureDefaultControlPlaneIdentities();
  const root = process.cwd();
  const manifest = generateProjectManifest(root, projectId);

  // Lockfile identity
  const packageJsonPath = path.join(root, 'package.json');
  const packageJsonSha256 = computeFileSha256(packageJsonPath) || '';
  const pkgContent = fs.existsSync(packageJsonPath) ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) : {};
  const depsCount = Object.keys(pkgContent.dependencies || {}).length + Object.keys(pkgContent.devDependencies || {}).length;

  const bunLockPath = path.join(root, 'bun.lock');
  const hasBunLock = fs.existsSync(bunLockPath);
  const bunLockSha256 = hasBunLock ? computeFileSha256(bunLockPath) : null;

  const lockfileIdentity: LockfileIdentity = {
    hasBunLock,
    bunLockSha256,
    packageJsonSha256,
    packageDependenciesCount: depsCount
  };

  const brain = {
    adrs: listAdrs(),
    tasks: listTasks(),
    defects: listDefects(),
    patterns: listPatterns()
  };

  const capabilityAudit = getParityAudit();

  const payload: PortabilityBundlePayload = {
    bundleVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    projectId,
    workspaceManifest: manifest,
    lockfileIdentity,
    projectBrain: brain,
    capabilityAudit
  };

  const payloadString = JSON.stringify(payload);
  const payloadSha256 = crypto.createHash('sha256').update(payloadString).digest('hex');

  const attested = issueSlsaDsseAttestation({
    subjectName: `portability-bundle:${projectId}`,
    subjectBytes: payloadString,
    buildType: 'https://super-collective.io/portability/bundle/v1',
    externalParameters: {
      revision: manifest.revision,
      fileCount: manifest.fileCount,
      exportedAt: payload.exportedAt
    },
    invocationId: `export-${manifest.revision}-${Date.now().toString(36)}`
  });

  if (!attested.ok) {
    throw new Error(`Failed signing portability bundle: ${attested.error}`);
  }

  return {
    payload,
    payloadSha256,
    dsseAttestation: attested.record.dsse
  };
}

/**
 * Cryptographically verify an imported portability bundle.
 * Pure verification, zero script execution or unsafe code deserialization.
 */
export function verifyPortabilityBundle(bundle: any): BundleVerificationReport {
  ensureDefaultControlPlaneIdentities();
  const errors: string[] = [];
  const warnings: string[] = [];
  const now = new Date().toISOString();

  if (!bundle || typeof bundle !== 'object') {
    return {
      valid: false,
      signatureValid: false,
      payloadIntegrityValid: false,
      manifestSha256Matches: false,
      filesCount: 0,
      adrsCount: 0,
      tasksCount: 0,
      signerKeyId: 'unknown',
      errors: ['Invalid bundle object: null or non-object'],
      warnings: [],
      verifiedAt: now
    };
  }

  const payload = bundle.payload as PortabilityBundlePayload | undefined;
  if (!payload) {
    errors.push('Missing payload object in portability bundle.');
  }

  // 1. Verify payload SHA-256
  let payloadIntegrityValid = false;
  if (payload && bundle.payloadSha256) {
    const computedHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    payloadIntegrityValid = computedHash === bundle.payloadSha256;
    if (!payloadIntegrityValid) {
      errors.push(`Payload SHA-256 mismatch (expected ${bundle.payloadSha256}, got ${computedHash})`);
    }
  } else {
    errors.push('Missing payloadSha256 digest in bundle.');
  }

  // 2. Verify DSSE Attestation & subject digest binding to payloadSha256
  let signatureValid = false;
  let signerKeyId = 'unknown';
  if (bundle.dsseAttestation) {
    const dsseRes = verifySlsaDsseAttestation({
      dsse: bundle.dsseAttestation,
      expectedSubjectSha256: typeof bundle.payloadSha256 === 'string' ? bundle.payloadSha256 : undefined
    });
    signatureValid = dsseRes.valid;
    signerKeyId = bundle.dsseAttestation.signatures?.[0]?.keyid || 'unknown';
    if (!signatureValid) {
      errors.push(`DSSE Ed25519 attestation signature rejected: ${dsseRes.error || 'invalid signature'}`);
    }
  } else {
    errors.push('Missing dsseAttestation in bundle.');
  }

  // 3. Verify workspace manifest internal integrity using canonical hash format
  let manifestSha256Matches = false;
  let filesCount = 0;
  if (payload?.workspaceManifest && Array.isArray(payload.workspaceManifest.files)) {
    const man = payload.workspaceManifest;
    filesCount = man.fileCount || man.files.length;
    const sorted = man.files.slice().sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const hasher = crypto.createHash('sha256');
    for (const file of sorted) {
      hasher.update(`${file.relativePath}:${file.sha256}:${file.sizeBytes}\n`);
    }
    const computedManHash = hasher.digest('hex');
    manifestSha256Matches = computedManHash === man.manifestSha256;
    if (!manifestSha256Matches) {
      warnings.push('Manifest hash differs from recomputed file tree hash.');
    }
  } else {
    errors.push('Missing workspaceManifest in bundle payload.');
  }

  const adrsCount = payload?.projectBrain?.adrs?.length || 0;
  const tasksCount = payload?.projectBrain?.tasks?.length || 0;

  const valid = errors.length === 0 && signatureValid && payloadIntegrityValid;

  return {
    valid,
    signatureValid,
    payloadIntegrityValid,
    manifestSha256Matches,
    filesCount,
    adrsCount,
    tasksCount,
    signerKeyId,
    errors,
    warnings,
    verifiedAt: now
  };
}
