// Shared Japanese Food Nutrition Database & Asuken-style Evaluation Engine
// Nutrient values are approximate per 1 standard serving based on Japanese Standard Tables of Food Composition (日本食品標準成分表).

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

export const FOOD_DATABASE = [
  // 主食
  {
    id: 'brown_rice', name: '玄米ごはん', category: '主食', unitLabel: '茶碗1杯 (150g)',
    keywords: ['玄米', 'ご飯', 'ごはん', 'rice', 'brown'],
    nutrients: { calories: 228, protein: 4.2, fat: 1.5, carbs: 51.3, sugar: 49.2, fiber: 2.1, salt: 0.0, satFat: 0.34, calcium: 11, iron: 0.9, vitA: 0, vitB1: 0.24, vitB2: 0.03, vitC: 0 }
  },
  {
    id: 'white_rice', name: '白米ごはん', category: '主食', unitLabel: '茶碗1杯 (150g)',
    keywords: ['白米', 'ご飯', 'ごはん', 'ライス', 'rice'],
    nutrients: { calories: 234, protein: 3.8, fat: 0.5, carbs: 55.7, sugar: 53.4, fiber: 2.3, salt: 0.0, satFat: 0.15, calcium: 5, iron: 0.2, vitA: 0, vitB1: 0.03, vitB2: 0.02, vitC: 0 }
  },
  {
    id: 'whole_wheat_bread', name: '全粒粉トースト', category: '主食', unitLabel: '1枚 (60g)',
    keywords: ['パン', '全粒粉', 'トースト', 'bread', 'toast'],
    nutrients: { calories: 152, protein: 5.8, fat: 2.3, carbs: 28.4, sugar: 24.2, fiber: 4.2, salt: 0.7, satFat: 0.55, calcium: 24, iron: 1.3, vitA: 2, vitB1: 0.14, vitB2: 0.05, vitC: 0 }
  },
  {
    id: 'white_bread', name: '食パン（6枚切り）', category: '主食', unitLabel: '1枚 (60g)',
    keywords: ['食パン', 'トースト', 'パン'],
    nutrients: { calories: 158, protein: 5.3, fat: 2.6, carbs: 28.0, sugar: 25.5, fiber: 2.5, salt: 0.8, satFat: 0.9, calcium: 17, iron: 0.4, vitA: 5, vitB1: 0.05, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'onigiri_salmon', name: 'おにぎり（紅鮭）', category: '主食', unitLabel: '1個 (110g)',
    keywords: ['おにぎり', 'おむすび', '鮭', 'onigiri'],
    nutrients: { calories: 182, protein: 4.9, fat: 1.2, carbs: 38.4, sugar: 36.9, fiber: 1.5, salt: 1.1, satFat: 0.22, calcium: 12, iron: 0.4, vitA: 14, vitB1: 0.05, vitB2: 0.06, vitC: 1 }
  },
  {
    id: 'onigiri_tunamayo', name: 'おにぎり（ツナマヨ）', category: '主食', unitLabel: '1個 (115g)',
    keywords: ['おにぎり', 'ツナマヨ', 'コンビニ'],
    nutrients: { calories: 236, protein: 5.1, fat: 6.4, carbs: 39.2, sugar: 37.7, fiber: 1.5, salt: 1.2, satFat: 0.95, calcium: 9, iron: 0.4, vitA: 12, vitB1: 0.04, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'zaru_soba', name: 'ざるそば', category: '主食', unitLabel: '1人前',
    keywords: ['そば', '蕎麦', 'soba'],
    nutrients: { calories: 318, protein: 12.6, fat: 2.1, carbs: 61.8, sugar: 58.1, fiber: 3.7, salt: 2.4, satFat: 0.4, calcium: 32, iron: 1.6, vitA: 8, vitB1: 0.22, vitB2: 0.09, vitC: 2 }
  },
  {
    id: 'kake_udon', name: 'かけうどん', category: '主食', unitLabel: '1杯',
    keywords: ['うどん', 'udon'],
    nutrients: { calories: 312, protein: 8.5, fat: 1.1, carbs: 65.8, sugar: 63.4, fiber: 2.4, salt: 4.3, satFat: 0.25, calcium: 38, iron: 0.7, vitA: 15, vitB1: 0.07, vitB2: 0.06, vitC: 3 }
  },

  // 主菜（魚・肉・大豆・卵）
  {
    id: 'grilled_salmon', name: '焼き鮭（塩鮭）', category: '主菜', unitLabel: '1切れ (85g)',
    keywords: ['鮭', 'しゃけ', 'サーモン', '焼き魚', 'salmon'],
    nutrients: { calories: 168, protein: 20.8, fat: 9.1, carbs: 0.3, sugar: 0.3, fiber: 0.0, salt: 1.3, satFat: 1.85, calcium: 18, iron: 0.6, vitA: 48, vitB1: 0.16, vitB2: 0.18, vitC: 2 }
  },
  {
    id: 'grilled_mackerel', name: 'サバの塩焼き', category: '主菜', unitLabel: '1切れ (90g)',
    keywords: ['サバ', '鯖', '焼き魚', 'mackerel'],
    nutrients: { calories: 248, protein: 19.2, fat: 18.8, carbs: 0.3, sugar: 0.3, fiber: 0.0, salt: 1.4, satFat: 4.6, calcium: 22, iron: 1.2, vitA: 24, vitB1: 0.12, vitB2: 0.34, vitC: 1 }
  },
  {
    id: 'sashimi_assort', name: 'お刺身盛り合わせ', category: '主菜', unitLabel: '1人前 (110g)',
    keywords: ['刺身', 'さしみ', '魚', 'まぐろ', 'sashimi'],
    nutrients: { calories: 165, protein: 24.5, fat: 6.2, carbs: 1.8, sugar: 1.5, fiber: 0.3, salt: 1.2, satFat: 1.4, calcium: 19, iron: 1.5, vitA: 38, vitB1: 0.14, vitB2: 0.15, vitC: 3 }
  },
  {
    id: 'grilled_chicken_breast', name: 'ハーブグリルチキン（鶏むね）', category: '主菜', unitLabel: '1人前 (120g)',
    keywords: ['チキン', '鶏むね', 'サラダチキン', '鶏肉', 'chicken'],
    nutrients: { calories: 174, protein: 29.4, fat: 5.2, carbs: 0.8, sugar: 0.8, fiber: 0.0, salt: 1.0, satFat: 1.18, calcium: 9, iron: 0.5, vitA: 22, vitB1: 0.12, vitB2: 0.14, vitC: 2 }
  },
  {
    id: 'karaage', name: '鶏の唐揚げ', category: '主菜', unitLabel: '4個 (120g)',
    keywords: ['唐揚げ', 'からあげ', 'フライドチキン', 'karaage'],
    nutrients: { calories: 348, protein: 21.2, fat: 24.5, carbs: 11.4, sugar: 11.0, fiber: 0.4, salt: 1.8, satFat: 5.4, calcium: 15, iron: 0.9, vitA: 46, vitB1: 0.11, vitB2: 0.19, vitC: 4 }
  },
  {
    id: 'pork_shogayaki', name: '豚の生姜焼き', category: '主菜', unitLabel: '1人前',
    keywords: ['生姜焼き', '豚肉', 'pork'],
    nutrients: { calories: 362, protein: 22.8, fat: 24.6, carbs: 10.5, sugar: 9.4, fiber: 1.1, salt: 2.2, satFat: 7.8, calcium: 18, iron: 1.1, vitA: 18, vitB1: 0.78, vitB2: 0.22, vitC: 8 }
  },
  {
    id: 'hamburg_steak', name: 'デミグラスハンバーグ', category: '主菜', unitLabel: '1人前 (160g)',
    keywords: ['ハンバーグ', 'hamburg'],
    nutrients: { calories: 425, protein: 22.4, fat: 29.2, carbs: 17.6, sugar: 16.0, fiber: 1.6, salt: 2.5, satFat: 10.2, calcium: 38, iron: 2.1, vitA: 44, vitB1: 0.18, vitB2: 0.24, vitC: 6 }
  },
  {
    id: 'natto', name: '納豆', category: '主菜', unitLabel: '1パック (45g)',
    keywords: ['納豆', 'なっとう', 'natto'],
    nutrients: { calories: 92, protein: 7.6, fat: 4.6, carbs: 5.8, sugar: 2.7, fiber: 3.1, salt: 0.6, satFat: 0.68, calcium: 42, iron: 1.5, vitA: 0, vitB1: 0.04, vitB2: 0.26, vitC: 0 }
  },
  {
    id: 'soft_boiled_egg', name: '半熟ゆで卵・味玉', category: '主菜', unitLabel: '1個 (55g)',
    keywords: ['卵', 'ゆで卵', '味玉', 'たまご', 'egg'],
    nutrients: { calories: 82, protein: 6.8, fat: 5.6, carbs: 0.6, sugar: 0.6, fiber: 0.0, salt: 0.5, satFat: 1.65, calcium: 28, iron: 1.0, vitA: 82, vitB1: 0.03, vitB2: 0.21, vitC: 0 }
  },
  {
    id: 'tamagoyaki', name: 'だし巻き卵', category: '主菜', unitLabel: '2切れ (70g)',
    keywords: ['卵焼き', 'だし巻き', '玉子焼き'],
    nutrients: { calories: 112, protein: 7.4, fat: 7.2, carbs: 3.8, sugar: 3.8, fiber: 0.0, salt: 0.9, satFat: 1.9, calcium: 32, iron: 1.1, vitA: 92, vitB1: 0.04, vitB2: 0.24, vitC: 0 }
  },
  {
    id: 'hiyayakko', name: '冷奴（絹ごし豆腐）', category: '主菜', unitLabel: '1小鉢 (150g)',
    keywords: ['豆腐', '冷奴', 'tofu'],
    nutrients: { calories: 94, protein: 8.1, fat: 5.0, carbs: 3.6, sugar: 2.8, fiber: 0.8, salt: 0.5, satFat: 0.78, calcium: 115, iron: 1.3, vitA: 6, vitB1: 0.14, vitB2: 0.06, vitC: 2 }
  },

  // 副菜・汁物
  {
    id: 'miso_soup_tofu_wakame', name: '豆腐とわかめの味噌汁', category: '汁物', unitLabel: '1杯',
    keywords: ['味噌汁', 'みそ汁', '汁', 'miso'],
    nutrients: { calories: 58, protein: 4.1, fat: 2.1, carbs: 5.8, sugar: 4.3, fiber: 1.5, salt: 1.4, satFat: 0.32, calcium: 68, iron: 0.9, vitA: 24, vitB1: 0.05, vitB2: 0.06, vitC: 3 }
  },
  {
    id: 'tonjiru', name: '具だくさん豚汁', category: '汁物', unitLabel: '1杯',
    keywords: ['豚汁', 'とんじる', '味噌汁'],
    nutrients: { calories: 146, protein: 7.8, fat: 7.4, carbs: 11.8, sugar: 8.9, fiber: 2.9, salt: 1.7, satFat: 2.2, calcium: 64, iron: 1.2, vitA: 145, vitB1: 0.22, vitB2: 0.09, vitC: 11 }
  },
  {
    id: 'spinach_ohitashi', name: 'ほうれん草のおひたし', category: '副菜', unitLabel: '1小鉢 (75g)',
    keywords: ['ほうれん草', 'おひたし', '青菜', 'spinach'],
    nutrients: { calories: 32, protein: 2.6, fat: 0.9, carbs: 4.1, sugar: 1.8, fiber: 2.3, salt: 0.6, satFat: 0.14, calcium: 58, iron: 1.8, vitA: 315, vitB1: 0.06, vitB2: 0.14, vitC: 24 }
  },
  {
    id: 'avocado_veggie_salad', name: 'アボカドと彩り野菜のサラダ', category: '副菜', unitLabel: '1ボウル',
    keywords: ['アボカド', 'サラダ', 'トマト', 'レタス', 'salad', 'avocado'],
    nutrients: { calories: 178, protein: 3.4, fat: 14.8, carbs: 10.6, sugar: 5.4, fiber: 5.2, salt: 0.5, satFat: 2.35, calcium: 38, iron: 1.1, vitA: 165, vitB1: 0.12, vitB2: 0.18, vitC: 36 }
  },
  {
    id: 'steamed_broccoli', name: 'ブロッコリー（蒸し・茹で）', category: '副菜', unitLabel: '1小鉢 (80g)',
    keywords: ['ブロッコリー', 'broccoli', '野菜'],
    nutrients: { calories: 30, protein: 3.4, fat: 0.4, carbs: 4.5, sugar: 1.0, fiber: 3.5, salt: 0.1, satFat: 0.07, calcium: 40, iron: 0.9, vitA: 64, vitB1: 0.09, vitB2: 0.14, vitC: 96 }
  },
  {
    id: 'green_salad', name: 'グリーンサラダ（和風ドレッシング）', category: '副菜', unitLabel: '1皿',
    keywords: ['サラダ', '野菜サラダ', 'salad'],
    nutrients: { calories: 64, protein: 1.5, fat: 3.8, carbs: 6.4, sugar: 4.2, fiber: 2.2, salt: 0.7, satFat: 0.55, calcium: 32, iron: 0.6, vitA: 118, vitB1: 0.06, vitB2: 0.05, vitC: 24 }
  },
  {
    id: 'hijiki_nimono', name: 'ひじきと大豆の煮物', category: '副菜', unitLabel: '1小鉢 (70g)',
    keywords: ['ひじき', '煮物', '海藻'],
    nutrients: { calories: 78, protein: 4.2, fat: 3.1, carbs: 9.8, sugar: 5.6, fiber: 4.2, salt: 1.0, satFat: 0.48, calcium: 128, iron: 2.4, vitA: 76, vitB1: 0.04, vitB2: 0.07, vitC: 1 }
  },
  {
    id: 'kinpira_gobo', name: 'きんぴらごぼう', category: '副菜', unitLabel: '1小鉢 (65g)',
    keywords: ['きんぴら', 'ごぼう'],
    nutrients: { calories: 86, protein: 1.4, fat: 3.2, carbs: 13.6, sugar: 10.2, fiber: 3.4, salt: 0.9, satFat: 0.45, calcium: 32, iron: 0.5, vitA: 110, vitB1: 0.03, vitB2: 0.03, vitC: 2 }
  },
  {
    id: 'mozuku_su', name: 'もずく酢', category: '副菜', unitLabel: '1カップ (70g)',
    keywords: ['もずく', '海藻', '酢の物'],
    nutrients: { calories: 18, protein: 0.4, fat: 0.1, carbs: 4.4, sugar: 3.0, fiber: 1.4, salt: 0.8, satFat: 0.0, calcium: 16, iron: 0.3, vitA: 8, vitB1: 0.01, vitB2: 0.02, vitC: 1 }
  },

  // 一品料理・外食
  {
    id: 'tonkotsu_chashu_ramen', name: '豚骨チャーシューメン（味玉入り）', category: '一品料理', unitLabel: '1杯',
    keywords: ['ラーメン', '豚骨', 'チャーシューメン', 'ramen', 'noodle'],
    nutrients: { calories: 742, protein: 31.8, fat: 36.4, carbs: 69.5, sugar: 66.2, fiber: 3.3, salt: 5.8, satFat: 13.4, calcium: 96, iron: 2.3, vitA: 98, vitB1: 0.52, vitB2: 0.38, vitC: 4 }
  },
  {
    id: 'shoyu_ramen', name: '醤油ラーメン', category: '一品料理', unitLabel: '1杯',
    keywords: ['醤油ラーメン', 'ラーメン', '中華そば'],
    nutrients: { calories: 512, protein: 20.5, fat: 14.2, carbs: 72.4, sugar: 69.4, fiber: 3.0, salt: 5.4, satFat: 4.8, calcium: 62, iron: 1.8, vitA: 64, vitB1: 0.32, vitB2: 0.24, vitC: 3 }
  },
  {
    id: 'half_fried_rice', name: '半チャーハン', category: '主食', unitLabel: '1皿 (160g)',
    keywords: ['チャーハン', '炒飯', '半チャーハン', 'fried rice'],
    nutrients: { calories: 368, protein: 9.2, fat: 13.8, carbs: 50.4, sugar: 48.8, fiber: 1.6, salt: 2.1, satFat: 3.45, calcium: 26, iron: 0.9, vitA: 56, vitB1: 0.14, vitB2: 0.14, vitC: 3 }
  },
  {
    id: 'curry_rice', name: 'ビーフカレーライス', category: '一品料理', unitLabel: '1皿',
    keywords: ['カレー', 'カレーライス', 'curry'],
    nutrients: { calories: 762, protein: 19.6, fat: 24.8, carbs: 112.4, sugar: 107.6, fiber: 4.8, salt: 3.4, satFat: 8.6, calcium: 48, iron: 2.2, vitA: 175, vitB1: 0.18, vitB2: 0.19, vitC: 16 }
  },
  {
    id: 'gyudon', name: '牛丼（並盛）', category: '一品料理', unitLabel: '1杯',
    keywords: ['牛丼', 'ぎゅうどん', 'gyudon'],
    nutrients: { calories: 652, protein: 20.4, fat: 21.2, carbs: 92.6, sugar: 89.8, fiber: 2.8, salt: 2.7, satFat: 7.4, calcium: 28, iron: 1.7, vitA: 12, vitB1: 0.13, vitB2: 0.17, vitC: 4 }
  },
  {
    id: 'oyakodon', name: '親子丼', category: '一品料理', unitLabel: '1杯',
    keywords: ['親子丼', '丼'],
    nutrients: { calories: 624, protein: 28.6, fat: 14.8, carbs: 91.2, sugar: 88.9, fiber: 2.3, salt: 3.1, satFat: 4.1, calcium: 62, iron: 2.1, vitA: 165, vitB1: 0.16, vitB2: 0.38, vitC: 5 }
  },
  {
    id: 'pasta_bolognese', name: 'ミートソースパスタ', category: '一品料理', unitLabel: '1皿',
    keywords: ['パスタ', 'スパゲッティ', 'ミートソース', 'pasta'],
    nutrients: { calories: 638, protein: 23.4, fat: 17.6, carbs: 93.4, sugar: 87.2, fiber: 6.2, salt: 2.9, satFat: 5.4, calcium: 54, iron: 2.6, vitA: 142, vitB1: 0.24, vitB2: 0.21, vitC: 14 }
  },
  {
    id: 'sushi_set', name: '握り寿司（8貫盛り）', category: '一品料理', unitLabel: '1人前',
    keywords: ['寿司', 'すし', 'お寿司', 'sushi'],
    nutrients: { calories: 478, protein: 24.8, fat: 7.6, carbs: 75.4, sugar: 73.8, fiber: 1.6, salt: 2.8, satFat: 1.7, calcium: 34, iron: 1.8, vitA: 52, vitB1: 0.18, vitB2: 0.19, vitC: 2 }
  },
  {
    id: 'gyoza', name: '焼き餃子（6個）', category: '主菜', unitLabel: '1皿 (6個)',
    keywords: ['餃子', 'ぎょうざ', 'gyoza'],
    nutrients: { calories: 276, protein: 10.2, fat: 13.8, carbs: 27.4, sugar: 25.2, fiber: 2.2, salt: 1.5, satFat: 3.9, calcium: 36, iron: 1.1, vitA: 34, vitB1: 0.21, vitB2: 0.12, vitC: 9 }
  },

  // 間食・乳製品・果物・ドリンク
  {
    id: 'plain_yogurt', name: 'プレーンヨーグルト（無糖）', category: '乳製品・間食', unitLabel: '1カップ (100g)',
    keywords: ['ヨーグルト', 'yogurt'],
    nutrients: { calories: 62, protein: 3.6, fat: 3.0, carbs: 4.9, sugar: 4.9, fiber: 0.0, salt: 0.1, satFat: 1.9, calcium: 120, iron: 0.0, vitA: 33, vitB1: 0.04, vitB2: 0.14, vitC: 1 }
  },
  {
    id: 'soy_milk', name: '無調整豆乳', category: '乳製品・間食', unitLabel: '1本 (200ml)',
    keywords: ['豆乳', 'soy'],
    nutrients: { calories: 92, protein: 7.2, fat: 4.0, carbs: 6.2, sugar: 5.8, fiber: 0.4, salt: 0.0, satFat: 0.58, calcium: 30, iron: 2.4, vitA: 0, vitB1: 0.06, vitB2: 0.04, vitC: 0 }
  },
  {
    id: 'protein_shake', name: 'ホエイプロテイン（水割り）', category: '乳製品・間食', unitLabel: '1杯',
    keywords: ['プロテイン', 'protein'],
    nutrients: { calories: 116, protein: 21.5, fat: 1.6, carbs: 3.8, sugar: 3.6, fiber: 0.2, salt: 0.3, satFat: 0.9, calcium: 135, iron: 0.6, vitA: 90, vitB1: 0.35, vitB2: 0.38, vitC: 32 }
  },
  {
    id: 'banana', name: 'バナナ', category: '果物・間食', unitLabel: '1本 (100g)',
    keywords: ['バナナ', '果物', 'フルーツ', 'banana'],
    nutrients: { calories: 93, protein: 1.1, fat: 0.2, carbs: 22.5, sugar: 21.4, fiber: 1.1, salt: 0.0, satFat: 0.06, calcium: 6, iron: 0.3, vitA: 5, vitB1: 0.05, vitB2: 0.04, vitC: 16 }
  },
  {
    id: 'kiwi', name: 'キウイフルーツ', category: '果物・間食', unitLabel: '1個 (100g)',
    keywords: ['キウイ', '果物', 'フルーツ'],
    nutrients: { calories: 51, protein: 1.0, fat: 0.2, carbs: 13.4, sugar: 10.8, fiber: 2.6, salt: 0.0, satFat: 0.03, calcium: 30, iron: 0.3, vitA: 7, vitB1: 0.01, vitB2: 0.02, vitC: 71 }
  },
  {
    id: 'mixed_nuts', name: '素焼きミックスナッツ', category: '果物・間食', unitLabel: '1袋 (25g)',
    keywords: ['ナッツ', 'アーモンド', '間食', 'nuts'],
    nutrients: { calories: 156, protein: 4.6, fat: 13.8, carbs: 4.9, sugar: 2.6, fiber: 2.3, salt: 0.0, satFat: 1.45, calcium: 38, iron: 0.9, vitA: 1, vitB1: 0.08, vitB2: 0.16, vitC: 0 }
  },
  {
    id: 'cafe_latte', name: 'カフェラテ（無糖）', category: '乳製品・間食', unitLabel: '1杯 (240ml)',
    keywords: ['カフェラテ', 'コーヒー', '牛乳', 'latte'],
    nutrients: { calories: 108, protein: 5.4, fat: 6.1, carbs: 7.9, sugar: 7.9, fiber: 0.0, salt: 0.2, satFat: 3.85, calcium: 176, iron: 0.1, vitA: 62, vitB1: 0.06, vitB2: 0.24, vitC: 1 }
  },
  {
    id: 'shortcake', name: '苺のショートケーキ', category: '果物・間食', unitLabel: '1カット',
    keywords: ['ケーキ', 'スイーツ', 'ショートケーキ', 'cake'],
    nutrients: { calories: 344, protein: 4.6, fat: 21.8, carbs: 33.2, sugar: 32.1, fiber: 1.1, salt: 0.2, satFat: 13.2, calcium: 52, iron: 0.5, vitA: 185, vitB1: 0.04, vitB2: 0.11, vitC: 19 }
  }
];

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

  // Rank & mood for Minori
  let rank = { grade: 'A', mood: '笑顔で太鼓判', badgeText: '素晴らしい栄養バランス！', tone: 'excellent' };
  if (score === 0) {
    rank = { grade: '-', mood: '待機中', badgeText: '写真を撮影または選択してください', tone: 'neutral' };
  } else if (score >= 82) {
    rank = { grade: 'S', mood: '大絶賛', badgeText: '理想的な栄養バランスです！', tone: 'excellent' };
  } else if (score >= 68) {
    rank = { grade: 'A', mood: 'にっこり', badgeText: 'あと一歩で満点バランス！', tone: 'good' };
  } else if (score >= 52) {
    rank = { grade: 'B', mood: '応援モード', badgeText: '次の食事で整えれば大丈夫！', tone: 'caution' };
  } else {
    rank = { grade: 'C', mood: 'リカバリー提案', badgeText: '次の食事でリセットしましょう！', tone: 'recover' };
  }

  // Generate Minori's structured advice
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
    goodPoint = 'サンプル写真をタップするか、お手元の食事写真をアップロードしてみてくださいね。';
    improvePoint = '認識された料理の分量（0.5〜1.5人前）や追加メニューもワンタップで微調整できます。';
  } else {
    // Praise construction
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

    // Improvement construction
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

  // Pick up to 3 targeted addon recommendations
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
      detail: '摂りすぎたナトリウムの排出を助けるカリウム・水溶性食物繊維が手軽に補えます。',
      foodId: 'kiwi'
    });
  }

  return {
    score,
    rank,
    pfcPercent,
    statuses,
    deficientCount: deficient.length,
    excessCount: excess.length,
    optimalCount: optimal.length,
    advice: {
      headline,
      goodPoint,
      improvePoint,
      addons
    }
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
      mealTitle: `${matched[0].name}を中心とするお食事（デモ推定）`,
      dishes: matched,
      customAiAdvice: null
    };
  }

  const { greenRatio = 0, warmRatio = 0, brightRatio = 0 } = colorHint;

  if (mealType === 'breakfast' || brightRatio > 0.52) {
    return {
      mode: 'demo',
      mealTitle: 'トースト＆卵・ヨーグルトの朝食セット（デモ推定）',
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
      mealTitle: 'グリルチキンと彩り野菜のプレート（デモ推定）',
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
      mealTitle: 'カレーライス＆グリーンサラダ（デモ推定）',
      dishes: [
        instantiateDishFromDb('curry_rice', 1.0),
        instantiateDishFromDb('green_salad', 1.0)
      ],
      customAiAdvice: null
    };
  }

  return {
    mode: 'demo',
    mealTitle: '和風バランス定食（デモ推定・料理編集で調整可能）',
    dishes: [
      instantiateDishFromDb('white_rice', 1.0),
      instantiateDishFromDb('pork_shogayaki', 1.0),
      instantiateDishFromDb('miso_soup_tofu_wakame', 1.0),
      instantiateDishFromDb('spinach_ohitashi', 1.0)
    ],
    customAiAdvice: null
  };
}
