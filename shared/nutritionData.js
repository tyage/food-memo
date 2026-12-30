// Shared Nutrition Definitions, Goal Target Calculation & Asuken-style Evaluation Engine
// Nutrient targets are based on Japanese Dietary Reference Intakes (日本人の食事摂取基準).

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
  const { scope = 'meal', customAiAdvice = null } = options;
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
    score -= Math.min(11, Math.max(4, Math.round(r * 12)));
  }
  if (statuses.satFat.status === 'excess') {
    const r = (totals.satFat - targets.satFat.max) / Math.max(0.5, targets.satFat.max);
    score -= Math.min(8, Math.max(3, Math.round(r * 9)));
  }
  if (statuses.fiber.status === 'low') {
    score -= 6;
  }

  for (const microKey of ['calcium', 'iron', 'vitA', 'vitB1', 'vitB2', 'vitC']) {
    if (statuses[microKey].status === 'low') score -= 3.5;
  }

  score = totals.calories === 0 ? 0 : Math.max(18, Math.min(100, Math.round(score)));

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
    rank = { grade: '-', badgeText: '写真を撮影または入力してください', tone: 'neutral' };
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
    headline = '写真・バーコード・自由入力で14種類の栄養素をチェックできます';
    goodPoint = '食事の写真を撮るか、バーコードや自由入力から追加してみてくださいね。';
    improvePoint = '追加した料理の分量（0.5〜1.5人前）もワンタップで微調整できます。';
  } else {
    const goodMacros = ['protein', 'calories', 'fiber']
      .filter((k) => statuses[k].status === 'optimal')
      .map((k) => NUTRIENT_DEFS.find((d) => d.key === k).label);

    if (score >= 80) {
      headline = `${scopeWord}は主食・主菜・副菜のバランスがとても整っています！`;
      goodPoint = `${goodMacros.length ? goodMacros.join('・') : '主要栄養素'}が適正範囲に収まっており、PFCバランス（P:${pfcPercent.p}% / F:${pfcPercent.f}% / C:${pfcPercent.c}%）も優秀です。`;
    } else if (statuses.protein.status === 'optimal' || totals.protein >= targets.protein.min) {
      headline = 'たんぱく質はしっかり確保！少しの工夫でさらに整います';
      goodPoint = `たんぱく質（${totals.protein}g）がしっかり摂れているのが強みです。`;
    } else {
      headline = `${scopeWord}の不足・過剰ポイントを次の食事で整えましょう`;
      goodPoint =
        optimal.length > 0
          ? `${optimal.slice(0, 3).map((d) => d.label).join('・')}は適正ラインに入っています。`
          : 'まずは食事を記録できたことが第一歩です。数値を見ながら1〜2日単位で整えていきましょう。';
    }

    const parts = [];
    if (excess.length > 0) {
      const exNames = excess.slice(0, 3).map((x) => x.def.label).join('・');
      parts.push(`${exNames}が目安を超えています。`);
    }
    if (deficient.length > 0) {
      const defNames = deficient.slice(0, 4).map((x) => x.def.label).join('・');
      parts.push(`${defNames}が不足気味です。`);
    }
    if (parts.length === 0) {
      parts.push('大きな過不足は見当たりません。この調子でバランスを保ちましょう。');
    }
    improvePoint = parts.join(' ');
  }

  return {
    score,
    rank,
    pfcPercent,
    statuses,
    deficient,
    excess,
    advice: { headline, goodPoint, improvePoint }
  };
}
