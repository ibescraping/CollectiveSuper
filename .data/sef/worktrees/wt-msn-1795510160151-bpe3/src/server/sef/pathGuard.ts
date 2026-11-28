import fs from 'fs';
import path from 'path';

export interface PathContainmentResult {
  ok: true;
  normalizedRelPath: string;
  resolvedPath: string;
  canonicalRoot: string;
  exists: boolean;
}

export interface PathContainmentError {
  ok: false;
  code: 'PATH_CONTAINMENT_VIOLATION' | 'SYMLINK_POLICY_VIOLATION' | 'NOT_FOUND';
  error: string;
}

/**
 * Symlink-safe canonical workspace containment guard (mitigates CWE-59 / CVE-2025-55130).
 * Rejects null bytes, dotdot traversal, absolute paths, any symbolic link component inside
 * the workspace subpath, and verifies canonical fs.realpathSync containment inside workspaceRoot.
 */
export function resolveContainedWorkspacePath(
  workspaceRoot: string,
  relPath: string,
  options?: { allowMissingLeaf?: boolean; requireRegularFile?: boolean }
): PathContainmentResult | PathContainmentError {
  const raw = String(relPath || '');
  if (!raw || raw.includes('\0')) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: 'Workspace path is empty or contains invalid null byte.'
    };
  }

  const slashNormalized = raw.replace(/\\/g, '/');
  if (path.posix.isAbsolute(slashNormalized) || /^[a-zA-Z]:/.test(slashNormalized)) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Absolute workspace paths are prohibited: ${relPath}`
    };
  }

  const normalized = path.posix.normalize(slashNormalized).replace(/\/+$/, '');
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Path traversal outside workspace root rejected: ${relPath}`
    };
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync(path.resolve(workspaceRoot));
  } catch (err: any) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Workspace root unavailable: ${err?.message || String(err)}`
    };
  }

  // Walk every path segment using lstatSync so no directory or file symlink can redirect outside
  const segments = normalized.split('/').filter(Boolean);
  let cursor = canonicalRoot;
  for (let i = 0; i < segments.length; i++) {
    cursor = path.join(cursor, segments[i]);
    try {
      const lstat = fs.lstatSync(cursor);
      if (lstat.isSymbolicLink()) {
        return {
          ok: false,
          code: 'SYMLINK_POLICY_VIOLATION',
          error: `Symbolic link blocked at segment '${segments.slice(0, i + 1).join('/')}': symlinks are disallowed inside governed workspace operations.`
        };
      }
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        if (!options?.allowMissingLeaf) {
          return {
            ok: false,
            code: 'NOT_FOUND',
            error: `Workspace path not found: ${normalized}`
          };
        }
        // Remaining segments do not exist yet; verify the deepest existing ancestor resolves inside canonicalRoot
        break;
      }
      return {
        ok: false,
        code: 'PATH_CONTAINMENT_VIOLATION',
        error: `Failed inspecting path '${normalized}': ${err?.message || String(err)}`
      };
    }
  }

  const resolvedTarget = path.resolve(canonicalRoot, normalized);
  if (resolvedTarget !== canonicalRoot && !resolvedTarget.startsWith(canonicalRoot + path.sep)) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Resolved target escapes workspace root: ${normalized}`
    };
  }

  const exists = fs.existsSync(resolvedTarget);
  if (!exists) {
    if (!options?.allowMissingLeaf) {
      return { ok: false, code: 'NOT_FOUND', error: `File not found in workspace: ${normalized}` };
    }
    return {
      ok: true,
      normalizedRelPath: normalized,
      resolvedPath: resolvedTarget,
      canonicalRoot,
      exists: false
    };
  }

  let realTarget: string;
  try {
    realTarget = fs.realpathSync(resolvedTarget);
  } catch (err: any) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Failed canonicalizing path '${normalized}': ${err?.message || String(err)}`
    };
  }

  if (realTarget !== canonicalRoot && !realTarget.startsWith(canonicalRoot + path.sep)) {
    return {
      ok: false,
      code: 'SYMLINK_POLICY_VIOLATION',
      error: `Canonical target '${normalized}' resolves outside workspace root.`
    };
  }

  if (options?.requireRegularFile && !fs.statSync(realTarget).isFile()) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: `Workspace path is not a regular file: ${normalized}`
    };
  }

  return {
    ok: true,
    normalizedRelPath: normalized,
    resolvedPath: realTarget,
    canonicalRoot,
    exists: true
  };
}
