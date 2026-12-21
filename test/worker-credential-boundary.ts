import assert from 'node:assert/strict';
import { sanitizeEnvironmentVariables } from '../src/server/sef/childProcessEnvironment.ts';

const env = sanitizeEnvironmentVariables({
  NODE_ENV: 'production',
  PORT: '3000',
  CI: 'true',
  K_SERVICE: 'super-collective',
  K_REVISION: 'super-collective-00042',
  CLOUD_RUN_JOB: 'worker-job',
  GOOGLE_CLOUD_PROJECT: 'super-collective-demo',
  GCP_PROJECT: 'super-collective-demo',
  GOOGLE_CLOUD_REGION: 'us-central1',
  CLOUD_RUN_REGION: 'us-central1',
  NO_COLOR: '1',
  FORCE_COLOR: '2',
  TERM: 'screen-256color',
  COLORTERM: 'truecolor',
  SEF_WORKER_AUTH_TOKEN: 'worker-bearer-secret',
  SEF_SESSION_SECRET: 'control-plane-signing-secret',
  SEF_OPERATOR_PASSCODE: 'operator-passcode-secret',
  GEMINI_API_KEY: 'gemini-provider-secret',
  OPENAI_API_KEY: 'openai-provider-secret',
  DATABASE_URL: 'postgres://user:database-password@db.example.test/control',
  REDIS_URL: 'redis://:redis-password@cache.example.test',
  SUPABASE_URL: 'https://project.supabase.co?apikey=supabase-secret',
  SENTRY_DSN: 'https://public@sentry.example.test/secret-project-key',
  DOCKER_AUTH_CONFIG: '{"auths":{"registry.example.test":{"auth":"registry-secret"}}}',
  NPM_TOKEN: 'npm-secret',
  PIP_INDEX_URL: 'https://user:pip-secret@packages.example.test/simple',
  AWS_PROFILE: 'production',
  AWS_SHARED_CREDENTIALS_FILE: '/root/.aws/credentials',
  GOOGLE_APPLICATION_CREDENTIALS: '/var/run/secrets/google/key.json',
  CLOUDSDK_CONFIG: '/root/.config/gcloud',
  CLOUDSDK_AUTH_ACCESS_TOKEN: 'cloud-access-token',
  HTTP_PROXY: 'http://proxy-user:proxy-password@proxy.example.test:8080',
  HTTPS_PROXY: 'http://proxy-user:proxy-password@proxy.example.test:8080',
  ALL_PROXY: 'socks5://proxy.example.test:1080',
  NO_PROXY: 'metadata.google.internal',
  SSH_AUTH_SOCK: '/run/user/1000/ssh-agent.sock',
  GIT_ASKPASS: '/tmp/credential-helper',
  NODE_OPTIONS: '--require /tmp/inject.js',
  BASH_ENV: '/tmp/bashrc',
  ENV: '/tmp/shellrc',
  PYTHONPATH: '/tmp/python-inject',
  PYTHONHOME: '/tmp/python-home',
  LD_PRELOAD: '/tmp/libinject.so',
  LD_LIBRARY_PATH: '/tmp/injected-libraries',
  DYLD_INSERT_LIBRARIES: '/tmp/injected.dylib',
  KUBECONFIG: '/root/.kube/config',
  DATABASE_PASSWORD: 'database-secret',
  RANDOM_APP_SETTING: 'must-not-cross-boundary',
  HOME: '/root',
  PATH: '/tmp/attacker-bin:/usr/bin',
  TMPDIR: '/tmp/attacker-temp'
});

assert.equal(env.NODE_ENV, 'production');
assert.equal(env.PORT, '3000');
assert.equal(env.CI, 'true');
assert.equal(env.K_SERVICE, 'super-collective');
assert.equal(env.K_REVISION, 'super-collective-00042');
assert.equal(env.CLOUD_RUN_JOB, 'worker-job');
assert.equal(env.GOOGLE_CLOUD_PROJECT, 'super-collective-demo');
assert.equal(env.GCP_PROJECT, 'super-collective-demo');
assert.equal(env.GOOGLE_CLOUD_REGION, 'us-central1');
assert.equal(env.CLOUD_RUN_REGION, 'us-central1');
assert.equal(env.NO_COLOR, '1');
assert.equal(env.FORCE_COLOR, '2');
assert.equal(env.TERM, 'screen-256color');
assert.equal(env.COLORTERM, 'truecolor');
assert.equal(env.PATH, '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin');
assert.equal(env.HOME, '/workspace');
assert.equal(env.TMPDIR, '/tmp');
assert.equal(env.TMP, '/tmp');
assert.equal(env.TEMP, '/tmp');
assert.equal(env.SHELL, '/bin/bash');
assert.equal(env.LANG, 'C.UTF-8');
assert.equal(env.GIT_TERMINAL_PROMPT, '0');
assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');

const blockedNames = [
  'SEF_WORKER_AUTH_TOKEN', 'SEF_SESSION_SECRET', 'SEF_OPERATOR_PASSCODE',
  'GEMINI_API_KEY', 'OPENAI_API_KEY', 'DATABASE_URL', 'REDIS_URL',
  'SUPABASE_URL', 'SENTRY_DSN', 'DOCKER_AUTH_CONFIG', 'NPM_TOKEN',
  'PIP_INDEX_URL', 'AWS_PROFILE', 'AWS_SHARED_CREDENTIALS_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS', 'CLOUDSDK_CONFIG', 'CLOUDSDK_AUTH_ACCESS_TOKEN',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSH_AUTH_SOCK',
  'GIT_ASKPASS', 'NODE_OPTIONS', 'BASH_ENV', 'ENV', 'PYTHONPATH',
  'PYTHONHOME', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES',
  'KUBECONFIG', 'DATABASE_PASSWORD', 'RANDOM_APP_SETTING'
];
for (const name of blockedNames) {
  assert.equal(env[name], undefined, name + ' must not cross the worker boundary');
}
assert.equal(JSON.stringify(env).includes('worker-bearer-secret'), false);
assert.equal(JSON.stringify(env).includes('provider-secret'), false);
assert.equal(JSON.stringify(env).includes('database-password'), false);

const invalidValues = sanitizeEnvironmentVariables({
  NODE_ENV: 'production; require("/tmp/injected")',
  PORT: '65536',
  K_SERVICE: 'service name with spaces',
  GOOGLE_CLOUD_PROJECT: '../attacker/project',
  GOOGLE_CLOUD_REGION: 'us-central1;curl attacker',
  TERM: 'xterm\nBASH_ENV=/tmp/payload',
  FORCE_COLOR: 'true'
});
assert.equal(invalidValues.NODE_ENV, undefined);
assert.equal(invalidValues.PORT, undefined);
assert.equal(invalidValues.K_SERVICE, undefined);
assert.equal(invalidValues.GOOGLE_CLOUD_PROJECT, undefined);
assert.equal(invalidValues.GOOGLE_CLOUD_REGION, undefined);
assert.equal(invalidValues.TERM, 'xterm-256color', 'unsafe TERM input is rejected and the fixed safe default remains');
assert.equal(invalidValues.FORCE_COLOR, '2', 'invalid FORCE_COLOR input is rejected and the fixed safe default remains');

console.log('[PASS] Worker and sandbox subprocess environments contain only validated runtime metadata and fixed safe defaults.');
