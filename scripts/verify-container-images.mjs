import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(path, 'utf8');
const [workflow, backend, frontend, assets, assetsManifest, frontendCaddy, assetsCaddy, caddyDeployment] = await Promise.all([
  read('.github/workflows/container-images.yml'),
  read('Dockerfile'),
  read('Dockerfile.frontend'),
  read('Dockerfile.assets'),
  read('public/assets-manifest.json'),
  read('docker/caddy/frontend.Caddyfile'),
  read('docker/caddy/assets.Caddyfile'),
  read('docs/deployment/caddy-cloudflare-vps.md'),
]);

for (const [image, dockerfile] of [
  ['backend', 'Dockerfile'],
  ['frontend', 'Dockerfile.frontend'],
  ['assets', 'Dockerfile.assets'],
]) {
  assert.match(workflow, new RegExp(`image: ${image}\\s+dockerfile: ${dockerfile.replaceAll('.', '\\.')}\\b`));
}
assert.match(workflow, /on:\s+pull_request:\s+branches: \[dev, main\]\s+workflow_call:[\s\S]*?version:[\s\S]*?tag:[\s\S]*?sha:[\s\S]*?workflow_run:\s+workflows: \[Validate\]\s+branches: \[dev\]\s+types: \[completed\]\s+workflow_dispatch:\s+inputs:\s+tag:/);
const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
assert.doesNotMatch(triggers, /^\s+push:/m, 'images are published only by a release call, a manual release run or a green Validate run on dev');
assert.doesNotMatch(workflow, /(?:marketdesk|backend|frontend|assets)-v\*/, 'component tags no longer publish images');
assert.doesNotMatch(workflow, /:main\b/, ':main no longer moves');
assert.match(workflow, /BASELINE_TAG: v0\.21\.1/);
assert.match(workflow, /packages: write/);
assert.match(workflow, /MARKETDESK_RELEASE_TAG=\$\{\{ steps\.metadata\.outputs\.release-tag \}\}/);
assert.match(workflow, /push: \$\{\{ steps\.metadata\.outputs\.push == 'true' \}\}/);
assert.match(workflow, /pull-request\)\s+tags="\$\{image\}:pr-build"\s+push=false/);
assert.match(workflow, /release\)\s+tags="\$\{image\}:\$\{TAG\}"/);
assert.match(workflow, /dev\)\s+# [^\n]*\n\s+tags="\$\{image\}:sha-\$\{REVISION::12\}"/);
for (const block of workflow.match(/concurrency:[\s\S]*?cancel-in-progress: [a-z]+/g)) {
  assert.match(block, /cancel-in-progress: false$/, 'no publication is ever cancelled');
}
assert.equal((workflow.match(/persist-credentials: false/g) ?? []).length, (workflow.match(/uses: actions\/checkout@/g) ?? []).length);
for (const uses of workflow.match(/uses: \S+/g)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned by SHA`);
for (const run of workflow.match(/run: \|[\s\S]*?(?=\n {6}- name:|\n {2}[a-z-]+:\n|$)/g)) {
  assert.doesNotMatch(run, /\$\{\{/, 'event and input values reach run blocks only through env');
}
assert.match(workflow, /promote-dev:[\s\S]*?needs: \[resolve, build\][\s\S]*?if: \$\{\{ needs\.resolve\.outputs\.channel == 'dev' \}\}[\s\S]*?git\/ref\/heads\/dev/);
assert.match(workflow, /run: node scripts\/promote-container-images\.mjs "\$REVISION"/);
const promotion = await read('scripts/promote-container-images.mjs');
assert.match(promotion, /all :dev aliases reconciled/);
assert.doesNotMatch(promotion, /:main|:v\$|vX/);
assert.match(promotion, /complete-set reconciliation failed/);
assert.match(promotion, /imagetools', 'create', '--tag', tag, source/);
assert.doesNotMatch(promotion, /gh', \['api'|--method', 'DELETE'/);
assert.doesNotMatch(workflow.match(/- name: Resolve image tags[\s\S]*?- name: Build and publish/)[0], /tags="[^"]*:dev"/, 'builds never move :dev');
assert.match(backend, /USER nodejs/);
assert.match(backend, /dist\/backend\/main\.js/);
assert.match(backend, /localhost:3000\/health/);
assert.match(frontend, /npm run build:frontend/);
assert.match(frontend, /dist\/frontend\//);
assert.match(frontend, /FROM caddy:2\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}/);
assert.match(assets, /FROM caddy:2\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}/);
assert.doesNotMatch(frontend + assets, /nginx/i);
assert.match(frontendCaddy, /root \* \/srv/);
assert.match(frontendCaddy, /try_files \{path\} \{path\}\/ \/index\.html/);
assert.match(frontendCaddy, /file_server/);
assert.match(assets, /marketdesk-mark\.svg/);
assert.match(assets, /favicon-32x32\.png/);
assert.match(assets, /apple-touch-icon\.png/);
assert.match(assets, /assets-manifest\.json/);
assert.match(assetsManifest, /"component":\s*"assets"/);
assert.match(assetsManifest, /"tagPrefix":\s*"v"/);
assert.match(assets, /marketdesk-mark\.svg \\| exit 1/);
assert.match(assetsCaddy, /file_server/);
assert.match(assetsCaddy, /Access-Control-Allow-Origin/);
const deploymentGuide = await read('docs/deployment/container-images.md');
assert.match(deploymentGuide, /Recommended current VPS deployment[\s\S]*host Caddy[\s\S]*127\.0\.0\.1:3000/);
assert.match(deploymentGuide, /Optional future split-image deployment[\s\S]*frontend[\s\S]*assets[\s\S]*127\.0\.0\.1:3001:8080[\s\S]*127\.0\.0\.1:3002:8080/);
assert.match(deploymentGuide, /never bind the static services to `0\.0\.0\.0` or public interfaces/i);
assert.match(caddyDeployment, /host proxies to the combined Compose `app` image bound to loopback at `127\.0\.0\.1:3000`/);
console.log('Container image workflow and runtime contracts verified.');
