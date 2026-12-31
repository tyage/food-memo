import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NUTRIENT_DEFS,
  computeEvaluationContext,
  computeAdviceSignature,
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

describe('nutritionData calculations (2025 DRI per-meal cumulative targets)', () => {
  it('computes evaluation context and cumulative ratio (25/40/35) for mid-day vs completed days', () => {
    const breakfast = computeEvaluationContext({ isPastDate: false, loggedMealIds: ['breakfast'] });
    assert.equal(breakfast.ratio, 0.25);
    assert.equal(breakfast.isFullDay, false);
    assert.equal(breakfast.nutrientTitle, '朝食の栄養素');

    const thruLunch = computeEvaluationContext({ isPastDate: false, loggedMealIds: ['breakfast', 'lunch'] });
    assert.equal(thruLunch.ratio, 0.65);
    assert.equal(thruLunch.nutrientTitle, '朝・昼までの栄養素');

    const withDinner = computeEvaluationContext({ isPastDate: false, loggedMealIds: ['lunch', 'dinner'] });
    assert.equal(withDinner.ratio, 1.0);
    assert.equal(withDinner.isFullDay, true);
    assert.equal(withDinner.nutrientTitle, '1日の栄養素');

    const pastDay = computeEvaluationContext({ isPastDate: true, loggedMealIds: ['breakfast'] });
    assert.equal(pastDay.ratio, 1.0);
    assert.equal(pastDay.isFullDay, true);

    const snackOnly = computeEvaluationContext({ isPastDate: false, loggedMealIds: ['snack'] });
    assert.equal(snackOnly.ratio, 0.15);
    assert.equal(snackOnly.nutrientTitle, '間食の栄養素');
  });

  it('produces deterministic Firestore-safe signatures that react to meal, ratio, and profile changes', () => {
    const profile = { goal: 'lose', gender: 'female', targetCalories: 1650 };
    const sig1 = computeAdviceSignature({ ratio: 0.65, loggedMealIds: ['lunch', 'breakfast'], dishes: [RICE, CHICKEN], profile });
    const sig2 = computeAdviceSignature({ ratio: 0.65, loggedMealIds: ['breakfast', 'lunch'], dishes: [RICE, CHICKEN], profile });
    const sigDiffRatio = computeAdviceSignature({ ratio: 1.0, loggedMealIds: ['breakfast', 'lunch'], dishes: [RICE, CHICKEN], profile });
    const sigDiffDish = computeAdviceSignature({ ratio: 0.65, loggedMealIds: ['breakfast', 'lunch'], dishes: [RICE, SPINACH], profile });

    assert.match(sig1, /^v1_[0-9a-f]{16}$/);
    assert.equal(sig1, sig2);
    assert.notEqual(sig1, sigDiffRatio);
    assert.notEqual(sig1, sigDiffDish);
  });

  it('computes all 14 nutrient target bands aligned with 2025 Japanese DRI', () => {
    for (const gender of ['female', 'male']) {
      for (const goal of ['lose', 'maintain', 'muscle']) {
        for (const ratio of [0.25, 0.65, 1.0]) {
          const targets = computeTargets({ gender, goal, targetCalories: 2000 }, ratio);
          for (const def of NUTRIENT_DEFS) {
            assert.ok(targets[def.key], `missing target for ${def.key}`);
            assert.equal(typeof targets[def.key].target, 'number');
          }
        }
      }
    }

    const femaleDaily = computeTargets({ gender: 'female', goal: 'maintain', targetCalories: 1950 }, 1.0);
    const maleDaily = computeTargets({ gender: 'male', goal: 'maintain', targetCalories: 2300 }, 1.0);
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
    const targets = computeTargets({ gender: 'female', goal: 'lose', targetCalories: 1650 }, 0.4);
    const evaluation = evaluateNutrition(totals, targets, { scopeLabel: '昼食' });

    assert.ok(evaluation.score >= 20 && evaluation.score <= 100);
    assert.equal(evaluation.pfcPercent.p + evaluation.pfcPercent.f + evaluation.pfcPercent.c, 100);
    assert.equal(Object.keys(evaluation.statuses).length, NUTRIENT_DEFS.length);
    assert.ok(evaluation.advice.headline.length > 0);
    assert.ok(evaluation.advice.goodPoint.length > 0);
    assert.ok(evaluation.advice.improvePoint.length > 0);

    for (let i = 1; i < evaluation.deficient.length; i++) {
      assert.ok(evaluation.deficient[i - 1].gapRatio >= evaluation.deficient[i].gapRatio);
    }
  });
});
