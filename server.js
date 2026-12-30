import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, sendJson, readJsonBody, serveStaticFile } from './server/http.js';
import {
  extractBearerToken,
  verifyFirebaseIdToken,
  checkUserApproval,
  proxyFirebaseAuth
} from './server/firebaseAuth.js';
import {
  analyzeWithGemini,
  parseMealTextWithGemini,
  suggestAdviceAndAddonsWithGemini
} from './server/gemini.js';
import { assessOpenFoodFactsQuality, lookupBarcodeProduct } from './server/openFoodFacts.js';

export { assessOpenFoodFactsQuality, lookupBarcodeProduct };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

async function requireApprovedUser(req) {
  const authUser = await verifyFirebaseIdToken(extractBearerToken(req));
  if (!authUser) throw new HttpError(401, 'ログインが必要です。');
  const access = await checkUserApproval(authUser);
  if (!access.approved) {
    throw new HttpError(403, '利用許可が必要です。管理者の承認をお待ちください。');
  }
  return { authUser, access };
}

async function handleAnalyze(req, res) {
  await requireApprovedUser(req);
  const { imageBase64, mimeType, mealType, profile, barcodeContext } = await readJsonBody(req);
  if (!imageBase64) throw new HttpError(400, '画像データが見つかりません。');

  const aiResult = await analyzeWithGemini({
    imageBase64,
    mimeType,
    mealType,
    profile,
    barcodeContext
  });
  if (!aiResult?.dishes?.length) {
    throw new HttpError(422, '写真から料理を認識できませんでした。別の写真でお試しください。');
  }
  return sendJson(res, 200, aiResult);
}

async function handleParseMeal(req, res) {
  await requireApprovedUser(req);
  const { text, mealType, profile, existingDishes } = await readJsonBody(req, 64 * 1024);
  const result = await parseMealTextWithGemini({ text, mealType, profile, existingDishes });
  return sendJson(res, 200, result);
}

async function handleSuggestAddons(req, res) {
  await requireApprovedUser(req);
  const { scope, mealType, dishes, otherMealsToday, profile, excludeNames } = await readJsonBody(
    req,
    256 * 1024
  );
  const result = await suggestAdviceAndAddonsWithGemini({
    scope,
    mealType,
    dishes,
    otherMealsToday,
    profile,
    excludeNames
  });
  return sendJson(res, 200, result);
}

async function handleBarcode(req, res) {
  await requireApprovedUser(req);
  const body = await readJsonBody(req, 64 * 1024);
  const rawCode = String(body?.barcode || '').replace(/[^\d]/g, '');
  if (!/^\d{8,14}$/.test(rawCode)) {
    throw new HttpError(400, 'バーコード番号（8〜14桁の数字）を確認してください。');
  }
  return sendJson(res, 200, await lookupBarcodeProduct(rawCode));
}

export function createAppServer({ publicDir = PUBLIC_DIR } = {}) {
  return http.createServer(async (req, res) => {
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
        const authUser = await verifyFirebaseIdToken(extractBearerToken(req));
        if (!authUser) throw new HttpError(401, 'ログインが必要です。');
        const access = await checkUserApproval(authUser);
        return sendJson(res, 200, {
          email: authUser.email,
          isAdmin: access.isAdmin,
          approved: access.approved
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/analyze') {
        return await handleAnalyze(req, res);
      }

      if (req.method === 'POST' && url.pathname === '/api/parse-meal') {
        return await handleParseMeal(req, res);
      }

      if (req.method === 'POST' && url.pathname === '/api/suggest-addons') {
        return await handleSuggestAddons(req, res);
      }

      if (req.method === 'POST' && url.pathname === '/api/barcode') {
        return await handleBarcode(req, res);
      }

      return await serveStaticFile(res, publicDir, url.pathname);
    } catch (err) {
      if (err instanceof HttpError) {
        return sendJson(res, err.statusCode, { error: err.message });
      }
      console.error('Server error:', err);
      return sendJson(res, 500, { error: err.message || 'サーバーエラーが発生しました' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  createAppServer().listen(PORT, HOST, () => {
    console.log(`Spoon server listening on http://localhost:${PORT}`);
  });
}
