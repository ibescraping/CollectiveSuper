import fs from 'fs';
import path from 'path';

export const SEF_DATA_DIR = path.resolve(process.cwd(), '.data', 'sef');
export const SEF_KEYS_DIR = path.join(SEF_DATA_DIR, 'keys');
export const SEF_WORKTREES_DIR = path.join(SEF_DATA_DIR, 'worktrees');
export const SEF_ARTIFACTS_DIR = path.join(SEF_DATA_DIR, 'artifacts');

export function ensureSefDirs() {
  for (const dir of [SEF_DATA_DIR, SEF_KEYS_DIR, SEF_WORKTREES_DIR, SEF_ARTIFACTS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  try {
    fs.chmodSync(SEF_KEYS_DIR, 0o700);
  } catch {
    // ignore chmod restrictions in virtualized filesystems
  }
}

export function readJsonStore<T>(fileName: string, fallback: T): T {
  ensureSefDirs();
  const fullPath = path.join(SEF_DATA_DIR, fileName);
  if (!fs.existsSync(fullPath)) {
    return fallback;
  }
  try {
    const raw = fs.readFileSync(fullPath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonStore<T>(fileName: string, data: T): void {
  ensureSefDirs();
  const fullPath = path.join(SEF_DATA_DIR, fileName);
  const tmpPath = `${fullPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, fullPath);
}

export function storePrivateKeyPem(keyId: string, privateKeyPem: string): void {
  ensureSefDirs();
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  fs.writeFileSync(keyPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
}

export function loadPrivateKeyPem(keyId: string): string | null {
  ensureSefDirs();
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  if (!fs.existsSync(keyPath)) return null;
  return fs.readFileSync(keyPath, 'utf8');
}
