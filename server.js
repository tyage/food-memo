import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSmartDemoFallback } from './shared/nutritionData.js';
import {
  extractBearerToken,
  verifyFirebaseIdToken,
  checkUserApproval,
  proxyFirebaseAuth
} from './server/firebaseAuth.js';
import { analyzeWithGemini } from './server/geminiVision.js';
import { assessOpenFoodFactsQuality, lookupBarcodeProduct } from './server/openFoodFacts.js';

export { assessOpenFoodFactsQuality, lookupBarcodeProduct };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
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
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('JSON形式が正しくありません');
    err.statusCode = 400;
    throw err;
  }
}

async function requireApprovedUser(req, res) {
  const token = extractBearerToken(req);
  const authUser = await verifyFirebaseIdToken(token);
  if (!authUser) {
    sendJson(res, 401, { error: 'ログインが必要です。' });
    return null;
  }
  const access = await checkUserApproval(authUser);
  if (!access.approved) {
    sendJson(res, 403, { error: '利用許可が必要です。管理者の承認をお待ちください。' });
    return null;
  }
  return { authUser, access };
}

async function serveStaticFile(res, pathname) {
  const reqPath = pathname === '/' ? '/index.html' : pathname;
  const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const staticPath = path.resolve(PUBLIC_DIR, safeRel.replace(/^[/\\]+/, ''));
  const relFromPublic = path.relative(PUBLIC_DIR, staticPath);
  if (relFromPublic.startsWith('..') || path.isAbsolute(relFromPublic)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  try {
    const stat = await fs.stat(staticPath);
    const target = stat.isDirectory() ? path.join(staticPath, 'index.html') : staticPath;
    const content = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    return res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/__/auth/') || url.pathname.startsWith('/__/firebase/')) {
      return await proxyFirebaseAuth(req, res, url);
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return sendJson(res, 200, {
        visionEnabled: Boolean(process.env.GEMINI_API_KEY),
        approvalRequired: true
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/me') {
      const token = extractBearerToken(req);
      const authUser = await verifyFirebaseIdToken(token);
      if (!authUser) {
        return sendJson(res, 401, { error: 'ログインが必要です。' });
      }
      const access = await checkUserApproval(authUser);
      return sendJson(res, 200, {
        email: authUser.email,
        isAdmin: access.isAdmin,
        approved: access.approved
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/analyze') {
      if (!(await requireApprovedUser(req, res))) return;

      const body = await readJsonBody(req);
      const { imageBase64, mimeType, fileName, colorHint, mealType, profile, barcodeContext } = body;
      if (!imageBase64) {
        return sendJson(res, 400, { error: '画像データが見つかりません。' });
      }

      if (process.env.GEMINI_API_KEY) {
        try {
          const aiResult = await analyzeWithGemini({
            imageBase64,
            mimeType,
            mealType,
            profile,
            barcodeContext
          });
          if (aiResult && aiResult.dishes?.length > 0) {
            return sendJson(res, 200, aiResult);
          }
        } catch (apiErr) {
          console.error('Vision API error:', apiErr.message);
          return sendJson(res, 200, {
            ...buildSmartDemoFallback({ fileName, colorHint, mealType }),
            visionErrorStatus: apiErr.statusCode || 500
          });
        }
      }

      return sendJson(res, 200, buildSmartDemoFallback({ fileName, colorHint, mealType }));
    }

    if (req.method === 'POST' && url.pathname === '/api/barcode') {
      if (!(await requireApprovedUser(req, res))) return;

      const body = await readJsonBody(req, 64 * 1024);
      const rawCode = String(body?.barcode || '').replace(/[^\d]/g, '');
      if (!/^\d{8,14}$/.test(rawCode)) {
        return sendJson(res, 400, { error: 'バーコード番号（8〜14桁の数字）を確認してください。' });
      }

      const lookupResult = await lookupBarcodeProduct(rawCode);
      return sendJson(res, 200, lookupResult);
    }

    return await serveStaticFile(res, url.pathname);
  } catch (err) {
    console.error('Server error:', err);
    const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    return sendJson(res, statusCode, { error: err.message || 'サーバーエラーが発生しました' });
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  server.listen(PORT, HOST, () => {
    console.log(`Spoon server listening on http://localhost:${PORT}`);
  });
}
