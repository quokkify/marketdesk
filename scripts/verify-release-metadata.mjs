#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  BASELINE_RELEASE_TAG,
  assertReleaseAssociation,
  assertExistingProjectIdentity,
  buildReleaseComposeArgs,
  buildReleaseComposeEnvironment,
  createImmutableReleaseContext,
  createReleaseEnvironmentSnapshot,
  deriveReleaseProjectName,
  parseExistingProjectInspection,
  releaseUsesExternalDatabase,
  resolveCheckoutRelease,
  resolveCheckoutReleaseTag,
} from './compose-release.mjs';

const tempRoot = mkdtempSync(join(tmpdir(), 'marketdesk-release-metadata-'));
const gitDir = join(tempRoot, 'git');
const composeDir = join(tempRoot, 'compose');

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
  return result.stdout.trim();
}

try {
  const canonicalArgs = [
    'compose',
    '--project-directory', resolve('.'),
    '--project-name', deriveReleaseProjectName('.'),
    '-f', resolve('docker-compose.yml'),
    'up', '--build', '--detach',
  ];
  assert.deepEqual(buildReleaseComposeArgs(['up']), canonicalArgs);
  assert.deepEqual(buildReleaseComposeArgs(['up', '-d']), canonicalArgs);
  assert.deepEqual(buildReleaseComposeArgs(['up', '--detach']), canonicalArgs);
  assert.deepEqual(
    buildReleaseComposeArgs(['up'], '.', undefined, undefined, true),
    [...canonicalArgs, '--scale', 'postgres=0'],
  );
  assert.deepEqual(
    buildReleaseComposeArgs(
      ['up'],
      '.',
      '/tmp/immutable-release/docker-compose.yml',
      '/tmp/immutable-release/deployment.env',
    ),
    [
      ...canonicalArgs.slice(0, 5),
      '--env-file', '/tmp/immutable-release/deployment.env',
      ...canonicalArgs.slice(5).map((value) => value === resolve('docker-compose.yml')
        ? '/tmp/immutable-release/docker-compose.yml'
        : value),
    ],
  );
  for (const rejected of [
    ['config'], ['build'], ['up', '--build=false'], ['up', '--no-build'],
    ['up', '-f', '/tmp/alternate.yml'], ['up', 'app'],
  ]) {
    assert.throws(() => buildReleaseComposeArgs(rejected), /Usage:/);
  }

  const databaseModeEnv = join(tempRoot, 'database-mode.env');
  writeFileSync(databaseModeEnv, 'DATABASE_URL=\nDB_SSL_MODE=disable\n', { mode: 0o600 });
  assert.equal(releaseUsesExternalDatabase(databaseModeEnv), false);
  writeFileSync(
    databaseModeEnv,
    'DATABASE_URL=postgresql://managed.example.invalid/marketdesk\nDB_SSL_MODE=verify-full\n',
    { mode: 0o600 },
  );
  assert.equal(releaseUsesExternalDatabase(databaseModeEnv), true);

  const referencedEnvironment = join(tempRoot, 'referenced.env');
  writeFileSync(
    referencedEnvironment,
    'DATABASE_URL=${RELEASE_DATABASE_URL}\nDB_SSL_MODE=$RELEASE_DB_SSL_MODE\n',
    { mode: 0o600 },
  );
  assert.throws(
    () => releaseUsesExternalDatabase(referencedEnvironment),
    /DATABASE_URL, DB_SSL_MODE/,
  );
  assert.throws(
    () => buildReleaseComposeEnvironment(
      'backend-v0.10.0',
      {
        RELEASE_DATABASE_URL: 'postgresql://ambient.example.invalid/marketdesk',
        RELEASE_DB_SSL_MODE: 'disable',
      },
      undefined,
      referencedEnvironment,
    ),
    /DATABASE_URL, DB_SSL_MODE/,
  );
  writeFileSync(
    referencedEnvironment,
    'DATABASE_URL=\nLITERAL_DOLLAR=$${NOT_AN_INTERPOLATION}\n',
    { mode: 0o600 },
  );
  assert.equal(releaseUsesExternalDatabase(referencedEnvironment), false);
  assert.doesNotThrow(() => buildReleaseComposeEnvironment(
    'backend-v0.10.0',
    {},
    undefined,
    referencedEnvironment,
  ));

  assert.doesNotThrow(() => assertExistingProjectIdentity('hermes-marketdesk', undefined));
  assert.doesNotThrow(() => assertExistingProjectIdentity('hermes-marketdesk', 'hermes-marketdesk'));
  assert.throws(
    () => assertExistingProjectIdentity('hermes-marketdesk', 'redirected-project'),
    /aborting before volume or container mutation/,
  );
  assert.equal(
    parseExistingProjectInspection({ status: 1, stdout: '', stderr: 'Error: No such object: marketdesk-app' }),
    undefined,
  );
  assert.equal(
    parseExistingProjectInspection({ status: 0, stdout: 'hermes-marketdesk\n', stderr: '' }),
    'hermes-marketdesk',
  );
  for (const invalidLabel of ['', '\n', '<no value>\n', 'Invalid Project\n']) {
    assert.throws(
      () => parseExistingProjectInspection({ status: 0, stdout: invalidLabel, stderr: '' }),
      /missing a valid Compose project label/,
    );
  }
  for (const diagnostic of [
    'permission denied',
    'permission denied while checking; No such container: marketdesk-app',
    'No such container: another-app',
  ]) {
    assert.throws(
      () => parseExistingProjectInspection({ status: 1, stdout: '', stderr: diagnostic }),
      /Unable to verify/,
    );
  }

  const composeEnvironment = buildReleaseComposeEnvironment('backend-v0.10.0', {
    PATH: process.env.PATH,
    COMPOSE_FILE: '/tmp/alternate.yml',
    COMPOSE_PATH_SEPARATOR: ':',
    COMPOSE_PROJECT_NAME: 'alternate',
    COMPOSE_PROFILES: 'alternate',
    COMPOSE_ENV_FILES: '/tmp/alternate.env',
    COMPOSE_DISABLE_ENV_FILE: '1',
    COMPOSE_FUTURE_OVERRIDE: 'must-not-survive',
  });
  assert.equal(composeEnvironment.MARKETDESK_RELEASE_TAG, 'backend-v0.10.0');
  assert.equal(
    Object.keys(composeEnvironment).some((name) => name.startsWith('COMPOSE_')),
    false,
    'inherited Compose control variables must not override the canonical release deployment',
  );

  const interpolationDir = join(tempRoot, 'interpolation-contract');
  const interpolationEnv = join(interpolationDir, 'deployment.env');
  mkdirSync(interpolationDir);
  writeFileSync(
    join(interpolationDir, 'docker-compose.yml'),
    'x-contract: "${SNAPSHOT_VALUE:-${NESTED_VALUE:-fallback}} $BARE_VALUE $${DOCKER_HOST}"\n',
  );
  writeFileSync(interpolationEnv, 'SNAPSHOT_VALUE=snapshot\n', { mode: 0o600 });
  const isolatedEnvironment = buildReleaseComposeEnvironment(
    'backend-v0.10.0',
    {
      PATH: process.env.PATH,
      DOCKER_HOST: 'unix:///preserved-docker.sock',
      SNAPSHOT_VALUE: 'ambient-snapshot',
      NESTED_VALUE: 'ambient-nested',
      BARE_VALUE: 'ambient-bare',
      UNRELATED_TRANSPORT_VALUE: 'preserved',
    },
    interpolationDir,
    interpolationEnv,
  );
  assert.equal(isolatedEnvironment.SNAPSHOT_VALUE, undefined);
  assert.equal(isolatedEnvironment.NESTED_VALUE, undefined);
  assert.equal(isolatedEnvironment.BARE_VALUE, undefined);
  assert.equal(isolatedEnvironment.DOCKER_HOST, 'unix:///preserved-docker.sock');
  assert.equal(isolatedEnvironment.UNRELATED_TRANSPORT_VALUE, 'preserved');
  assert.equal(isolatedEnvironment.MARKETDESK_RELEASE_TAG, 'backend-v0.10.0');
  assert.equal(isolatedEnvironment.MARKETDESK_BUILD_CONTEXT, interpolationDir);
  assert.equal(isolatedEnvironment.MARKETDESK_ENV_FILE, interpolationEnv);


  mkdirSync(gitDir);
  mkdirSync(composeDir);
  const redirectedDir = join(tempRoot, 'redirected');
  mkdirSync(redirectedDir);
  for (const override of [
    'COMPOSE_PROJECT_NAME=redirected-project',
    'COMPOSE_PROFILES=unexpected',
    'export COMPOSE_FILE=/tmp/alternate.yml',
    '  COMPOSE_FUTURE_CONTROL = enabled',
  ]) {
    writeFileSync(join(redirectedDir, '.env'), `${override}\n`);
    assert.throws(
      () => deriveReleaseProjectName(redirectedDir),
      /forbids COMPOSE_\* control variables in \.env/,
    );
  }
  writeFileSync(join(redirectedDir, '.env'), '# COMPOSE_PROFILES=commented\nAPP_SETTING=ok\n');
  assert.equal(deriveReleaseProjectName(redirectedDir), 'redirected');

  run('git', ['init', '--quiet'], gitDir);
  run('git', ['config', 'user.name', 'MarketDesk CI'], gitDir);
  run('git', ['config', 'user.email', 'ci@example.invalid'], gitDir);
  writeFileSync(join(gitDir, 'artifact.txt'), 'release\n');
  run('git', ['add', 'artifact.txt'], gitDir);
  run('git', ['commit', '--quiet', '-m', 'release'], gitDir);
  run('git', ['tag', 'backend-v0.10.0'], gitDir);
  const release = resolveCheckoutRelease(gitDir);
  assert.match(release.commit, /^[0-9a-f]{40}$/);
  assert.equal(release.tag, 'backend-v0.10.0');
  assert.equal(resolveCheckoutReleaseTag(gitDir), 'backend-v0.10.0');
  run('git', ['tag', 'backend-v0.10.1'], gitDir);
  assert.throws(
    () => resolveCheckoutReleaseTag(gitDir),
    /requires exactly one valid MarketDesk release tag/,
  );
  run('git', ['tag', '--delete', 'backend-v0.10.1'], gitDir);
  assert.doesNotThrow(() => assertReleaseAssociation(release, gitDir));
  run('git', ['tag', '--delete', 'backend-v0.10.0'], gitDir);
  assert.throws(
    () => assertReleaseAssociation(release, gitDir),
    /tag association changed/,
  );
  run('git', ['tag', 'backend-v0.10.0'], gitDir);

  const immutable = createImmutableReleaseContext(release.commit, gitDir);
  assert.equal(readFileSync(join(immutable.context, 'artifact.txt'), 'utf8'), 'release\n');
  writeFileSync(join(gitDir, '.env'), 'APP_SETTING=release\n', { mode: 0o600 });
  const releaseEnvFile = createReleaseEnvironmentSnapshot(immutable.root, gitDir);
  assert.equal(readFileSync(releaseEnvFile, 'utf8'), 'APP_SETTING=release\n');
  assert.equal(statSync(releaseEnvFile).mode & 0o777, 0o600);
  writeFileSync(join(gitDir, '.env'), 'APP_SETTING=mutated\n', { mode: 0o600 });
  assert.equal(
    readFileSync(releaseEnvFile, 'utf8'),
    'APP_SETTING=release\n',
    'the deployment environment snapshot must not follow checkout mutations',
  );
  rmSync(join(gitDir, '.env'));
  writeFileSync(join(gitDir, 'artifact.txt'), 'dirty release\n');
  assert.equal(
    readFileSync(join(immutable.context, 'artifact.txt'), 'utf8'),
    'release\n',
    'the release context must remain pinned after checkout mutation',
  );
  rmSync(immutable.root, { recursive: true, force: true });
  assert.throws(
    () => resolveCheckoutReleaseTag(gitDir),
    /requires a clean checkout with no tracked or untracked changes/,
  );
  run('git', ['restore', 'artifact.txt'], gitDir);
  writeFileSync(join(gitDir, 'untracked.txt'), 'dirty release\n');
  assert.throws(
    () => resolveCheckoutReleaseTag(gitDir),
    /requires a clean checkout with no tracked or untracked changes/,
  );
  rmSync(join(gitDir, 'untracked.txt'));

  writeFileSync(join(gitDir, 'artifact.txt'), 'after release\n');
  run('git', ['add', 'artifact.txt'], gitDir);
  run('git', ['commit', '--quiet', '-m', 'after release'], gitDir);
  assert.throws(
    () => resolveCheckoutReleaseTag(gitDir),
    /requires HEAD to be checked out at an exact MarketDesk release tag/,
  );
  run('git', ['tag', 'backend-v01.10.0'], gitDir);
  assert.throws(() => resolveCheckoutReleaseTag(gitDir), /Invalid MarketDesk release tag/);

  assert.equal(BASELINE_RELEASE_TAG, 'v0.21.1');
  const schemeDir = join(tempRoot, 'single-version-scheme');
  mkdirSync(schemeDir);
  run('git', ['init', '--quiet', '-b', 'main'], schemeDir);
  run('git', ['config', 'user.name', 'MarketDesk CI'], schemeDir);
  run('git', ['config', 'user.email', 'ci@example.invalid'], schemeDir);
  run('git', ['config', 'tag.gpgsign', 'false'], schemeDir);
  const commitAt = (message) => {
    writeFileSync(join(schemeDir, 'artifact.txt'), `${message}\n`);
    run('git', ['add', 'artifact.txt'], schemeDir);
    run('git', ['commit', '--quiet', '-m', message], schemeDir);
    return run('git', ['rev-parse', 'HEAD'], schemeDir);
  };
  const checkout = (ref) => run('git', ['checkout', '--quiet', '--detach', ref], schemeDir);
  const legacy = commitAt('legacy');
  run('git', ['tag', 'v1.0.0'], schemeDir);
  run('git', ['switch', '--quiet', '-c', 'side'], schemeDir);
  commitAt('side work before the baseline');
  run('git', ['tag', 'v0.30.0'], schemeDir);
  run('git', ['switch', '--quiet', 'main'], schemeDir);
  commitAt('baseline');
  for (const tag of ['v0.21.1', 'backend-v0.21.1', 'frontend-v0.21.1', 'assets-v0.21.1']) {
    run('git', ['tag', tag], schemeDir);
  }
  const releaseCommit = commitAt('release 0.22.0');
  run('git', ['tag', 'v0.22.0'], schemeDir);

  checkout('v0.22.0');
  assert.deepEqual(resolveCheckoutRelease(schemeDir), { commit: releaseCommit, tag: 'v0.22.0' });
  assert.doesNotThrow(() => assertReleaseAssociation({ commit: releaseCommit, tag: 'v0.22.0' }, schemeDir));
  checkout('v0.21.1');
  assert.equal(
    resolveCheckoutReleaseTag(schemeDir),
    'v0.21.1',
    'the baseline commit deploys under its canonical tag, not its historical component tags',
  );
  run('git', ['tag', '--delete', 'v0.21.1'], schemeDir);
  assert.equal(
    resolveCheckoutReleaseTag(schemeDir),
    'backend-v0.21.1',
    'a historical backend tag stays deployable for rollback',
  );
  checkout('v0.22.0');
  assert.throws(
    () => resolveCheckoutReleaseTag(schemeDir),
    /requires the baseline tag v0\.21\.1; fetch the release tags/,
  );
  checkout('backend-v0.21.1');
  run('git', ['tag', 'v0.21.1'], schemeDir);
  checkout('v1.0.0');
  assert.equal(run('git', ['rev-parse', 'HEAD'], schemeDir), legacy);
  assert.throws(
    () => resolveCheckoutReleaseTag(schemeDir),
    /Release tag v1\.0\.0 does not descend from the baseline v0\.21\.1/,
  );
  checkout('v0.30.0');
  assert.throws(
    () => resolveCheckoutReleaseTag(schemeDir),
    /Release tag v0\.30\.0 does not descend from the baseline v0\.21\.1/,
  );
  checkout('v0.22.0');
  run('git', ['tag', 'backend-v0.23.0'], schemeDir);
  assert.throws(
    () => resolveCheckoutReleaseTag(schemeDir),
    /requires exactly one valid MarketDesk release tag/,
    'tags of two versions on one commit are ambiguous',
  );
  run('git', ['tag', '--delete', 'backend-v0.23.0'], schemeDir);
  run('git', ['tag', 'v0.22.1'], schemeDir);
  assert.throws(() => resolveCheckoutReleaseTag(schemeDir), /requires exactly one valid MarketDesk release tag/);
  run('git', ['tag', '--delete', 'v0.22.1'], schemeDir);
  const canonicalRelease = { commit: releaseCommit, tag: 'v0.22.0' };
  run('git', ['tag', 'marketdesk-v0.22.0'], schemeDir);
  assert.doesNotThrow(
    () => assertReleaseAssociation(canonicalRelease, schemeDir),
    'a historical tag of the same version does not displace the canonical tag',
  );
  run('git', ['tag', '--delete', 'marketdesk-v0.22.0', 'v0.22.0'], schemeDir);
  assert.throws(() => assertReleaseAssociation(canonicalRelease, schemeDir), /tag association changed/);
  run('git', ['tag', 'v01.22.0'], schemeDir);
  assert.throws(() => resolveCheckoutReleaseTag(schemeDir), /Invalid MarketDesk release tag: v01\.22\.0/);

  const immutableComposeDir = join(tempRoot, 'immutable-compose');
  mkdirSync(join(immutableComposeDir, 'src/backend/persistence/migrations'), { recursive: true });
  copyFileSync(resolve('docker-compose.yml'), join(immutableComposeDir, 'docker-compose.yml'));
  writeFileSync(
    join(composeDir, '.env'),
    [
      'DATABASE_URL=',
      'DB_SSL_MODE=disable',
      'DB_PASSWORD=compose-probe-password',
      'JWT_SECRET=compose-probe-jwt-secret',
      'HERMES_API_KEY=compose-probe-hermes-key',
      'MARKETPLACE_CREDENTIALS_KEY=compose-probe-credentials-key',
    ].join('\n'),
    { mode: 0o600 },
  );
  const rendered = JSON.parse(run(
    'docker',
    [
      'compose',
      '--project-directory', composeDir,
      '--project-name', 'compose',
      '--env-file', join(composeDir, '.env'),
      '-f', join(immutableComposeDir, 'docker-compose.yml'),
      'config', '--format', 'json',
    ],
    composeDir,
    buildReleaseComposeEnvironment(
      'backend-v0.10.0',
      {
        ...process.env,
        DATABASE_URL: 'postgresql://wrong.example.invalid/ambient',
        DB_HOST: 'wrong-db-host.example.invalid',
        DB_SSL_MODE: 'verify-full',
      },
      immutableComposeDir,
      join(composeDir, '.env'),
    ),
  ));
  assert.equal(rendered.services.app.environment.DATABASE_URL, '');
  assert.equal(rendered.services.migrate.environment.DATABASE_URL, '');
  assert.equal(rendered.services.app.environment.DB_HOST, 'postgres');
  assert.equal(rendered.services.migrate.environment.DB_HOST, 'postgres');
  assert.equal(rendered.services.app.environment.DB_SSL_MODE, 'disable');
  assert.equal(rendered.services.migrate.environment.DB_SSL_MODE, 'disable');
  for (const serviceName of ['app', 'upload-storage-init']) {
    assert.equal(
      rendered.services[serviceName].build.args.MARKETDESK_RELEASE_TAG,
      'backend-v0.10.0',
      `${serviceName} must receive the exact release tag as a build argument`,
    );
  }
  assert.equal(
    rendered.services.app.environment.MARKETDESK_RELEASE_TAG,
    undefined,
    'runtime environment must not be able to relabel the built artifact',
  );
  assert.equal(rendered.services.app.build.context, immutableComposeDir);
  assert.equal(
    rendered.services.postgres.volumes.some(
      (volume) => volume.target === '/docker-entrypoint-initdb.d',
    ),
    false,
    'fresh PostgreSQL must not execute migrations from the mutable project checkout',
  );
  const uploadMount = rendered.services.app.volumes.find((volume) => volume.target === '/app/uploads');
  assert.equal(uploadMount.source, join(composeDir, 'uploads'));

  const dockerfile = readFileSync(resolve('Dockerfile'), 'utf8');
  assert.ok(dockerfile.startsWith('ARG MARKETDESK_RELEASE_TAG=""\n'));
  const runtimeStage = dockerfile.slice(dockerfile.indexOf('# Stage 2: Runtime'));
  const runtimeArg = runtimeStage.indexOf('ARG MARKETDESK_RELEASE_TAG');
  const runtimeFile = runtimeStage.indexOf("RUN printf '%s' \"${MARKETDESK_RELEASE_TAG}\" > /app/.marketdesk-release-tag");
  assert.ok(runtimeArg >= 0, 'runtime stage must consume the release-tag build argument');
  assert.ok(runtimeFile > runtimeArg, 'runtime image must persist the release tag in an artifact file');
  assert.doesNotMatch(runtimeStage, /ENV[^\n]*MARKETDESK_RELEASE_TAG/);
  const exampleEnv = readFileSync(resolve('.env.example'), 'utf8');
  assert.doesNotMatch(exampleEnv, /^MARKETDESK_RELEASE_TAG=/m);

  console.log('Release tag metadata contract verified.');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
