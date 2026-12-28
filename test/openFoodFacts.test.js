import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assessOpenFoodFactsQuality, lookupBarcodeProduct } from '../server/openFoodFacts.js';

function mockFetchJson(body, ok = true) {
  return async () => ({
    ok,
    async json() {
      return body;
    }
  });
}

describe('assessOpenFoodFactsQuality', () => {
  it('flags kcal/kJ mismatch, extreme category energy, and >920 kcal/100g', () => {
    const result = assessOpenFoodFactsQuality({
      errorsTags: [],
      warningsTags: [
        'en:nutrition-energy-value-in-kcal-does-not-match-value-in-kj',
        'en:nutrition-value-very-high-for-category-energy'
      ],
      kcalPer100g: 984.6
    });
    assert.equal(result.hasWarning, true);
    assert.ok(result.warningMessage.includes('kcalとkJ'));
    assert.ok(result.warningMessage.includes('異常値'));
    assert.equal(result.matchedTags.length, 2);
  });

  it('ignores harmless micro-salt, packaging, and environmental warnings', () => {
    const result = assessOpenFoodFactsQuality({
      errorsTags: [],
      warningsTags: [
        'en:nutrition-value-under-0-001-g-salt',
        'en:serving-quantity-defined-but-quantity-undefined',
        'en:environmental-score-packaging-packaging-data-missing'
      ],
      kcalPer100g: 279.5
    });
    assert.equal(result.hasWarning, false);
    assert.equal(result.warningMessage, null);
    assert.deepEqual(result.matchedTags, []);
  });

  it('flags nutrition data_quality_errors_tags', () => {
    const result = assessOpenFoodFactsQuality({
      errorsTags: ['en:nutrition-value-over-100-g'],
      warningsTags: [],
      kcalPer100g: 300
    });
    assert.equal(result.hasWarning, true);
    assert.ok(result.warningMessage.includes('エラー'));
  });
});

describe('lookupBarcodeProduct', () => {
  it('preserves raw OFF calories and reports quality warning instead of silently overwriting', async () => {
    const res = await lookupBarcodeProduct('4589749921877', {
      fetchImpl: mockFetchJson({
        status: 1,
        product: {
          product_name_ja: 'ベースブレッド チョコレート',
          brands: 'BASE BREAD',
          serving_size: '1袋 (77g)',
          serving_quantity: 77,
          nutriments: {
            'energy-kcal_serving': 758,
            'energy-kcal_100g': 984.6,
            proteins_serving: 13.6,
            fat_serving: 9.1,
            carbohydrates_serving: 35.4,
            fiber_serving: 5.8,
            sugars_serving: 7.2,
            salt_serving: 0.7
          },
          data_quality_errors_tags: [],
          data_quality_warnings_tags: [
            'en:nutrition-energy-value-in-kcal-does-not-match-value-in-kj',
            'en:nutrition-value-very-high-for-category-energy'
          ]
        }
      })
    });

    assert.equal(res.found, true);
    assert.equal(res.missingNutrition, false);
    assert.equal(res.dish.name, 'BASE BREAD ベースブレッド チョコレート');
    assert.equal(res.dish.baseNutrients.calories, 758);
    // Japanese 糖質 = carbohydrates - fiber (35.4 - 5.8 = 29.6), not OFF sugars (7.2)
    assert.equal(res.dish.baseNutrients.sugar, 29.6);
    assert.ok(res.dataQualityWarning);
  });

  it('scales _100g fallback nutrients by servingScale when _serving is missing for a field', async () => {
    const res = await lookupBarcodeProduct('4900000000001', {
      fetchImpl: mockFetchJson({
        status: 1,
        product: {
          product_name_ja: 'テストパン',
          serving_size: '1個 50g',
          serving_quantity: 50,
          nutriments: {
            'energy-kcal_serving': 150,
            'energy-kcal_100g': 300,
            proteins_serving: 5,
            fat_100g: 10, // missing fat_serving -> should scale by 0.5 => 5.0g
            carbohydrates_serving: 20,
            fiber_100g: 4 // missing fiber_serving -> should scale by 0.5 => 2.0g
          },
          data_quality_errors_tags: [],
          data_quality_warnings_tags: []
        }
      })
    });

    assert.equal(res.found, true);
    assert.equal(res.dataQualityWarning, null);
    assert.equal(res.dish.baseNutrients.calories, 150);
    assert.equal(res.dish.baseNutrients.fat, 5.0);
    assert.equal(res.dish.baseNutrients.fiber, 2.0);
    assert.equal(res.dish.baseNutrients.sugar, 18.0);
  });

  it('flags missingNutrition for non-drink products with all-zero macros, but allows zero-cal tea', async () => {
    const snack = await lookupBarcodeProduct('4900000000002', {
      fetchImpl: mockFetchJson({
        status: 1,
        product: { product_name_ja: 'テストクッキー', nutriments: {} }
      })
    });
    assert.equal(snack.found, true);
    assert.equal(snack.missingNutrition, true);
    assert.ok(snack.dataQualityWarning);

    const tea = await lookupBarcodeProduct('4900000000003', {
      fetchImpl: mockFetchJson({
        status: 1,
        product: { product_name_ja: '緑茶 500ml', nutriments: {} }
      })
    });
    assert.equal(tea.found, true);
    assert.equal(tea.missingNutrition, false);
    assert.equal(tea.dataQualityWarning, null);
  });

  it('returns found: false when Open Food Facts has no product', async () => {
    const res = await lookupBarcodeProduct('4900000000099', {
      fetchImpl: mockFetchJson({ status: 0 })
    });
    assert.deepEqual(res, { found: false, barcode: '4900000000099' });
  });
});
