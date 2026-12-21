const SAFE_ENVIRONMENT_KEYS = new Set([
  'NODE_ENV', 'PORT', 'CI', 'K_SERVICE', 'K_REVISION', 'CLOUD_RUN_JOB',
  'GOOGLE_CLOUD_PROJECT', 'GCP_PROJECT', 'GOOGLE_CLOUD_REGION', 'CLOUD_RUN_REGION',
  'NO_COLOR', 'FORCE_COLOR', 'TERM', 'COLORTERM'
]);

const SAFE_DEFAULTS: Record<string, string> = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/workspace',
  TMPDIR: '/tmp',
  TMP: '/tmp',
  TEMP: '/tmp',
  SHELL: '/bin/bash',
  LANG: 'C.UTF-8',
  TERM: 'xterm-256color',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1'
};

function validValue(key: string, value: string): boolean {
  if (!value || value.length > 256 || value.includes('\0')) return false;

  switch (key) {
    case 'NODE_ENV':
      return value === 'production' || value === 'development' || value === 'test';
    case 'PORT': {
      if (!/^\d{1,5}$/.test(value)) return false;
      const port = Number(value);
      return Number.isInteger(port) && port >= 1 && port <= 65535;
    }
    case 'CI':
      return /^(?:true|false|1|0)$/i.test(value);
    case 'K_SERVICE':
    case 'K_REVISION':
    case 'CLOUD_RUN_JOB':
      return /^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(value);
    case 'GOOGLE_CLOUD_PROJECT':
    case 'GCP_PROJECT':
      return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value);
    case 'GOOGLE_CLOUD_REGION':
    case 'CLOUD_RUN_REGION':
      return /^[a-z]+-[a-z0-9]+[0-9]$/.test(value);
    case 'NO_COLOR':
      return /^(?:1|true)$/i.test(value);
    case 'FORCE_COLOR':
      return /^[0-3]$/.test(value);
    case 'TERM':
    case 'COLORTERM':
      return /^[A-Za-z0-9._+-]{1,64}$/.test(value);
    default:
      return false;
  }
}

/**
 * Build the minimum environment for sandbox and task subprocesses.
 * Runtime metadata is allowlisted; secrets, proxies, shell hooks, loader
 * overrides, package-manager credentials and arbitrary app variables are omitted.
 */
export function sanitizeEnvironmentVariables(baseEnv: NodeJS.ProcessEnv): Record<string, string> {
  const cleanEnv = { ...SAFE_DEFAULTS };
  for (const key of SAFE_ENVIRONMENT_KEYS) {
    const value = baseEnv[key];
    if (typeof value === 'string' && validValue(key, value)) {
      cleanEnv[key] = value;
    }
  }
  return cleanEnv;
}
