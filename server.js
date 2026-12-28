import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NUTRIENT_DEFS,
  GOAL_PRESETS,
  buildSmartDemoFallback
} from './shared/nutritionData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const SHARED_DIR = path.join(__dirname, 'shared');
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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
      throw new Error('画像サイズが大きすぎます（上限10MB目安）');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

const DEFAULT_GEMINI_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest'
];

let cachedFirebaseConfig = null;
async function getFirebaseConfig() {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = await fs.readFile(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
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

async function verifyFirebaseIdToken(idToken) {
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

function extractBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function checkUserApproval(authUser) {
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
      throw new Error('リクエストサイズが大きすぎます');
    }
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

async function proxyFirebaseAuth(req, res, url) {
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

async function analyzeWithGemini({ imageBase64, mimeType, mealType, profile }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const goalInfo = GOAL_PRESETS[profile?.goal] || GOAL_PRESETS.lose;
  const prompt = `あなたは日本の食事管理アプリのAI管理栄養士「みのり」です。
添付された写真を注意深く観察し、写っているすべての料理・小鉢・付け合わせ・飲み物を特定して、日本食品標準成分表ベースで現実的な分量と14項目の栄養価を推定してください。
（例：焼き鳥なら本数や部位、添えられた枝豆やキャベツ、定食ならご飯・汁物・副菜まで漏れなく分解してください）
もし市販食品のパッケージや「栄養成分表示」ラベルが写っている場合は、印字されているエネルギー・たんぱく質・脂質・炭水化物・糖質・食物繊維・食塩相当量などの数値を最優先で正確に読み取り、1食分（1個・1袋・1本分）として出力してください。
ユーザーの目標コースは「${goalInfo.label}」（1日目標 ${profile?.targetCalories || goalInfo.defaultCalories} kcal）、食事区分は「${mealType || '昼食'}」です。

必ず以下のJSON形式のみで出力してください（Markdownのコードブロック不要）:
{
  "mealTitle": "写真全体のわかりやすい食事名（例: 焼き鳥盛り合わせと枝豆、鶏の唐揚げ定食 等）",
  "dishes": [
    {
      "name": "料理名（日本語）",
      "category": "主食 | 主菜 | 副菜 | 汁物 | 一品料理 | 乳製品・間食 | 果物・間食 のいずれか",
      "unitLabel": "推定分量（例: 4本 約160g、小鉢1皿 約60g、茶碗1杯 150g 等）",
      "confidence": 0.92,
      "nutrients": {
        "calories": 250,
        "protein": 18.5,
        "fat": 8.2,
        "carbs": 24.0,
        "sugar": 22.1,
        "fiber": 1.9,
        "salt": 1.3,
        "satFat": 2.1,
        "calcium": 35,
        "iron": 1.1,
        "vitA": 80,
        "vitB1": 0.14,
        "vitB2": 0.16,
        "vitC": 12
      }
    }
  ],
  "customAiAdvice": {
    "headline": "管理栄養士みのりからの一言見出し（30文字前後）",
    "goodPoint": "この食事の栄養面で褒めたい良いポイント（具体的・温かい口調で80〜130文字）",
    "improvePoint": "不足または過剰な栄養素と、次の食事やちょい足しでの具体的な改善アドバイス（90〜150文字）"
  }
}`;

  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: mimeType || 'image/jpeg',
              data: imageBase64
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  });

  let lastError = null;
  let response = null;
  for (const modelName of [...new Set(DEFAULT_GEMINI_MODELS)]) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: requestBody,
        signal: AbortSignal.timeout(25000)
      }
    );
    if (res.ok) {
      response = res;
      break;
    }
    const errText = await res.text();
    lastError = { status: res.status, message: errText.slice(0, 200) };
    if (res.status !== 404 && res.status !== 503) {
      break;
    }
  }

  if (!response) {
    const status = lastError?.status || 500;
    const err = new Error(`画像認識エラー (${status}): ${lastError?.message || 'unknown'}`);
    err.statusCode = status;
    throw err;
  }

  const result = await response.json();
  const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleaned);

  const dishes = (Array.isArray(parsed.dishes) ? parsed.dishes : []).map((d, idx) => {
    const baseNutrients = {};
    for (const def of NUTRIENT_DEFS) {
      const n = Number(d?.nutrients?.[def.key]);
      baseNutrients[def.key] = Number.isFinite(n) && n > 0 ? n : 0;
    }
    const dishName = String(d?.name || `料理 ${idx + 1}`).trim().slice(0, 80);
    const reconciled = reconcileCalories({
      calories: baseNutrients.calories,
      protein: baseNutrients.protein,
      fat: baseNutrients.fat,
      carbs: baseNutrients.carbs,
      fiber: baseNutrients.fiber,
      name: dishName,
      toleranceHigh: 1.45,
      toleranceLow: 0.55
    });
    baseNutrients.calories = reconciled.calories;
    return {
      instanceId: `ai_dish_${Date.now()}_${idx}`,
      foodId: null,
      name: dishName,
      category: String(d?.category || '一品料理').trim().slice(0, 40),
      unitLabel: String(d?.unitLabel || '1人前').trim().slice(0, 40),
      ratio: 1.0,
      confidence: Number.isFinite(Number(d?.confidence)) ? Number(d.confidence) : 0.9,
      baseNutrients
    };
  });

  return {
    mode: 'ai',
    mealTitle: parsed.mealTitle || '写真解析メニュー',
    dishes,
    customAiAdvice: parsed.customAiAdvice || null
  };
}

function nonNegNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const ALCOHOL_NAME_RE =
  /ビール|発泡酒|新ジャンル|日本酒|清酒|焼酎|ワイン|チューハイ|サワー|ハイボール|ウイスキー|ウォッカ|ジン|ラム|カクテル|梅酒|シャンパン|スパークリングワイン|アルコール|beer|wine|sake|whisky|whiskey|vodka|shochu|chuhai|alcohol/i;
const ZERO_CAL_SWEETENER_RE = /ゼロ|zero|ノンカロリー|カロリー0|ラカント|エリスリトール|パルスイート/i;

export function reconcileCalories({
  calories,
  kcalPer100g = 0,
  protein = 0,
  fat = 0,
  carbs = 0,
  fiber = 0,
  alcohol = 0,
  name = '',
  toleranceHigh = 1.25,
  toleranceLow = 0.65
}) {
  const safeCalories = nonNegNum(calories);
  const p = nonNegNum(protein);
  const f = nonNegNum(fat);
  const c = nonNegNum(carbs);
  const fib = Math.min(c, nonNegNum(fiber));
  const digestibleCarbs = Math.max(0, c - fib);

  // Japanese Food Labeling Standards: P=4, F=9, available carbs=4, fiber=2 kcal/g
  const atwaterLow = p * 4 + f * 9 + digestibleCarbs * 4;
  const atwaterStd = atwaterLow + fib * 2;
  const atwaterHigh = p * 4 + f * 9 + c * 4;

  const isAlcoholic = nonNegNum(alcohol) > 0 || ALCOHOL_NAME_RE.test(String(name || ''));
  const isZeroCalSweetener =
    safeCalories === 0 && p < 1 && f < 1 && ZERO_CAL_SWEETENER_RE.test(String(name || ''));
  const impossibleDensity = nonNegNum(kcalPer100g) > 910;

  if (atwaterHigh > 5 && !isZeroCalSweetener) {
    const minPlausible = Math.max(0, atwaterLow * toleranceLow - 20);
    const maxPlausible = atwaterHigh * toleranceHigh + 25;
    const tooHigh = !isAlcoholic && safeCalories > maxPlausible;
    const tooLow = safeCalories < minPlausible;

    if (impossibleDensity || tooHigh || tooLow) {
      const fromKj = safeCalories / 4.184;
      const kjMatchesMacros =
        Math.abs(fromKj - atwaterStd) <= Math.max(15, atwaterStd * 0.12) &&
        (!impossibleDensity || nonNegNum(kcalPer100g) / 4.184 <= 910);
      if (kjMatchesMacros) {
        return { calories: Math.round(fromKj), corrected: true };
      }
      return { calories: Math.round(atwaterStd), corrected: true };
    }
    return { calories: Math.round(safeCalories), corrected: false };
  }

  if (impossibleDensity && nonNegNum(kcalPer100g) / 4.184 <= 910) {
    return { calories: Math.round(safeCalories / 4.184), corrected: true };
  }
  return { calories: Math.round(safeCalories), corrected: false };
}

async function estimateNamedProductWithGemini(name, unitLabel) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const prompt = `日本の市販食品「${name}」（内容量/目安: ${unitLabel || '1個'}）の標準的な1食分・1個分の14項目栄養価をJSONのみで推定してください（コードブロック不要）:
{"calories":0,"protein":0,"fat":0,"carbs":0,"sugar":0,"fiber":0,"salt":0,"satFat":0,"calcium":0,"iron":0,"vitA":0,"vitB1":0,"vitB2":0,"vitC":0}`;

  const requestBody = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
  });

  for (const modelName of [...new Set(DEFAULT_GEMINI_MODELS)]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: requestBody,
          signal: AbortSignal.timeout(12000)
        }
      );
      if (!res.ok) {
        if (res.status !== 404 && res.status !== 503) break;
        continue;
      }
      const result = await res.json();
      const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      const out = {};
      for (const def of NUTRIENT_DEFS) {
        out[def.key] = nonNegNum(parsed?.[def.key]);
      }
      return out;
    } catch {
      break;
    }
  }
  return null;
}

export async function lookupBarcodeProduct(barcode) {
  const fields =
    'product_name,product_name_ja,brands,quantity,serving_size,serving_quantity,product_quantity,nutriments';
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
    barcode
  )}.json?fields=${fields}`;

  let data = null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SpoonMealApp/1.0 (+https://github.com/tyage/food-memo)' },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      data = await res.json();
    }
  } catch (err) {
    console.error('Open Food Facts error:', err.message);
  }

  if (!data || data.status !== 1 || !data.product) {
    return { found: false, barcode };
  }

  const p = data.product;
  const rawName = (p.product_name_ja || p.product_name || '').trim();
  const brand = (p.brands || '').split(',')[0].trim();
  const name = rawName
    ? brand && !rawName.toLowerCase().includes(brand.toLowerCase()) && brand.length <= 20
      ? `${brand} ${rawName}`.slice(0, 80)
      : rawName.slice(0, 80)
    : `商品 (${barcode})`;

  const n = p.nutriments || {};
  const hasServing =
    n['energy-kcal_serving'] != null ||
    n.proteins_serving != null ||
    n.carbohydrates_serving != null;

  const qtyNum = Number(p.serving_quantity) || Number(p.product_quantity) || 0;
  let servingScale = qtyNum > 0 && qtyNum <= 1500 ? qtyNum / 100 : 1;
  if (hasServing && qtyNum === 0) {
    if (nonNegNum(n.proteins_serving) > 0 && nonNegNum(n.proteins_100g) > 0) {
      servingScale = nonNegNum(n.proteins_serving) / nonNegNum(n.proteins_100g);
    } else if (nonNegNum(n.carbohydrates_serving) > 0 && nonNegNum(n.carbohydrates_100g) > 0) {
      servingScale = nonNegNum(n.carbohydrates_serving) / nonNegNum(n.carbohydrates_100g);
    }
  }

  const readVal = (key, mult = 1) => {
    if (hasServing && n[`${key}_serving`] != null) {
      return nonNegNum(n[`${key}_serving`]) * mult;
    }
    if (n[`${key}_100g`] != null) {
      return nonNegNum(n[`${key}_100g`]) * servingScale * mult;
    }
    return 0;
  };

  let rawCalories = readVal('energy-kcal', 1);
  if (rawCalories === 0) {
    const kj = readVal('energy-kj', 1) || readVal('energy', 1);
    if (kj > 0) rawCalories = kj / 4.184;
  }
  const kcalPer100g =
    nonNegNum(n['energy-kcal_100g']) ||
    (nonNegNum(n['energy-kj_100g']) > 0 ? nonNegNum(n['energy-kj_100g']) / 4.184 : 0);

  const protein = readVal('proteins', 1);
  const fat = readVal('fat', 1);
  const carbs = readVal('carbohydrates', 1);
  const fiber = Math.min(carbs, readVal('fiber', 1));
  const alcohol = readVal('alcohol', 1);
  // Japanese nutrition defines 糖質 as available carbohydrates (炭水化物 − 食物繊維), not OFF's simple sugars (糖類)
  const sugar = carbs > 0 ? Math.max(0, carbs - fiber) : readVal('sugars', 1);
  const salt =
    n.salt_serving != null || n.salt_100g != null
      ? readVal('salt', 1)
      : readVal('sodium', 2.54);
  const satFat = readVal('saturated-fat', 1);

  const reconciledCal = reconcileCalories({
    calories: rawCalories,
    kcalPer100g,
    protein,
    fat,
    carbs,
    fiber,
    alcohol,
    name
  });

  let baseNutrients = {
    calories: reconciledCal.calories,
    protein: Number(protein.toFixed(1)),
    fat: Number(fat.toFixed(1)),
    carbs: Number(carbs.toFixed(1)),
    sugar: Number(sugar.toFixed(1)),
    fiber: Number(fiber.toFixed(1)),
    salt: Number(salt.toFixed(2)),
    satFat: Number(satFat.toFixed(2)),
    calcium: Math.round(readVal('calcium', 1000)),
    iron: Number(readVal('iron', 1000).toFixed(1)),
    vitA: Math.round(readVal('vitamin-a', 1000000)),
    vitB1: Number(readVal('vitamin-b1', 1000).toFixed(2)),
    vitB2: Number(readVal('vitamin-b2', 1000).toFixed(2)),
    vitC: Math.round(readVal('vitamin-c', 1000))
  };

  const unitLabel = String(
    (hasServing && p.serving_size) || p.quantity || (servingScale === 1 ? '100gあたり' : `${qtyNum}g`)
  )
    .trim()
    .slice(0, 40);

  let estimated = false;
  const zeroMacros =
    baseNutrients.calories === 0 &&
    baseNutrients.protein === 0 &&
    baseNutrients.fat === 0 &&
    baseNutrients.carbs === 0;
  const isZeroCalDrink = /水|water|お茶|緑茶|麦茶|烏龍茶|紅茶|ブラックコーヒー/i.test(name);

  if (zeroMacros && rawName && !isZeroCalDrink) {
    const est = await estimateNamedProductWithGemini(name, unitLabel);
    if (est) {
      baseNutrients = est;
      estimated = true;
    }
  }

  return {
    found: true,
    barcode,
    estimated,
    calorieCorrected: reconciledCal.corrected && !estimated,
    source: estimated ? 'openfoodfacts+ai' : 'openfoodfacts',
    dish: {
      instanceId: `barcode_${barcode}_${Date.now()}`,
      foodId: null,
      barcode,
      name,
      category: '市販食品',
      unitLabel,
      ratio: 1.0,
      confidence: 1.0,
      baseNutrients
    }
  };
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
      const token = extractBearerToken(req);
      const authUser = await verifyFirebaseIdToken(token);
      if (!authUser) {
        return sendJson(res, 401, { error: 'ログインが必要です。' });
      }
      const access = await checkUserApproval(authUser);
      if (!access.approved) {
        return sendJson(res, 403, { error: '利用許可が必要です。管理者の承認をお待ちください。' });
      }

      const body = await readJsonBody(req);
      const { imageBase64, mimeType, fileName, colorHint, mealType, profile } = body;

      if (!imageBase64) {
        return sendJson(res, 400, { error: '画像データが見つかりません。' });
      }

      if (process.env.GEMINI_API_KEY) {
        try {
          const aiResult = await analyzeWithGemini({ imageBase64, mimeType, mealType, profile });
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
      const token = extractBearerToken(req);
      const authUser = await verifyFirebaseIdToken(token);
      if (!authUser) {
        return sendJson(res, 401, { error: 'ログインが必要です。' });
      }
      const access = await checkUserApproval(authUser);
      if (!access.approved) {
        return sendJson(res, 403, { error: '利用許可が必要です。管理者の承認をお待ちください。' });
      }

      const body = await readJsonBody(req, 64 * 1024);
      const rawCode = String(body?.barcode || '').replace(/[^\d]/g, '');
      if (!/^\d{8,14}$/.test(rawCode)) {
        return sendJson(res, 400, { error: 'バーコード番号（8〜14桁の数字）を確認してください。' });
      }

      const lookupResult = await lookupBarcodeProduct(rawCode);
      return sendJson(res, 200, lookupResult);
    }

    if (req.method === 'GET' && url.pathname.startsWith('/shared/')) {
      const rel = path.normalize(url.pathname.replace(/^\/shared\//, ''));
      const filePath = path.resolve(SHARED_DIR, rel);
      const relFromShared = path.relative(SHARED_DIR, filePath);
      if (relFromShared.startsWith('..') || path.isAbsolute(relFromShared)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return res.end(content);
    }

    let reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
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
  } catch (err) {
    console.error('Server error:', err);
    return sendJson(res, 500, { error: err.message || 'サーバーエラーが発生しました' });
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  server.listen(PORT, HOST, () => {
    console.log(`Spoon server listening on http://localhost:${PORT}`);
  });
}
