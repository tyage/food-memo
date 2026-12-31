// Shared Nutrition Definitions, 2025 Japanese DRI Target Calculation & Evaluation Engine
// Targets follow Ministry of Health, Labour and Welfare "Dietary Reference Intakes for Japanese (2025)".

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
  { id: 'breakfast', label: '朝食', ratio: 0.25 },
  { id: 'lunch', label: '昼食', ratio: 0.40 },
  { id: 'dinner', label: '夕食', ratio: 0.35 },
  { id: 'snack', label: '間食', ratio: 0 }
];

export const SNACK_ONLY_RATIO = 0.15;

export function computeEvaluationContext({ isPastDate = false, loggedMealIds = [] } = {}) {
  const present = new Set(Array.isArray(loggedMealIds) ? loggedMealIds : []);
  if (isPastDate || present.has('dinner') || present.size === 0) {
    return {
      isFullDay: true,
      ratio: 1.0,
      scopeLabel: '1日',
      nutrientTitle: '1日の栄養素'
    };
  }

  let ratio = 0;
  for (const slot of MEAL_SLOTS) {
    if (slot.ratio > 0 && present.has(slot.id)) {
      ratio += slot.ratio;
    }
  }
  if (ratio <= 0 && present.has('snack')) {
    ratio = SNACK_ONLY_RATIO;
  }
  ratio = Number(Math.min(1, ratio || 1.0).toFixed(2));

  let scopeLabel = 'ここまで';
  if (present.has('breakfast') && present.has('lunch')) {
    scopeLabel = present.has('snack') ? '朝・昼・間食' : '朝・昼まで';
  } else {
    const labels = MEAL_SLOTS.filter((s) => present.has(s.id)).map((s) => s.label);
    if (labels.length > 0) scopeLabel = labels.join('・');
  }

  return {
    isFullDay: false,
    ratio,
    scopeLabel,
    nutrientTitle: `${scopeLabel}の栄養素`
  };
}

export function computeTargets(profile = {}, ratio = 1.0) {
  const goalKey = GOAL_PRESETS[profile.goal] ? profile.goal : 'lose';
  const preset = GOAL_PRESETS[goalKey];
  const dailyKcal = Number(profile.targetCalories) || preset.defaultCalories;
  const isMale = profile.gender === 'male';

  const pGrams = (dailyKcal * preset.pfcRatio.p) / 4;
  const fGrams = (dailyKcal * preset.pfcRatio.f) / 9;
  const cGrams = (dailyKcal * preset.pfcRatio.c) / 4;

  // Dietary Reference Intakes for Japanese (2025), adults (30-49y reference)
  const fiberMin = isMale ? 22 : 18;
  const sugarTarget = Math.max(90, cGrams - fiberMin);
  const saltMax = isMale ? 7.5 : 6.5;
  const satFatMax = (dailyKcal * 0.07) / 9;
  const calciumMin = isMale ? 750 : 650;
  const ironMin = isMale ? 7.5 : 10.5;
  const vitAMin = isMale ? 900 : 700;
  const vitB1Min = isMale ? 1.2 : 0.9;
  const vitB2Min = isMale ? 1.7 : 1.2;

  const daily = {
    calories: {
      min: Math.max(900, dailyKcal - 200),
      target: dailyKcal,
      max: dailyKcal + 200
    },
    protein: { min: +(pGrams * 0.85).toFixed(1), target: +pGrams.toFixed(1), max: +(pGrams * 1.3).toFixed(1) },
    fat: { min: +(fGrams * 0.75).toFixed(1), target: +fGrams.toFixed(1), max: +(fGrams * 1.15).toFixed(1) },
    carbs: { min: +(cGrams * 0.82).toFixed(1), target: +cGrams.toFixed(1), max: +(cGrams * 1.12).toFixed(1) },
    sugar: { min: +(sugarTarget * 0.75).toFixed(1), target: +sugarTarget.toFixed(1), max: +(sugarTarget * 1.1).toFixed(1) },
    fiber: { min: fiberMin, target: fiberMin, max: fiberMin * 2.2 },
    salt: { min: 0, target: saltMax, max: saltMax },
    satFat: { min: 0, target: +satFatMax.toFixed(2), max: +satFatMax.toFixed(2) },
    calcium: { min: calciumMin, target: calciumMin, max: 2500 },
    iron: { min: ironMin, target: ironMin, max: 40 },
    vitA: { min: vitAMin, target: vitAMin, max: 2700 },
    vitB1: { min: vitB1Min, target: vitB1Min, max: 10 },
    vitB2: { min: vitB2Min, target: vitB2Min, max: 10 },
    vitC: { min: 100, target: 100, max: 1000 }
  };

  const r = Number.isFinite(ratio) && ratio > 0 ? Math.min(1, ratio) : 1.0;
  if (r >= 0.999) return daily;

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
  if (value < targetBand.min) return { status: 'low', label: '不足' };
  if (value > targetBand.max) return { status: 'excess', label: '過剰' };
  return { status: 'optimal', label: '適正' };
}

export function evaluateNutrition(totals, targets, options = {}) {
  const { scopeLabel = '1日', customAiAdvice = null } = options;
  const statuses = {};
  const deficient = [];
  const excess = [];
  const optimal = [];

  for (const def of NUTRIENT_DEFS) {
    const band = targets[def.key];
    const val = totals[def.key] || 0;
    const cls = classifyNutrient(def.key, val, band);
    statuses[def.key] = { ...cls, value: val, band };
    if (cls.status === 'low') {
      const gapRatio = band.min > 0 ? (band.min - val) / band.min : 0;
      deficient.push({ def, value: val, band, gapRatio });
    } else if (cls.status === 'excess') {
      const excessRatio = band.max > 0 ? (val - band.max) / band.max : 0;
      excess.push({ def, value: val, band, excessRatio });
    } else {
      optimal.push(def);
    }
  }

  deficient.sort((a, b) => b.gapRatio - a.gapRatio);
  excess.sort((a, b) => b.excessRatio - a.excessRatio);

  let score = 100;

  const calBand = targets.calories;
  if (totals.calories > calBand.max) {
    const overRatio = (totals.calories - calBand.max) / Math.max(1, calBand.target);
    score -= Math.min(26, Math.round(overRatio * 48));
  } else if (totals.calories < calBand.min) {
    const underRatio = (calBand.min - totals.calories) / Math.max(1, calBand.target);
    score -= Math.min(20, Math.round(underRatio * 34));
  }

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

  if (statuses.salt.status === 'excess') {
    const r = (totals.salt - targets.salt.max) / Math.max(0.5, targets.salt.max);
    score -= Math.min(10, Math.max(3, Math.round(r * 10)));
  }
  if (statuses.satFat.status === 'excess') {
    const r = (totals.satFat - targets.satFat.max) / Math.max(0.5, targets.satFat.max);
    score -= Math.min(7, Math.max(2, Math.round(r * 8)));
  }
  if (statuses.fiber.status === 'low') {
    score -= 6;
  }

  for (const microKey of ['calcium', 'iron', 'vitA', 'vitB1', 'vitB2', 'vitC']) {
    if (statuses[microKey].status === 'low') score -= 3.5;
  }

  score = totals.calories === 0 ? 0 : Math.max(20, Math.min(100, Math.round(score)));

  const pKcal = totals.protein * 4;
  const fKcal = totals.fat * 9;
  const cKcal = totals.carbs * 4;
  const pfcSum = Math.max(1, pKcal + fKcal + cKcal);
  const pfcPercent = {
    p: Math.round((pKcal / pfcSum) * 100),
    f: Math.round((fKcal / pfcSum) * 100)
  };
  pfcPercent.c = Math.max(0, 100 - pfcPercent.p - pfcPercent.f);

  let goodPoint = '';
  let improvePoint = '';
  let headline = '';

  if (customAiAdvice && customAiAdvice.goodPoint && customAiAdvice.improvePoint) {
    headline = customAiAdvice.headline || `${scopeLabel}の栄養バランス`;
    goodPoint = customAiAdvice.goodPoint;
    improvePoint = customAiAdvice.improvePoint;
  } else if (totals.calories === 0) {
    headline = '食事を記録すると14種類の栄養バランスを確認できます';
    goodPoint = '写真・バーコード・自由入力のいずれかから記録できます。';
    improvePoint = '1日や数日単位でゆるやかにバランスを整えていきましょう。';
  } else {
    const goodMacros = ['protein', 'calories', 'fiber']
      .filter((k) => statuses[k].status === 'optimal')
      .map((k) => NUTRIENT_DEFS.find((d) => d.key === k).label);

    if (score >= 80) {
      headline = `${scopeLabel}のバランスがよく整っています`;
      goodPoint = `${goodMacros.length ? goodMacros.join('・') : '主要栄養素'}が適正範囲に収まっており、PFCバランス（P:${pfcPercent.p}% / F:${pfcPercent.f}% / C:${pfcPercent.c}%）も良好です。`;
    } else if (statuses.protein.status === 'optimal' || totals.protein >= targets.protein.min) {
      headline = 'たんぱく質はしっかり確保できています';
      goodPoint = `たんぱく質（${totals.protein}g）が${scopeLabel}の目安を満たしています。`;
    } else {
      headline = `${scopeLabel}の過不足を次の食事で整えましょう`;
      goodPoint =
        optimal.length > 0
          ? `${optimal.slice(0, 3).map((d) => d.label).join('・')}は適正ラインに入っています。`
          : 'まずは記録を残せています。次の食事でゆるやかに調整していきましょう。';
    }

    const parts = [];
    if (excess.length > 0) {
      const exNames = excess.slice(0, 3).map((x) => x.def.label).join('・');
      parts.push(`${exNames}が${scopeLabel}の目安を超えています。`);
    }
    if (deficient.length > 0) {
      const defNames = deficient.slice(0, 3).map((x) => x.def.label).join('・');
      parts.push(`次の食事では${defNames}を意識すると整いやすくなります。`);
    }
    if (parts.length === 0) {
      parts.push('大きな過不足はありません。この調子で続けましょう。');
    }
    improvePoint = parts.join(' ');
  }

  return {
    score,
    pfcPercent,
    statuses,
    deficient,
    excess,
    advice: { headline, goodPoint, improvePoint }
  };
}

function fnv1a32(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function computeAdviceSignature({ ratio = 1.0, loggedMealIds = [], dishes = [], profile = {} } = {}) {
  const sortedMeals = [...new Set(Array.isArray(loggedMealIds) ? loggedMealIds : [])].sort();
  const compactDishes = (Array.isArray(dishes) ? dishes : [])
    .filter((d) => d && d.name)
    .map((d) => {
      const b = d.baseNutrients || d.nutrients || {};
      return [
        String(d.name).trim(),
        Number((Number(d.ratio) || 1).toFixed(2)),
        Math.round(Number(b.calories) || 0),
        Math.round((Number(b.protein) || 0) * 10),
        Math.round((Number(b.fat) || 0) * 10),
        Math.round((Number(b.carbs) || 0) * 10)
      ];
    });
  const canonical = JSON.stringify({
    r: Number((Number(ratio) || 1).toFixed(2)),
    m: sortedMeals,
    p: [profile.goal || 'lose', profile.gender || 'female', Number(profile.targetCalories) || 0],
    d: compactDishes
  });
  return `v1_${fnv1a32(canonical, 0x811c9dc5)}${fnv1a32(canonical, 0x9e3779b1)}`;
}
