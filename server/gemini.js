import {
  NUTRIENT_DEFS,
  GOAL_PRESETS,
  MEAL_SLOTS,
  isDailyEvaluationFinal,
  computeTargets,
  sumNutrients,
  evaluateNutrition
} from '../shared/nutritionData.js';
import { HttpError } from './http.js';

const DEFAULT_GEMINI_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest'
];

const NUTRIENT_SCHEMA_HINT = `{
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
}`;

function normalizeNutrients(raw) {
  const out = {};
  for (const def of NUTRIENT_DEFS) {
    const n = Number(raw?.[def.key]);
    const val = Number.isFinite(n) && n > 0 ? n : 0;
    out[def.key] = def.decimals === 0 ? Math.round(val) : Number(val.toFixed(def.decimals));
  }
  if (out.carbs > 0 && out.sugar > out.carbs) {
    out.sugar = Number(Math.max(0, out.carbs - out.fiber).toFixed(1));
  }
  return out;
}

function normalizeDishes(
  rawDishes,
  { idPrefix, barcodeCode = '', productNameHint = '', defaultCategory = '一品料理', defaultUnit = '1人前' }
) {
  return (Array.isArray(rawDishes) ? rawDishes : [])
    .filter((d) => d && typeof d === 'object')
    .map((d, idx) => {
      const baseNutrients = normalizeNutrients(d.nutrients || d.baseNutrients);
      const fallbackName = barcodeCode && productNameHint ? productNameHint : `料理 ${idx + 1}`;
      const name = String(d.name || fallbackName).trim().slice(0, 80) || fallbackName;
      return {
        instanceId: `${idPrefix}_${Date.now()}_${idx}`,
        foodId: null,
        ...(barcodeCode && idx === 0 ? { barcode: barcodeCode } : {}),
        name,
        category: String(d.category || defaultCategory).trim().slice(0, 40) || defaultCategory,
        unitLabel: String(d.unitLabel || defaultUnit).trim().slice(0, 40) || defaultUnit,
        ratio: 1.0,
        baseNutrients
      };
    });
}

async function callGeminiJson({ parts, temperature = 0.2, timeoutMs = 25000, fetchImpl = fetch }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new HttpError(503, 'AI機能が設定されていません。');
  }

  const requestBody = JSON.stringify({
    contents: [{ parts }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json'
    }
  });

  let lastError = null;
  let response = null;
  for (const modelName of [...new Set(DEFAULT_GEMINI_MODELS)]) {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: requestBody,
        signal: AbortSignal.timeout(timeoutMs)
      }
    );
    if (res.ok) {
      response = res;
      break;
    }
    const errText = await res.text().catch(() => '');
    lastError = { status: res.status, message: errText.slice(0, 200) };
    if (res.status !== 404 && res.status !== 503) {
      break;
    }
  }

  if (!response) {
    const status = lastError?.status || 500;
    const msg =
      status === 429
        ? 'AIが混み合っています。少し待ってから再度お試しください。'
        : `AI処理エラー (${status})`;
    throw new HttpError(status, msg);
  }

  const result = await response.json();
  const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new HttpError(502, 'AI応答の形式を解析できませんでした。');
  }
}

export async function analyzeWithGemini(
  { imageBase64, mimeType, mealType, profile, barcodeContext },
  { fetchImpl = fetch } = {}
) {
  const barcodeCode = /^\d{8,14}$/.test(String(barcodeContext?.barcode || ''))
    ? String(barcodeContext.barcode)
    : '';
  const productNameHint = String(barcodeContext?.productNameHint || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 80);

  const barcodeInstruction = barcodeCode
    ? `\n【市販食品ラベル登録モード（バーコード: ${barcodeCode}）】
この写真は市販食品1品（バーコード ${barcodeCode}）のパッケージまたは「栄養成分表示」ラベルです。
dishes配列は必ず1要素（1個・1袋・1本分）にまとめ、categoryは「市販食品」にしてください。
印字されているエネルギー・たんぱく質・脂質・炭水化物・糖質・食物繊維・食塩相当量などをそのまま正確に読み取ってください（100gあたり表記のみで内容量が併記されている場合は1個・1袋分に換算してください）。
${
  productNameHint
    ? `商品名が写真から読み取れない場合は「${productNameHint}」を商品名に使ってください。`
    : 'パッケージに商品名が写っていれば正確に読み取り、成分表示のみの場合は内容から簡潔な商品名を付けてください。'
}`
    : '';

  const goalInfo = GOAL_PRESETS[profile?.goal] || GOAL_PRESETS.lose;
  const prompt = `あなたは日本の食事管理アプリのAI管理栄養士です。
添付された写真を注意深く観察し、写っているすべての料理・小鉢・付け合わせ・飲み物を特定して、日本食品標準成分表ベースで現実的な分量と14項目の栄養価を推定してください。
（例：焼き鳥なら本数や部位、添えられた枝豆やキャベツ、定食ならご飯・汁物・副菜まで漏れなく分解してください）
もし市販食品のパッケージや「栄養成分表示」ラベルが写っている場合は、印字されているエネルギー・たんぱく質・脂質・炭水化物・糖質・食物繊維・食塩相当量などの数値を最優先で正確に読み取り、1食分（1個・1袋・1本分）として出力してください。糖質は日本の栄養表示基準（炭水化物 − 食物繊維）に合わせてください。${barcodeInstruction}
ユーザーの目標コースは「${goalInfo.label}」（1日目標 ${profile?.targetCalories || goalInfo.defaultCalories} kcal）、食事区分は「${mealType || '昼食'}」です。

必ず以下のJSON形式のみで出力してください:
{
  "mealTitle": "写真全体のわかりやすい食事名（例: 焼き鳥盛り合わせと枝豆、鶏の唐揚げ定食 等）",
  "dishes": [
    {
      "name": "料理名（日本語）",
      "category": "主食 | 主菜 | 副菜 | 汁物 | 一品料理 | 乳製品・間食 | 果物・間食 | 市販食品 のいずれか",
      "unitLabel": "推定分量（例: 4本 約160g、小鉢1皿 約60g、茶碗1杯 150g、1袋 80g 等）",
      "nutrients": ${NUTRIENT_SCHEMA_HINT}
    }
  ]
}`;

  const parsed = await callGeminiJson({
    parts: [
      { text: prompt },
      { inlineData: { mimeType: mimeType || 'image/jpeg', data: imageBase64 } }
    ],
    temperature: barcodeCode ? 0.1 : 0.2,
    fetchImpl
  });

  const dishes = normalizeDishes(parsed.dishes, {
    idPrefix: 'ai_dish',
    barcodeCode,
    productNameHint,
    defaultCategory: barcodeCode ? '市販食品' : '一品料理',
    defaultUnit: barcodeCode ? '1個' : '1人前'
  });

  return {
    mode: 'ai',
    mealTitle:
      String(parsed.mealTitle || '').trim().slice(0, 120) ||
      (barcodeCode && dishes[0]?.name) ||
      '写真解析メニュー',
    dishes
  };
}

export async function parseMealTextWithGemini(
  { text, mealType, profile, existingDishes = [] },
  { fetchImpl = fetch } = {}
) {
  const cleanText = String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300);
  if (!cleanText) {
    throw new HttpError(400, '食べたものを入力してください。');
  }

  const goalInfo = GOAL_PRESETS[profile?.goal] || GOAL_PRESETS.lose;
  const existingList = (Array.isArray(existingDishes) ? existingDishes : [])
    .map((n) => String(n || '').trim())
    .filter(Boolean)
    .slice(0, 15);

  const prompt = `あなたは日本の食事管理アプリのAI管理栄養士です。
ユーザーが自由入力した食事メモから、食べたり飲んだりした品目をすべて抽出し、日本食品標準成分表および市販品・外食チェーンの一般的な栄養成分をもとに現実的な分量と14項目の栄養価を算出してください。

【ルール】
- 複数の品目が書かれていれば品目ごとに dishes 配列へ分けてください（例：「納豆ごはんと味噌汁」→ 納豆ごはん・味噌汁、または白米・納豆・味噌汁）。1品だけなら1要素にしてください。
- 分量表現（「半分」「大盛り」「2個」「300ml」「トール」「1杯」など）があれば unitLabel と栄養価に正確に反映してください。分量指定がない場合は一般的な1人前・1個分として算出してください。
- コンビニ商品・チェーン店メニュー・市販プロテインや飲料などは、実在する一般的な商品スペックに近い栄養価を算出してください。
- 糖質は日本の基準（炭水化物 − 食物繊維）に合わせてください。
- 明らかに食べ物・飲み物ではない入力（記号のみ、無関係な文章など）の場合は dishes を空配列 [] にしてください。

食事区分: ${mealType || '昼食'}
目標コース: ${goalInfo.label}（1日目標 ${profile?.targetCalories || goalInfo.defaultCalories} kcal）
${existingList.length ? `すでにこの食事に入っている料理（参考）: ${existingList.join('、')}` : ''}
ユーザーの入力: 「${cleanText}」

必ず以下のJSON形式のみで出力してください:
{
  "mealTitle": "入力内容を表す簡潔な名前",
  "dishes": [
    {
      "name": "料理・商品名（日本語、簡潔に）",
      "category": "主食 | 主菜 | 副菜 | 汁物 | 一品料理 | 乳製品・間食 | 果物・間食 | 市販食品 のいずれか",
      "unitLabel": "分量（例: 茶碗1杯 150g、1個、トール 350ml 等）",
      "nutrients": ${NUTRIENT_SCHEMA_HINT}
    }
  ]
}`;

  const parsed = await callGeminiJson({
    parts: [{ text: prompt }],
    temperature: 0.15,
    timeoutMs: 20000,
    fetchImpl
  });

  const dishes = normalizeDishes(parsed.dishes, {
    idPrefix: 'text_dish',
    defaultCategory: '一品料理',
    defaultUnit: '1人前'
  });

  return {
    mode: 'ai',
    mealTitle: String(parsed.mealTitle || '').trim().slice(0, 120) || dishes[0]?.name || '',
    dishes
  };
}

export async function generateAdviceWithGemini(
  { loggedMealIds = [], isPastDate = false, dishes = [], profile = {} },
  { fetchImpl = fetch } = {}
) {
  const validDishes = (Array.isArray(dishes) ? dishes : []).filter((d) => d && d.name).slice(0, 40);
  if (validDishes.length === 0) {
    throw new HttpError(400, '分析対象の料理がありません。');
  }

  const safeMealIds = Array.isArray(loggedMealIds) ? loggedMealIds : [];
  const totals = sumNutrients(validDishes);
  const targets = computeTargets(profile);
  const isFinal = isDailyEvaluationFinal({
    isPastDate,
    loggedMealIds: safeMealIds,
    calories: totals.calories,
    targetCalories: targets.calories.target
  });
  const evaluation = evaluateNutrition(totals, targets, { isFinal });
  const goalInfo = GOAL_PRESETS[profile?.goal] || GOAL_PRESETS.lose;
  const dailyTargetKcal = Number(profile?.targetCalories) || goalInfo.defaultCalories;

  const dishLines = validDishes.map((d) => {
    const r = Number(d.ratio) || 1;
    const kcal = Math.round(((d.baseNutrients || d.nutrients)?.calories || 0) * r);
    const ratioLabel = Math.abs(r - 1) > 0.05 ? ` ×${r}` : '';
    return `- ${String(d.name).slice(0, 80)}${ratioLabel}（${kcal} kcal）`;
  });

  const loggedLabels = MEAL_SLOTS.filter((s) => safeMealIds.includes(s.id)).map((s) => s.label);
  const remainingSlots = MEAL_SLOTS.filter(
    (s) => s.id !== 'snack' && !safeMealIds.includes(s.id)
  ).map((s) => s.label);

  const deficientLines = evaluation.deficient
    .slice(0, 5)
    .map(
      ({ def, value, band }) =>
        `- ${def.label}: 現在 ${value}${def.unit}（1日目標 ${band.min}〜${band.target}${def.unit}）`
    );

  const excessLines = evaluation.excess
    .slice(0, 4)
    .map(
      ({ def, value, band }) =>
        `- ${def.label}: 現在 ${value}${def.unit}（1日上限目安 ${band.max}${def.unit}）`
    );

  const nextMealHint =
    !isPastDate && remainingSlots.length > 0
      ? `残りの食事（${remainingSlots.join('・')}）`
      : '明日の食事';

  const statusLine = isFinal
    ? `1日スコア: ${evaluation.score}点（PFC比 P:${evaluation.pfcPercent.p}% / F:${evaluation.pfcPercent.f}% / C:${evaluation.pfcPercent.c}%）`
    : `記録状況: 途中経過（PFC比 P:${evaluation.pfcPercent.p}% / F:${evaluation.pfcPercent.f}% / C:${evaluation.pfcPercent.c}%）`;

  const prompt = `あなたは日本の食事管理アプリの専属管理栄養士「みのり」です。
ユーザーが記録した食事内容と1日分の目標に対する14栄養素のバランスをもとに、実用的で簡潔なフィードバックを作成してください。

【現在の状況】
- 記録済みの食事: ${loggedLabels.join('・') || '記録分'}
- 目標コース: ${goalInfo.label}（${profile?.gender === 'male' ? '男性基準' : '女性基準'}・1日目標 ${dailyTargetKcal} kcal）
- ${statusLine}
- エネルギー: ${totals.calories} kcal / 1日目標 ${targets.calories.target} kcal（適正範囲 ${targets.calories.min}〜${targets.calories.max} kcal）

【記録された料理】
${dishLines.join('\n')}

【1日目標に対してまだ不足している栄養素】
${deficientLines.length ? deficientLines.join('\n') : '- 大きな不足なし'}

【1日上限を超えている栄養素】
${excessLines.length ? excessLines.join('\n') : '- 大きな過剰なし'}

【ルール】
- すでに食べ終わった記録として扱い、「今から買いに行って足そう」ではなく「${nextMealHint}でどうバランスを整えるか」という視点でアドバイスすること。
- 記録途中の場合は、まだ食べていない分の不足を責めず、残りの食事で補うとよい栄養素や、すでに多めの栄養素を控える工夫を伝えること。
- 実際の料理名や栄養素の傾向に触れつつ、温かく簡潔な日本語で書くこと。

必ず以下のJSON形式のみで出力してください:
{
  "headline": "管理栄養士みのりの一言見出し（25〜38文字）",
  "goodPoint": "ここまでの食事の良い点（60〜110文字）",
  "improvePoint": "${nextMealHint}で意識すると整いやすい具体的なポイント（70〜130文字）"
}`;

  const parsed = await callGeminiJson({
    parts: [{ text: prompt }],
    temperature: 0.4,
    timeoutMs: 18000,
    fetchImpl
  });

  const advice =
    parsed?.goodPoint && parsed?.improvePoint
      ? {
          headline: String(parsed.headline || '').trim().slice(0, 80),
          goodPoint: String(parsed.goodPoint).trim().slice(0, 220),
          improvePoint: String(parsed.improvePoint).trim().slice(0, 260)
        }
      : null;

  return { advice };
}
