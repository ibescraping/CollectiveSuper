import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { WorkspaceManifest, WorkspaceManifestFile } from './sandboxTypes.ts';
import { resolveContainedWorkspacePath } from './sef/pathGuard.ts';

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.data',
  '.cache',
  'build'
]);

const EXCLUDED_FILES = new Set([
  '.env',
  '.dev.pid',
  'bun.lock'
]);

function hashFileSha256(filePath: string): string {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

function collectFiles(dir: string, baseDir: string): WorkspaceManifestFile[] {
  const results: WorkspaceManifestFile[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(baseDir, fullPath);

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      if (EXCLUDED_FILES.has(entry.name) || entry.name.endsWith('.tar') || entry.name.endsWith('.zip')) {
        continue;
      }
      const stat = fs.statSync(fullPath);
      const sha256 = hashFileSha256(fullPath);
      results.push({
        relativePath: relPath,
        sizeBytes: stat.size,
        sha256
      });
    }
  }

  return results;
}

/**
 * Generate a cryptographically verified manifest of the project workspace.
 */
export function generateProjectManifest(workspaceRoot: string, projectId: string = 'super-collective'): WorkspaceManifest {
  const files = collectFiles(workspaceRoot, workspaceRoot);
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const hasher = crypto.createHash('sha256');
  let totalSizeBytes = 0;

  for (const file of files) {
    hasher.update(`${file.relativePath}:${file.sha256}:${file.sizeBytes}\n`);
    totalSizeBytes += file.sizeBytes;
  }

  const manifestSha256 = hasher.digest('hex');

  return {
    projectId,
    revision: `rev-${manifestSha256.substring(0, 12)}`,
    generatedAt: new Date().toISOString(),
    manifestSha256,
    fileCount: files.length,
    totalSizeBytes,
    files
  };
}

/**
 * Verify files in a target directory against a given manifest.
 */
export function verifyWorkspaceAgainstManifest(
  targetDir: string,
  manifest: WorkspaceManifest
): { valid: boolean; mismatches: string[] } {
  const mismatches: string[] = [];

  for (const expected of manifest.files) {
    const contained = resolveContainedWorkspacePath(targetDir, String(expected.relativePath || ''), {
      requireRegularFile: true
    });
    if (!contained.ok) {
      if (contained.code === 'NOT_FOUND') {
        mismatches.push(`Missing: ${expected.relativePath}`);
      } else {
        mismatches.push(`Invalid path: ${expected.relativePath} (${contained.error})`);
      }
      continue;
    }
    const actualHash = hashFileSha256(contained.resolvedPath);
    if (actualHash !== expected.sha256) {
      mismatches.push(`Hash mismatch: ${expected.relativePath} (expected ${expected.sha256}, got ${actualHash})`);
    }
  }

  return {
    valid: mismatches.length === 0,
    mismatches
  };
}
