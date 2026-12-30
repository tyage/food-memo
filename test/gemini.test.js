import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseMealTextWithGemini, generateAdviceWithGemini } from '../server/gemini.js';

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
              sugar: 65.0,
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

  it('generates next-meal-oriented advice using current meal and same-day context', async () => {
    let capturedPrompt = '';
    const fetchImpl = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      capturedPrompt = body.contents[0].parts[0].text;
      return mockGeminiResponse({
        headline: '昼食や夕食でたんぱく質と野菜を意識すると整います',
        goodPoint: '食パンで朝のエネルギーをしっかり補給できています。',
        improvePoint: '昼食や夕食で魚・卵などのたんぱく質と緑黄色野菜を意識すると、1日のバランスが整いやすくなります。'
      })();
    };

    const res = await generateAdviceWithGemini(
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
        otherMealsToday: [{ mealType: 'lunch', dishes: ['鮭定食'] }],
        profile: { goal: 'maintain', gender: 'female', targetCalories: 1950 }
      },
      { fetchImpl }
    );

    assert.match(capturedPrompt, /食パン/);
    assert.match(capturedPrompt, /鮭定食/);
    assert.match(capturedPrompt, /昼食や夕食/);
    assert.ok(res.advice.goodPoint.includes('食パン'));
    assert.ok(res.advice.improvePoint.includes('昼食や夕食'));
  });
});
