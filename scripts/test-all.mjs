// One command for every check: `npm run test:all`
//   1. Redis (docker compose) is up and healthy
//   2. the *_test database exists and is migrated (never the dev or production database)
//   3. lint, type check (src + tests), unit tests, end-to-end tests on the real test database
// Options:  --fresh   drop and recreate the test database first (clean slate)
//           --skip-e2e / --only-e2e   run only part of it
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { testDatabaseUrl } from '../test/scenario/test-db.mjs';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const args = new Set(process.argv.slice(2));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const docker = 'docker';

function run(label, cmd, cmdArgs, env = {}) {
  console.log(`\n━━ ${label} ━━`);
  const started = Date.now();
  const res = spawnSync(cmd, cmdArgs, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  return { label, ok: res.status === 0, seconds };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureRedis() {
  console.log('\n━━ Redis ━━');
  const up = spawnSync(docker, ['compose', 'up', '-d', 'redis'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (up.status !== 0) throw new Error('Could not start Redis. Is Docker Desktop running?');
  for (let i = 0; i < 30; i++) {
    const health = spawnSync(docker, ['inspect', '-f', '{{.State.Health.Status}}', 'institute-platform-redis'], { encoding: 'utf8', shell: process.platform === 'win32' });
    if (health.stdout.trim() === 'healthy') {
      console.log('Redis is healthy.');
      return;
    }
    await sleep(2000);
  }
  throw new Error('Redis did not become healthy in 60 seconds.');
}

async function ensureTestDatabase() {
  console.log('\n━━ Test database ━━');
  const url = new URL(testDatabaseUrl()); // refuses any name that does not end with _test
  const name = url.pathname.slice(1);
  const admin = new URL(url.toString());
  admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const exists = (await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount > 0;
    if (exists && args.has('--fresh')) {
      await client.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [name]);
      await client.query(`DROP DATABASE "${name}"`);
      console.log(`Dropped ${name}.`);
    }
    if (!exists || args.has('--fresh')) {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`Created ${name}.`);
    } else {
      console.log(`${name} exists.`);
    }
  } finally {
    await client.end();
  }
  const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: url.toString(), PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
  if (migrate.status !== 0) throw new Error('prisma migrate deploy failed on the test database.');
}

const results = [];
try {
  if (!args.has('--skip-e2e') || args.has('--only-e2e')) await ensureRedis();
  await ensureTestDatabase();
} catch (error) {
  console.error(`\n✖ ${error.message}`);
  process.exit(1);
}

const only = args.has('--only-e2e');
if (!only) {
  results.push(run('Lint', npm, ['run', 'lint']));
  results.push(run('Type check (src + tests)', npm, ['run', 'typecheck']));
  results.push(run('Unit tests', npm, ['test']));
}
if (!args.has('--skip-e2e')) {
  results.push(run('End-to-end tests (real database)', npm, ['run', 'test:e2e'], { SCENARIO_SKIP_MIGRATE: '1' }));
}

console.log('\n━━ Summary ━━');
for (const r of results) console.log(`${r.ok ? '✔' : '✖'} ${r.label} (${r.seconds}s)`);
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `\n${failed.length} step(s) failed.` : '\nAll checks passed.');
process.exit(failed.length ? 1 : 0);
