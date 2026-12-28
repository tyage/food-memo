import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseConfig = null;

export async function getFirebaseConfig() {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = await fs.readFile(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8');
    const cfg = JSON.parse(raw);
    if (cfg?.projectId) {
      cachedFirebaseConfig = {
        projectId: cfg.projectId,
        firestoreDatabaseId: cfg.firestoreDatabaseId || '(default)',
        upstreamHost: `${cfg.projectId}.firebaseapp.com`
      };
      return cachedFirebaseConfig;
    }
  } catch {
    // Fallback if config cannot be read
  }
  return null;
}

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

async function getFirebasePublicCerts(forceRefresh = false) {
  if (!forceRefresh && cachedCerts && Date.now() < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase auth certificates (${res.status})`);
  }
  const certs = await res.json();
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = certs;
  cachedCertsExpiresAt = Date.now() + Math.max(60, maxAgeSec - 30) * 1000;
  return certs;
}

function decodeBase64UrlJson(segment) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

export function extractBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const cfg = await getFirebaseConfig();
  if (!cfg?.projectId) return null;

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    return null;
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') return null;

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = Buffer.from(parts[2], 'base64url');
  if (!verifier.verify(certPem, sigBuf)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== cfg.projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${cfg.projectId}`) return null;
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (payload.email_verified !== true || typeof payload.email !== 'string') return null;

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name : '',
    idToken
  };
}

export async function checkUserApproval(authUser) {
  if (!authUser) return { approved: false, isAdmin: false };
  if (ADMIN_EMAIL && authUser.email === ADMIN_EMAIL) {
    return { approved: true, isAdmin: true };
  }

  const cfg = await getFirebaseConfig();
  if (!cfg) return { approved: false, isAdmin: false };

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
  const headers = { Authorization: `Bearer ${authUser.idToken}` };

  try {
    const adminRes = await fetch(
      `${baseUrl}/admins/${encodeURIComponent(authUser.email)}`,
      { headers }
    );
    if (adminRes.ok) {
      return { approved: true, isAdmin: true };
    }

    const allowRes = await fetch(
      `${baseUrl}/allowedUsers/${encodeURIComponent(authUser.email)}`,
      { headers }
    );
    if (!allowRes.ok) {
      return { approved: false, isAdmin: false };
    }
    const docData = await allowRes.json();
    const status = docData?.fields?.status?.stringValue;
    return { approved: status === 'approved', isAdmin: false };
  } catch (err) {
    console.error('Allowlist verification error:', err.message);
    return { approved: false, isAdmin: false };
  }
}

async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('リクエストサイズが大きすぎます');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export async function proxyFirebaseAuth(req, res, url) {
  const cfg = await getFirebaseConfig();
  const upstreamHost = cfg?.upstreamHost;
  if (!upstreamHost) {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Firebase auth upstream not configured');
  }

  const targetUrl = `https://${upstreamHost}${url.pathname}${url.search}`;
  const forwardHeaders = {};
  for (const name of ['content-type', 'accept', 'accept-language', 'user-agent', 'cookie']) {
    if (req.headers[name]) forwardHeaders[name] = req.headers[name];
  }

  const body = await readRawBody(req);
  const upstreamRes = await fetch(targetUrl, {
    method: req.method,
    headers: forwardHeaders,
    body,
    redirect: 'manual'
  });

  const skipHeaders = new Set([
    'connection',
    'keep-alive',
    'transfer-encoding',
    'content-encoding',
    'content-length',
    'host'
  ]);
  const outHeaders = {};
  upstreamRes.headers.forEach((value, key) => {
    if (!skipHeaders.has(key.toLowerCase())) {
      outHeaders[key] = value;
    }
  });
  if (typeof upstreamRes.headers.getSetCookie === 'function') {
    const cookies = upstreamRes.headers.getSetCookie();
    if (cookies.length) outHeaders['set-cookie'] = cookies;
  }

  const buf = Buffer.from(await upstreamRes.arrayBuffer());
  outHeaders['content-length'] = String(buf.length);
  res.writeHead(upstreamRes.status, outHeaders);
  return res.end(req.method === 'HEAD' ? undefined : buf);
}
