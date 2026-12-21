export interface RuntimePersistenceEnvironment {
  NODE_ENV?: string;
  K_SERVICE?: string;
  SEF_ALLOW_EPHEMERAL_STATE?: string;
}

/**
 * Cloud Run sets K_SERVICE for managed service instances. The current control-plane
 * database, identities, worktrees, and artifacts are instance-local, so production
 * startup is blocked unless the operator explicitly selects disposable evaluation.
 */
export function assertCloudRunPersistencePolicy(
  env: RuntimePersistenceEnvironment = process.env
): void {
  const isCloudRun = typeof env.K_SERVICE === 'string' && env.K_SERVICE.trim().length > 0;
  const isProduction = env.NODE_ENV === 'production';

  if (isCloudRun && isProduction && env.SEF_ALLOW_EPHEMERAL_STATE !== 'true') {
    throw new Error(
      'PERSIST-01 release gate: Cloud Run production startup requires durable shared persistence. ' +
      'The current SQLite WAL database, signing identities, worktrees, and artifacts are instance-local. ' +
      'SEF_ALLOW_EPHEMERAL_STATE=true is reserved for explicitly approved disposable, single-instance evaluation.'
    );
  }
}
