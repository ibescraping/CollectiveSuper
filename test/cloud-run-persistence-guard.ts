import assert from 'node:assert/strict';
import { assertCloudRunPersistencePolicy } from '../src/server/sef/runtimeReadiness.ts';

assert.doesNotThrow(() => assertCloudRunPersistencePolicy({ NODE_ENV: 'development', K_SERVICE: 'demo' }));
assert.doesNotThrow(() => assertCloudRunPersistencePolicy({ NODE_ENV: 'production' }));
assert.throws(
  () => assertCloudRunPersistencePolicy({ NODE_ENV: 'production', K_SERVICE: 'super-collective' }),
  /PERSIST-01 release gate/
);
assert.throws(
  () => assertCloudRunPersistencePolicy({
    NODE_ENV: 'production',
    K_SERVICE: 'super-collective',
    SEF_ALLOW_EPHEMERAL_STATE: 'false'
  }),
  /PERSIST-01 release gate/
);
assert.doesNotThrow(() => assertCloudRunPersistencePolicy({
  NODE_ENV: 'production',
  K_SERVICE: 'super-collective',
  SEF_ALLOW_EPHEMERAL_STATE: 'true'
}));

console.log('[PASS] Cloud Run production startup requires durable state or explicit disposable-evaluation opt-in.');
