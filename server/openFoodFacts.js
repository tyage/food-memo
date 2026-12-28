const OFF_FIELDS =
  'product_name,product_name_ja,product_name_en,brands,quantity,serving_size,serving_quantity,product_quantity,nutriments,data_quality_errors_tags,data_quality_warnings_tags';

const OFF_CRITICAL_WARNING_LABELS = new Map([
  ['en:nutrition-energy-value-in-kcal-does-not-match-value-in-kj', 'kcalとkJの値が一致していません'],
  ['en:nutrition-value-very-high-for-category-energy', 'エネルギー値が極端に高めです'],
  ['en:nutrition-value-very-low-for-category-energy', 'エネルギー値が極端に低めです'],
  ['en:nutrition-all-values-zero', '栄養成分がすべて0になっています'],
  ['en:nutrition-no-energy', 'エネルギー値が未登録です']
]);

const OFF_GENERIC_NUTRITION_WARNING_RE =
  /^en:nutrition-.*(does-not-match|mismatch|over-100|higher-than|greater-than|exceeds|very-high-for-category-(energy|fat|proteins|carbohydrates))/i;

const ZERO_CAL_DRINK_RE = /水|water|お茶|緑茶|麦茶|烏龍茶|紅茶|ブラックコーヒー/i;

function nonNegNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function assessOpenFoodFactsQuality({
  errorsTags = [],
  warningsTags = [],
  kcalPer100g = 0
} = {}) {
  const reasons = [];
  const matchedTags = [];

  for (const tag of Array.isArray(errorsTags) ? errorsTags : []) {
    if (typeof tag === 'string' && /^en:(nutrition|energy)-/i.test(tag)) {
      matchedTags.push(tag);
      if (!reasons.includes('栄養成分データにエラーがあります')) {
        reasons.push('栄養成分データにエラーがあります');
      }
    }
  }

  for (const tag of Array.isArray(warningsTags) ? warningsTags : []) {
    if (typeof tag !== 'string') continue;
    const known = OFF_CRITICAL_WARNING_LABELS.get(tag);
    if (known) {
      matchedTags.push(tag);
      if (!reasons.includes(known)) reasons.push(known);
    } else if (OFF_GENERIC_NUTRITION_WARNING_RE.test(tag)) {
      matchedTags.push(tag);
      if (!reasons.includes('栄養成分の値に不整合の警告があります')) {
        reasons.push('栄養成分の値に不整合の警告があります');
      }
    }
  }

  if (nonNegNum(kcalPer100g) > 920) {
    const msg = '100gあたりのエネルギーが異常値です';
    if (!reasons.includes(msg)) reasons.push(msg);
  }

  return {
    hasWarning: reasons.length > 0,
    warningMessage: reasons.length > 0 ? reasons.join('・') : null,
    matchedTags
  };
}

export async function lookupBarcodeProduct(barcode, { fetchImpl = fetch } = {}) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
    barcode
  )}.json?fields=${OFF_FIELDS}`;

  let data = null;
  try {
    const res = await fetchImpl(url, {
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
  const rawName = (p.product_name_ja || p.product_name || p.product_name_en || '').trim();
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
  // Japanese nutrition defines 糖質 as available carbohydrates (炭水化物 − 食物繊維), not OFF's simple sugars (糖類)
  const sugar = carbs > 0 ? Math.max(0, carbs - fiber) : readVal('sugars', 1);
  const salt =
    n.salt_serving != null || n.salt_100g != null
      ? readVal('salt', 1)
      : readVal('sodium', 2.54);
  const satFat = readVal('saturated-fat', 1);

  const baseNutrients = {
    calories: Math.round(rawCalories),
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

  const zeroMacros =
    baseNutrients.calories === 0 &&
    baseNutrients.protein === 0 &&
    baseNutrients.fat === 0 &&
    baseNutrients.carbs === 0;
  const missingNutrition = zeroMacros && !ZERO_CAL_DRINK_RE.test(name);

  const quality = assessOpenFoodFactsQuality({
    errorsTags: p.data_quality_errors_tags,
    warningsTags: p.data_quality_warnings_tags,
    kcalPer100g
  });

  return {
    found: true,
    barcode,
    missingNutrition,
    dataQualityWarning: missingNutrition
      ? 'Open Food Factsに栄養成分の登録がありません'
      : quality.warningMessage,
    qualityTags: quality.matchedTags,
    source: 'openfoodfacts',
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
