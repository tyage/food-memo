import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NUTRIENT_DEFS,
  isDailyEvaluationFinal,
  computeTargets,
  sumNutrients,
  evaluateNutrition
} from '../shared/nutritionData.js';

const RICE = {
  name: '白米ごはん',
  ratio: 1.0,
  baseNutrients: {
    calories: 234, protein: 3.8, fat: 0.5, carbs: 55.7, sugar: 53.4, fiber: 2.3,
    salt: 0, satFat: 0.15, calcium: 5, iron: 0.2, vitA: 0, vitB1: 0.03, vitB2: 0.02, vitC: 0
  }
};

const CHICKEN = {
  name: '鶏むね肉のグリル',
  ratio: 1.0,
  baseNutrients: {
    calories: 198, protein: 31.2, fat: 6.4, carbs: 1.2, sugar: 1.2, fiber: 0,
    salt: 0.9, satFat: 1.8, calcium: 12, iron: 0.6, vitA: 20, vitB1: 0.12, vitB2: 0.14, vitC: 2
  }
};

const SPINACH = {
  name: 'ほうれん草のおひたし',
  ratio: 1.0,
  baseNutrients: {
    calories: 26, protein: 2.4, fat: 0.3, carbs: 3.4, sugar: 0.8, fiber: 2.6,
    salt: 0.6, satFat: 0.04, calcium: 58, iron: 1.6, vitA: 380, vitB1: 0.08, vitB2: 0.14, vitC: 24
  }
};

describe('nutritionData calculations (2025 DRI daily targets)', () => {
  it('determines when daily score is final vs in progress', () => {
    assert.equal(isDailyEvaluationFinal({ isPastDate: true, loggedMealIds: ['breakfast'], calories: 300, targetCalories: 1950 }), true);
    assert.equal(isDailyEvaluationFinal({ isPastDate: false, loggedMealIds: ['breakfast'], calories: 450, targetCalories: 1950 }), false);
    assert.equal(isDailyEvaluationFinal({ isPastDate: false, loggedMealIds: ['breakfast', 'lunch'], calories: 1100, targetCalories: 1950 }), false);
    assert.equal(isDailyEvaluationFinal({ isPastDate: false, loggedMealIds: ['lunch', 'dinner'], calories: 1400, targetCalories: 1950 }), true);
    assert.equal(isDailyEvaluationFinal({ isPastDate: false, loggedMealIds: ['breakfast', 'lunch'], calories: 1500, targetCalories: 1950 }), true);
  });

  it('computes all 14 daily nutrient target bands aligned with 2025 Japanese DRI', () => {
    for (const gender of ['female', 'male']) {
      for (const goal of ['lose', 'maintain', 'muscle']) {
        const targets = computeTargets({ gender, goal, targetCalories: 2000 });
        for (const def of NUTRIENT_DEFS) {
          assert.ok(targets[def.key], `missing target for ${def.key}`);
          assert.equal(typeof targets[def.key].target, 'number');
        }
      }
    }

    const femaleDaily = computeTargets({ gender: 'female', goal: 'maintain', targetCalories: 1950 });
    const maleDaily = computeTargets({ gender: 'male', goal: 'maintain', targetCalories: 2300 });
    assert.equal(maleDaily.fiber.min, 22);
    assert.equal(femaleDaily.fiber.min, 18);
    assert.equal(maleDaily.salt.max, 7.5);
    assert.equal(femaleDaily.salt.max, 6.5);
    assert.equal(maleDaily.calcium.min, 750);
    assert.equal(femaleDaily.calcium.min, 650);
    assert.equal(maleDaily.vitB1.min, 1.2);
    assert.equal(femaleDaily.vitB1.min, 0.9);
    assert.equal(maleDaily.vitB2.min, 1.7);
    assert.equal(femaleDaily.vitB2.min, 1.2);
    assert.equal(maleDaily.vitA.min, 900);
    assert.equal(femaleDaily.vitA.min, 700);
  });

  it('sums dish nutrients respecting portion ratios', () => {
    const halfRice = { ...RICE, ratio: 0.5 };
    const bigChicken = { ...CHICKEN, ratio: 1.5 };

    const totals = sumNutrients([halfRice, bigChicken]);
    const expectedCal = Math.round(RICE.baseNutrients.calories * 0.5 + CHICKEN.baseNutrients.calories * 1.5);
    assert.equal(totals.calories, expectedCal);
    assert.ok(totals.protein > 45);
  });

  it('evaluates nutrition into 0-100 score, PFC percent summing to 100, and severity-sorted gaps', () => {
    const totals = sumNutrients([RICE, CHICKEN, SPINACH]);
    const targets = computeTargets({ gender: 'female', goal: 'lose', targetCalories: 1650 });

    const inProgress = evaluateNutrition(totals, targets, { isFinal: false });
    assert.equal(inProgress.isFinal, false);
    assert.match(inProgress.advice.headline, /夕食まで記録/);

    const finalEval = evaluateNutrition(totals, targets, { isFinal: true });
    assert.equal(finalEval.isFinal, true);
    assert.ok(finalEval.score >= 20 && finalEval.score <= 100);
    assert.equal(finalEval.pfcPercent.p + finalEval.pfcPercent.f + finalEval.pfcPercent.c, 100);
    assert.equal(Object.keys(finalEval.statuses).length, NUTRIENT_DEFS.length);
    assert.ok(finalEval.advice.headline.length > 0);
    assert.ok(finalEval.advice.goodPoint.length > 0);
    assert.ok(finalEval.advice.improvePoint.length > 0);

    for (let i = 1; i < finalEval.deficient.length; i++) {
      assert.ok(finalEval.deficient[i - 1].gapRatio >= finalEval.deficient[i].gapRatio);
    }
  });
});
