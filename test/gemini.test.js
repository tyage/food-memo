import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseMealTextWithGemini, suggestAdviceAndAddonsWithGemini } from '../server/gemini.js';

function mockGeminiResponse(payloadObj, status = 200) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }]
    }),
    text: async () => JSON.stringify(payloadObj)
  });
}

describe('server/gemini AI helpers', () => {
  const prevKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-dummy-key';
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  });

  it('parses free-text meal descriptions into normalized dishes with 14 nutrients', async () => {
    let capturedPrompt = '';
    const fetchImpl = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      capturedPrompt = body.contents[0].parts[0].text;
      return mockGeminiResponse({
        mealTitle: '納豆ごはんとゆで卵',
        dishes: [
          {
            name: '納豆ごはん',
            category: '主食',
            unitLabel: '茶碗1杯 + 1パック',
            nutrients: {
              calories: 324.4,
              protein: 11.2,
              fat: 5.5,
              carbs: 60.0,
              sugar: 65.0, // intentionally > carbs to test sugar normalization
              fiber: 5.6,
              salt: 0.7,
              satFat: 0.9,
              calcium: 48,
              iron: 1.8,
              vitA: 0,
              vitB1: 0.06,
              vitB2: 0.27,
              vitC: 0
            }
          },
          {
            name: 'ゆで卵',
            category: '主菜',
            unitLabel: '1個',
            nutrients: { calories: 76, protein: 6.2, fat: 5.2, carbs: 0.2 }
          }
        ]
      })();
    };

    const res = await parseMealTextWithGemini(
      { text: '納豆ごはんとゆで卵1個', mealType: '朝食', profile: { goal: 'lose', targetCalories: 1650 } },
      { fetchImpl }
    );

    assert.match(capturedPrompt, /納豆ごはんとゆで卵1個/);
    assert.equal(res.dishes.length, 2);
    assert.equal(res.dishes[0].baseNutrients.calories, 324);
    assert.equal(res.dishes[0].baseNutrients.sugar, 54.4);
    assert.equal(res.dishes[1].baseNutrients.fiber, 0);
  });

  it('generates context-aware addons and filters out duplicates from current meal, same day, and excludeNames', async () => {
    let capturedPrompt = '';
    const fetchImpl = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      capturedPrompt = body.contents[0].parts[0].text;
      return mockGeminiResponse({
        advice: {
          headline: 'たんぱく質が優秀、野菜と果物を少し足すと満点に近づきます',
          goodPoint: '食パンとゆで卵で朝のエネルギーとたんぱく質が摂れています。',
          improvePoint: '食物繊維とビタミンCが不足気味なので、果物や生野菜を1品添えるとバランスが整います。'
        },
        addons: [
          {
            name: '食パン', // duplicate of current dish -> must be filtered
            category: '主食',
            unitLabel: '1枚',
            reason: '重複テスト',
            nutrients: { calories: 158 }
          },
          {
            name: '納豆', // duplicate of otherMealsToday -> must be filtered
            category: '主菜',
            unitLabel: '1パック',
            reason: '同日重複テスト',
            nutrients: { calories: 90 }
          },
          {
            name: 'キウイフルーツ 1個', // in excludeNames -> must be filtered
            category: '果物・間食',
            unitLabel: '1個',
            reason: '除外テスト',
            nutrients: { calories: 51, vitC: 71 }
          },
          {
            name: 'ミニトマト 6個',
            category: '副菜',
            unitLabel: '6個 (90g)',
            reason: 'パンの朝食にそのまま添えられ、不足しているビタミンCと食物繊維を27kcalで補えます。',
            nutrients: { calories: 27, protein: 1.0, fat: 0.1, carbs: 6.5, sugar: 5.2, fiber: 1.3, vitC: 29 }
          }
        ]
      })();
    };

    const res = await suggestAdviceAndAddonsWithGemini(
      {
        scope: 'meal',
        mealType: 'breakfast',
        dishes: [
          {
            name: '食パン',
            ratio: 1,
            baseNutrients: { calories: 158, protein: 5.3, fat: 2.6, carbs: 28, sugar: 25.5, fiber: 2.5, salt: 0.8 }
          }
        ],
        otherMealsToday: [{ mealType: 'lunch', dishes: ['納豆'] }],
        profile: { goal: 'maintain', gender: 'female', targetCalories: 1950 },
        excludeNames: ['キウイフルーツ 1個']
      },
      { fetchImpl }
    );

    assert.match(capturedPrompt, /食パン/);
    assert.match(capturedPrompt, /キウイフルーツ 1個/);
    assert.equal(res.addons.length, 1);
    assert.equal(res.addons[0].name, 'ミニトマト 6個');
    assert.equal(res.addons[0].baseNutrients.calories, 27);
    assert.ok(res.advice.headline.includes('たんぱく質'));
  });
});
