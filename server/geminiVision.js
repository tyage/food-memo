import { NUTRIENT_DEFS, GOAL_PRESETS } from '../shared/nutritionData.js';
import { HttpError } from './http.js';

const DEFAULT_GEMINI_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest'
];

export async function analyzeWithGemini({
  imageBase64,
  mimeType,
  mealType,
  profile,
  barcodeContext
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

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
  const prompt = `あなたは日本の食事管理アプリのAI管理栄養士「みのり」です。
添付された写真を注意深く観察し、写っているすべての料理・小鉢・付け合わせ・飲み物を特定して、日本食品標準成分表ベースで現実的な分量と14項目の栄養価を推定してください。
（例：焼き鳥なら本数や部位、添えられた枝豆やキャベツ、定食ならご飯・汁物・副菜まで漏れなく分解してください）
もし市販食品のパッケージや「栄養成分表示」ラベルが写っている場合は、印字されているエネルギー・たんぱく質・脂質・炭水化物・糖質・食物繊維・食塩相当量などの数値を最優先で正確に読み取り、1食分（1個・1袋・1本分）として出力してください。${barcodeInstruction}
ユーザーの目標コースは「${goalInfo.label}」（1日目標 ${profile?.targetCalories || goalInfo.defaultCalories} kcal）、食事区分は「${mealType || '昼食'}」です。

必ず以下のJSON形式のみで出力してください（Markdownのコードブロック不要）:
{
  "mealTitle": "写真全体のわかりやすい食事名（例: 焼き鳥盛り合わせと枝豆、鶏の唐揚げ定食 等）",
  "dishes": [
    {
      "name": "料理名（日本語）",
      "category": "主食 | 主菜 | 副菜 | 汁物 | 一品料理 | 乳製品・間食 | 果物・間食 | 市販食品 のいずれか",
      "unitLabel": "推定分量（例: 4本 約160g、小鉢1皿 約60g、茶碗1杯 150g、1袋 80g 等）",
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
      temperature: barcodeCode ? 0.1 : 0.2,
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
    throw new HttpError(status, `画像認識エラー (${status}): ${lastError?.message || 'unknown'}`);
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
    baseNutrients.calories = Math.round(baseNutrients.calories);
    const fallbackName = barcodeCode && productNameHint ? productNameHint : `料理 ${idx + 1}`;
    const dishName = String(d?.name || fallbackName).trim().slice(0, 80) || fallbackName;
    return {
      instanceId: `ai_dish_${Date.now()}_${idx}`,
      foodId: null,
      ...(barcodeCode && idx === 0 ? { barcode: barcodeCode } : {}),
      name: dishName,
      category: String(d?.category || (barcodeCode ? '市販食品' : '一品料理')).trim().slice(0, 40),
      unitLabel: String(d?.unitLabel || (barcodeCode ? '1個' : '1人前')).trim().slice(0, 40),
      ratio: 1.0,
      confidence: Number.isFinite(Number(d?.confidence)) ? Number(d.confidence) : 0.9,
      baseNutrients
    };
  });

  return {
    mode: 'ai',
    mealTitle: parsed.mealTitle || (barcodeCode && dishes[0]?.name) || '写真解析メニュー',
    dishes,
    customAiAdvice: parsed.customAiAdvice || null
  };
}
