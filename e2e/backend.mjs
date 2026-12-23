// Local backend for the E2E golden path. No real Supabase project is involved:
// a throwaway Postgres with the Fish MRP migrations, PostgREST in front of it,
// and a small gateway that stands in for Supabase Auth and Storage.
// Auth accepts the fixture password for a seeded e-mail; Storage writes the
// object row as the signed-in user, so the real storage policies decide.
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORK = mkdtempSync(path.join(tmpdir(), 'fish-e2e-'));
const PG_PORT = '55435', REST_PORT = 55436, PORT = 55437;
const SECRET = randomBytes(32).toString('hex');
const PASSWORD = 'e2e-fixture';
const env = { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', PGOPTIONS: '-c client_min_messages=warning' };
const run = (cmd, args) => execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const PSQL = ['-h', WORK, '-p', PG_PORT, '-U', 'postgres', '-d', 'fish', '-v', 'ON_ERROR_STOP=1', '-q', '-At'];
const psql = (...args) => run('psql', [...PSQL, ...args]);

run('initdb', ['-D', `${WORK}/data`, '-U', 'postgres', '--auth=trust', '--locale=C', '--encoding=UTF8']);
execFileSync('pg_ctl', ['-D', `${WORK}/data`, '-o', `-p ${PG_PORT} -k ${WORK} -c wal_level=logical`, '-l', `${WORK}/log`, '-w', 'start'], { env, stdio: 'ignore' });
run('createdb', ['-h', WORK, '-p', PG_PORT, '-U', 'postgres', 'fish']);
psql('-f', `${ROOT}/supabase/tests/fish/00_stub.sql`);
for (const v of [12, 13, 14, 27, 28, 29, 30, 31, 32, 33, 34, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 72, 71, 73, 74, 75, 76]) psql('-f', `${ROOT}/supabase/migration_v${v}.sql`);
psql('-f', `${ROOT}/supabase/tests/fish/01_seed.sql`);
psql('-f', `${ROOT}/e2e/seed.sql`);
// v51 and v56 seed their master lists for companies that have Fish MRP, so
// they run again once the seed has made them.
psql('-f', `${ROOT}/supabase/migration_v51.sql`);
psql('-f', `${ROOT}/supabase/migration_v56.sql`);

writeFileSync(`${WORK}/rest.conf`, `db-uri = "host=${WORK} port=${PG_PORT} user=authenticator dbname=fish"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "${SECRET}"
server-host = "127.0.0.1"
server-port = ${REST_PORT}
log-level = "error"
`);
const rest = spawn('postgrest', [`${WORK}/rest.conf`], { env, stdio: 'ignore' });

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(user) {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 7200 })}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}
function verify(req) {
  const t = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const [h, p, s] = t.split('.');
  if (!s || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  return JSON.parse(Buffer.from(p, 'base64url'));
}
const users = JSON.parse(psql('-c', "SELECT json_agg(json_build_object('id', id, 'email', email)) FROM user_profiles"));
const asUser = u => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });

http.createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  const json = (status, body) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://x');
  const claims = verify(req);
  try {
    if (url.pathname === '/health') return json(200, { ok: true });
    if (url.pathname === '/auth/v1/token') {
      const { email, password } = JSON.parse(body);
      const u = users.find(x => x.email === email);
      if (!u || password !== PASSWORD) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
      return json(200, { access_token: sign(u), token_type: 'bearer', expires_in: 7200, refresh_token: 'e2e', user: asUser(u) });
    }
    if (url.pathname === '/auth/v1/user') return claims ? json(200, asUser({ id: claims.sub, email: claims.email })) : json(401, {});
    if (url.pathname.startsWith('/auth/v1/')) return json(200, {});
    if (url.pathname.startsWith('/storage/v1/object/') && req.method === 'POST') {
      if (!claims) return json(401, {});
      const [bucket, ...name] = decodeURIComponent(url.pathname.slice('/storage/v1/object/'.length)).split('/');
      const q = v => `'${v.replaceAll("'", "''")}'`;
      psql('-c', 'SET ROLE authenticated', '-c', `SELECT set_config('request.jwt.claim.sub', ${q(claims.sub)}, false)`,
        '-c', `INSERT INTO storage.objects (bucket_id, name) VALUES (${q(bucket)}, ${q(name.join('/'))})`);
      return json(200, { Id: 'x', Key: `${bucket}/${name.join('/')}` });
    }
    if (url.pathname.startsWith('/rest/v1')) {
      const headers = { ...req.headers, host: `127.0.0.1:${REST_PORT}` };
      if (!claims) delete headers.authorization;
      const up = http.request({ host: '127.0.0.1', port: REST_PORT, method: req.method, path: req.url.slice('/rest/v1'.length) || '/', headers }, r => {
        const h = { ...r.headers, ...cors };
        res.writeHead(r.statusCode, h);
        r.pipe(res);
      });
      up.on('error', () => json(502, {}));
      return up.end(body);
    }
    return json(404, {});
  } catch (e) { return json(403, { message: String(e.message).slice(0, 200) }); }
}).listen(PORT, '127.0.0.1');

const stop = () => {
  rest.kill();
  try { execFileSync('pg_ctl', ['-D', `${WORK}/data`, '-m', 'immediate', 'stop'], { stdio: 'ignore' }); } catch { /* already down */ }
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
