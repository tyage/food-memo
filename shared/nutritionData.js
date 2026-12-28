// Shared Japanese Food Nutrition Database & Asuken-style Evaluation Engine
// Nutrient values are approximate per 1 standard serving based on Japanese Standard Tables of Food Composition (日本食品標準成分表).

import { FOOD_DATABASE } from './foodCatalog.js';
export { FOOD_DATABASE };

export const NUTRIENT_DEFS = [
  { key: 'calories', label: 'エネルギー', unit: 'kcal', decimals: 0, kind: 'range', group: 'macro' },
  { key: 'protein', label: 'たんぱく質', unit: 'g', decimals: 1, kind: 'range', group: 'macro' },
  { key: 'fat', label: '脂質', unit: 'g', decimals: 1, kind: 'range', group: 'macro' },
  { key: 'carbs', label: '炭水化物', unit: 'g', decimals: 1, kind: 'range', group: 'macro' },
  { key: 'sugar', label: '糖質', unit: 'g', decimals: 1, kind: 'range', group: 'sub' },
  { key: 'fiber', label: '食物繊維', unit: 'g', decimals: 1, kind: 'min', group: 'sub' },
  { key: 'salt', label: '食塩相当量', unit: 'g', decimals: 1, kind: 'max', group: 'sub' },
  { key: 'satFat', label: '飽和脂肪酸', unit: 'g', decimals: 2, kind: 'max', group: 'sub' },
  { key: 'calcium', label: 'カルシウム', unit: 'mg', decimals: 0, kind: 'min', group: 'micro' },
  { key: 'iron', label: '鉄', unit: 'mg', decimals: 1, kind: 'min', group: 'micro' },
  { key: 'vitA', label: 'ビタミンA', unit: 'μg', decimals: 0, kind: 'range', group: 'micro' },
  { key: 'vitB1', label: 'ビタミンB1', unit: 'mg', decimals: 2, kind: 'min', group: 'micro' },
  { key: 'vitB2', label: 'ビタミンB2', unit: 'mg', decimals: 2, kind: 'min', group: 'micro' },
  { key: 'vitC', label: 'ビタミンC', unit: 'mg', decimals: 0, kind: 'min', group: 'micro' }
];

export const GOAL_PRESETS = {
  lose: {
    id: 'lose',
    label: 'ゆるやか減量（ダイエット）',
    description: '高たんぱく・適正糖質で無理なく体脂肪を落とすバランス',
    defaultCalories: 1650,
    pfcRatio: { p: 0.22, f: 0.25, c: 0.53 }
  },
  maintain: {
    id: 'maintain',
    label: '健康維持・バランス重視',
    description: '日本人の食事摂取基準に沿った毎日の体調管理バランス',
    defaultCalories: 1950,
    pfcRatio: { p: 0.18, f: 0.25, c: 0.57 }
  },
  muscle: {
    id: 'muscle',
    label: 'ボディメイク・筋肉増量',
    description: 'トレーニング効果を高めるしっかりたんぱく質＆エネルギー設計',
    defaultCalories: 2250,
    pfcRatio: { p: 0.27, f: 0.23, c: 0.50 }
  }
};

export const MEAL_SLOTS = [
  { id: 'breakfast', label: '朝食', ratio: 0.28 },
  { id: 'lunch', label: '昼食', ratio: 0.36 },
  { id: 'dinner', label: '夕食', ratio: 0.36 },
  { id: 'snack', label: '間食', ratio: 0.12 }
];

export function computeTargets(profile = {}, scope = 'meal', mealType = 'lunch') {
  const goalKey = GOAL_PRESETS[profile.goal] ? profile.goal : 'lose';
  const preset = GOAL_PRESETS[goalKey];
  const dailyKcal = Number(profile.targetCalories) || preset.defaultCalories;
  const gender = profile.gender || 'female';

  const pGrams = (dailyKcal * preset.pfcRatio.p) / 4;
  const fGrams = (dailyKcal * preset.pfcRatio.f) / 9;
  const cGrams = (dailyKcal * preset.pfcRatio.c) / 4;
  const fiberTarget = gender === 'male' ? 21 : 18;
  const sugarTarget = Math.max(90, cGrams - fiberTarget);
  const saltMax = gender === 'male' ? 7.5 : 6.5;
  const satFatMax = (dailyKcal * 0.07) / 9;
  const ironMin = gender === 'female' ? 10.5 : 7.5;

  const daily = {
    calories: { min: Math.round(dailyKcal * 0.8), target: dailyKcal, max: Math.round(dailyKcal * 1.08) },
    protein: { min: +(pGrams * 0.85).toFixed(1), target: +pGrams.toFixed(1), max: +(pGrams * 1.3).toFixed(1) },
    fat: { min: +(fGrams * 0.75).toFixed(1), target: +fGrams.toFixed(1), max: +(fGrams * 1.12).toFixed(1) },
    carbs: { min: +(cGrams * 0.82).toFixed(1), target: +cGrams.toFixed(1), max: +(cGrams * 1.12).toFixed(1) },
    sugar: { min: +(sugarTarget * 0.75).toFixed(1), target: +sugarTarget.toFixed(1), max: +(sugarTarget * 1.1).toFixed(1) },
    fiber: { min: fiberTarget, target: fiberTarget + 3, max: fiberTarget * 2.2 },
    salt: { min: 1.5, target: +(saltMax * 0.85).toFixed(1), max: saltMax },
    satFat: { min: 3, target: +(satFatMax * 0.85).toFixed(2), max: +satFatMax.toFixed(2) },
    calcium: { min: 650, target: 750, max: 2000 },
    iron: { min: ironMin, target: +(ironMin * 1.15).toFixed(1), max: 40 },
    vitA: { min: gender === 'male' ? 850 : 700, target: gender === 'male' ? 900 : 750, max: 2400 },
    vitB1: { min: gender === 'male' ? 1.3 : 1.1, target: 1.4, max: 10 },
    vitB2: { min: gender === 'male' ? 1.5 : 1.2, target: 1.5, max: 10 },
    vitC: { min: 100, target: 120, max: 1000 }
  };

  if (scope === 'daily') return daily;

  const slot = MEAL_SLOTS.find((s) => s.id === mealType) || MEAL_SLOTS[1];
  const r = slot.ratio;
  const scaled = {};
  for (const def of NUTRIENT_DEFS) {
    const d = daily[def.key];
    const factor = (v) => Number((v * r).toFixed(def.decimals));
    scaled[def.key] = {
      min: factor(d.min),
      target: factor(d.target),
      max: factor(d.max)
    };
  }
  return scaled;
}

export function instantiateDishFromDb(foodId, ratio = 1.0) {
  const food = FOOD_DATABASE.find((f) => f.id === foodId);
  if (!food) return null;
  return {
    instanceId: `${food.id}_${Math.random().toString(36).slice(2, 8)}`,
    foodId: food.id,
    name: food.name,
    category: food.category,
    unitLabel: food.unitLabel,
    ratio: Number(ratio) || 1.0,
    confidence: 0.96,
    baseNutrients: { ...food.nutrients }
  };
}

export function sumNutrients(dishes = []) {
  const totals = {};
  for (const def of NUTRIENT_DEFS) totals[def.key] = 0;
  for (const dish of dishes) {
    const r = Number(dish.ratio) || 1;
    const base = dish.baseNutrients || dish.nutrients || {};
    for (const def of NUTRIENT_DEFS) {
      totals[def.key] += (Number(base[def.key]) || 0) * r;
    }
  }
  for (const def of NUTRIENT_DEFS) {
    totals[def.key] = Number(totals[def.key].toFixed(def.decimals));
  }
  return totals;
}

export function classifyNutrient(key, value, targetBand) {
  const def = NUTRIENT_DEFS.find((d) => d.key === key);
  if (!def || !targetBand) return { status: 'optimal', label: '適正' };

  if (def.kind === 'max') {
    if (value > targetBand.max) return { status: 'excess', label: '過剰' };
    return { status: 'optimal', label: '適正' };
  }
  if (def.kind === 'min') {
    if (value < targetBand.min * 0.88) return { status: 'low', label: '不足' };
    return { status: 'optimal', label: '適正' };
  }
  // range
  if (value < targetBand.min) return { status: 'low', label: '不足' };
  if (value > targetBand.max) return { status: 'excess', label: '過剰' };
  return { status: 'optimal', label: '適正' };
}

const ADDON_SUGGESTIONS = [
  { trigger: 'vitC', name: 'ブロッコリー または キウイ', detail: 'ビタミンCと食物繊維を一気に補給でき、外食後の抗酸化ケアに最適です。', foodId: 'steamed_broccoli' },
  { trigger: 'fiber', name: 'もずく酢 または ひじき煮', detail: 'わずか20〜80kcalで水溶性食物繊維をプラスし、食後の血糖値・脂質吸収を穏やかにします。', foodId: 'mozuku_su' },
  { trigger: 'calcium', name: 'プレーンヨーグルト または 豆腐小鉢', detail: '日本人に不足しやすいカルシウムを手軽に補えます。', foodId: 'plain_yogurt' },
  { trigger: 'iron', name: '納豆 または ほうれん草のおひたし', detail: '鉄分と植物性たんぱく質を同時にチャージして代謝をサポートします。', foodId: 'natto' },
  { trigger: 'protein', name: '半熟ゆで卵 または 無調整豆乳', detail: '脂質を抑えながら良質なたんぱく質を＋7g前後プラスできます。', foodId: 'soft_boiled_egg' },
  { trigger: 'vitA', name: 'ほうれん草・にんじん等の緑黄色野菜', detail: '粘膜や肌のコンディションを守るビタミンA（β-カロテン）が補えます。', foodId: 'spinach_ohitashi' },
  { trigger: 'vitB1', name: '玄米ごはん または 納豆への置き換え', detail: '糖質をエネルギーに変えるビタミンB1が補給でき、午後のだるさ対策に有効です。', foodId: 'natto' },
  { trigger: 'carbs', name: '小さめのおにぎり または 全粒粉パン', detail: 'エネルギー源となる炭水化物が控えめなので、極端な糖質不足を防ぐと代謝が落ちにくくなります。', foodId: 'whole_wheat_bread' }
];

export function evaluateNutrition(totals, targets, options = {}) {
  const { scope = 'meal', goal = 'lose', customAiAdvice = null } = options;
  const statuses = {};
  const deficient = [];
  const excess = [];
  const optimal = [];

  for (const def of NUTRIENT_DEFS) {
    const band = targets[def.key];
    const val = totals[def.key] || 0;
    const cls = classifyNutrient(def.key, val, band);
    statuses[def.key] = { ...cls, value: val, band };
    if (cls.status === 'low') deficient.push(def);
    else if (cls.status === 'excess') excess.push(def);
    else optimal.push(def);
  }

  // Calculate Asuken-style 100-point Health Score
  let score = 100;

  // 1. Calorie accuracy (up to -26 pts)
  const calBand = targets.calories;
  if (totals.calories > calBand.max) {
    const overRatio = (totals.calories - calBand.max) / Math.max(1, calBand.target);
    score -= Math.min(26, Math.round(overRatio * 48));
  } else if (totals.calories < calBand.min) {
    const underRatio = (calBand.min - totals.calories) / Math.max(1, calBand.target);
    score -= Math.min(20, Math.round(underRatio * 34));
  }

  // 2. PFC balance (up to -28 pts)
  for (const macroKey of ['protein', 'fat', 'carbs']) {
    const st = statuses[macroKey];
    const band = targets[macroKey];
    if (st.status === 'excess') {
      const r = (totals[macroKey] - band.max) / Math.max(1, band.target);
      score -= Math.min(12, Math.max(4, Math.round(r * 22)));
    } else if (st.status === 'low') {
      const r = (band.min - totals[macroKey]) / Math.max(1, band.target);
      score -= Math.min(10, Math.max(3, Math.round(r * 20)));
    }
  }

  // 3. Salt, SatFat & Fiber (up to -24 pts)
  if (statuses.salt.status === 'excess') {
    const r = (totals.salt - targets.salt.max) / Math.max(0.5, targets.salt.max);
    score -= Math.min(11, Math.max(4, Math.round(r * 12)));
  }
  if (statuses.satFat.status === 'excess') {
    const r = (totals.satFat - targets.satFat.max) / Math.max(0.5, targets.satFat.max);
    score -= Math.min(8, Math.max(3, Math.round(r * 9)));
  }
  if (statuses.fiber.status === 'low') {
    score -= 6;
  }

  // 4. Micronutrients (up to -22 pts)
  for (const microKey of ['calcium', 'iron', 'vitA', 'vitB1', 'vitB2', 'vitC']) {
    if (statuses[microKey].status === 'low') score -= 3.5;
  }

  score = totals.calories === 0 ? 0 : Math.max(18, Math.min(100, Math.round(score)));

  // PFC calorie breakdown
  const pKcal = totals.protein * 4;
  const fKcal = totals.fat * 9;
  const cKcal = totals.carbs * 4;
  const pfcSum = Math.max(1, pKcal + fKcal + cKcal);
  const pfcPercent = {
    p: Math.round((pKcal / pfcSum) * 100),
    f: Math.round((fKcal / pfcSum) * 100)
  };
  pfcPercent.c = Math.max(0, 100 - pfcPercent.p - pfcPercent.f);

  let rank = { grade: 'A', badgeText: '素晴らしい栄養バランス！', tone: 'excellent' };
  if (score === 0) {
    rank = { grade: '-', badgeText: '写真を撮影または選択してください', tone: 'neutral' };
  } else if (score >= 82) {
    rank = { grade: 'S', badgeText: '理想的な栄養バランスです！', tone: 'excellent' };
  } else if (score >= 68) {
    rank = { grade: 'A', badgeText: 'あと一歩で満点バランス！', tone: 'good' };
  } else if (score >= 52) {
    rank = { grade: 'B', badgeText: '次の食事で整えれば大丈夫！', tone: 'caution' };
  } else {
    rank = { grade: 'C', badgeText: '次の食事でリセットしましょう！', tone: 'recover' };
  }

  const scopeWord = scope === 'daily' ? '今日のトータル' : 'このお食事';
  let goodPoint = '';
  let improvePoint = '';
  let headline = '';

  if (customAiAdvice && customAiAdvice.goodPoint && customAiAdvice.improvePoint) {
    headline = customAiAdvice.headline || rank.badgeText;
    goodPoint = customAiAdvice.goodPoint;
    improvePoint = customAiAdvice.improvePoint;
  } else if (totals.calories === 0) {
    headline = '食事の写真を撮るだけで、14種類の栄養素をチェックできます';
    goodPoint = '食事の写真を撮るか、バーコード・料理名検索から追加してみてくださいね。';
    improvePoint = '認識された料理の分量（0.5〜1.5人前）や追加メニューもワンタップで微調整できます。';
  } else {
    const goodMacros = ['protein', 'calories', 'fiber']
      .filter((k) => statuses[k].status === 'optimal')
      .map((k) => NUTRIENT_DEFS.find((d) => d.key === k).label);

    if (score >= 80) {
      headline = `${scopeWord}は主食・主菜・副菜のバランスがとても整っています！`;
      goodPoint = `${goodMacros.length ? goodMacros.join('・') : '主要栄養素'}がしっかり適正範囲に収まっており、PFCバランス（P:${pfcPercent.p}% / F:${pfcPercent.f}% / C:${pfcPercent.c}%）も優秀です。食後の満足感と代謝維持を両立できる理想的な内容ですね。`;
    } else if (statuses.protein.status === 'optimal' || totals.protein >= targets.protein.min) {
      headline = `たんぱく質はしっかり確保！少しの工夫でさらにスコアアップできます`;
      goodPoint = `筋肉や肌・代謝の土台になる「たんぱく質（${totals.protein}g）」がきちんと摂れているのが大きな強みです！`;
    } else {
      headline = `${scopeWord}の不足・過剰ポイントを次の食事で上手にカバーしましょう`;
      goodPoint = optimal.length > 0
        ? `${optimal.slice(0, 3).map((d) => d.label).join('・')}は適正ラインに入っています。無理に完璧を目指さず、1日〜2日単位で調整すれば大丈夫ですよ。`
        : `まずはしっかり食事を記録できたことが素晴らしい第一歩です！数値が見える化できると次の一手が選びやすくなります。`;
    }

    const parts = [];
    if (excess.length > 0) {
      const exNames = excess.slice(0, 3).map((d) => d.label).join('・');
      const saltTip = statuses.salt.status === 'excess'
        ? '塩分が多めなので、スープを残すかカリウム豊富な野菜・海藻・果物を一緒に摂るとむくみ対策になります。'
        : '脂質・カロリーが少しオーバー気味なので、次の食事は焼き魚や鶏むね・豆腐などあっさり系を選ぶのがおすすめです。';
      parts.push(`【過剰ケア】${exNames}が目安を超えています。${saltTip}`);
    }
    if (deficient.length > 0) {
      const defNames = deficient.slice(0, 4).map((d) => d.label).join('・');
      parts.push(`【不足プラス】${defNames}が控えめです。下の「ちょい足し提案」から1品プラスすると栄養スコアが一気に伸びますよ！`);
    }
    if (parts.length === 0) {
      parts.push('気になる過剰栄養素も見当たりません。こまめな水分補給を心がけて、この調子をキープしていきましょう！');
    }
    improvePoint = parts.join(' ');
  }

  const addons = [];
  const usedFoodIds = new Set();
  for (const def of deficient) {
    const match = ADDON_SUGGESTIONS.find((a) => a.trigger === def.key && !usedFoodIds.has(a.foodId));
    if (match) {
      addons.push({ ...match, targetNutrient: def.label });
      usedFoodIds.add(match.foodId);
    }
    if (addons.length >= 3) break;
  }
  if (addons.length === 0 && statuses.salt.status === 'excess') {
    addons.push({
      trigger: 'salt',
      targetNutrient: 'カリウム（塩分排出）',
      name: 'キウイフルーツ または もずく酢',
      foodId: 'kiwi'
    });
  }

  return {
    score,
    rank,
    pfcPercent,
    statuses,
    advice: { headline, goodPoint, improvePoint, addons }
  };
}

export function buildSmartDemoFallback({ fileName = '', colorHint = {}, mealType = 'lunch' } = {}) {
  const lower = (fileName || '').toLowerCase();

  const matched = [];
  for (const food of FOOD_DATABASE) {
    if (food.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      matched.push(instantiateDishFromDb(food.id, 1.0));
    }
    if (matched.length >= 4) break;
  }
  if (matched.length > 0) {
    return {
      mode: 'demo',
      mealTitle: `${matched[0].name}を中心とする食事`,
      dishes: matched,
      customAiAdvice: null
    };
  }

  const { greenRatio = 0, warmRatio = 0, brightRatio = 0 } = colorHint;

  if (mealType === 'breakfast' || brightRatio > 0.52) {
    return {
      mode: 'demo',
      mealTitle: 'トースト・卵・ヨーグルトの朝食セット',
      dishes: [
        instantiateDishFromDb('whole_wheat_bread', 1.0),
        instantiateDishFromDb('soft_boiled_egg', 1.0),
        instantiateDishFromDb('green_salad', 1.0),
        instantiateDishFromDb('plain_yogurt', 1.0)
      ],
      customAiAdvice: null
    };
  }

  if (greenRatio > 0.22) {
    return {
      mode: 'demo',
      mealTitle: 'グリルチキンと野菜のプレート',
      dishes: [
        instantiateDishFromDb('grilled_chicken_breast', 1.0),
        instantiateDishFromDb('avocado_veggie_salad', 1.0),
        instantiateDishFromDb('whole_wheat_bread', 1.0)
      ],
      customAiAdvice: null
    };
  }

  if (warmRatio > 0.35) {
    return {
      mode: 'demo',
      mealTitle: 'カレーライス・グリーンサラダ',
      dishes: [
        instantiateDishFromDb('curry_rice', 1.0),
        instantiateDishFromDb('green_salad', 1.0)
      ],
      customAiAdvice: null
    };
  }

  return {
    mode: 'demo',
    mealTitle: '和風バランス定食',
    dishes: [
      instantiateDishFromDb('white_rice', 1.0),
      instantiateDishFromDb('pork_shogayaki', 1.0),
      instantiateDishFromDb('miso_soup_tofu_wakame', 1.0),
      instantiateDishFromDb('spinach_ohitashi', 1.0)
    ],
    customAiAdvice: null
  };
}
