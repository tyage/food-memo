import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NUTRIENT_DEFS,
  computeTargets,
  instantiateDishFromDb,
  sumNutrients,
  evaluateNutrition,
  buildSmartDemoFallback
} from '../shared/nutritionData.js';

describe('nutritionData calculations', () => {
  it('computes all 14 nutrient target bands for male/female and meal/daily scopes', () => {
    for (const gender of ['female', 'male']) {
      for (const goal of ['lose', 'maintain', 'muscle']) {
        for (const scope of ['meal', 'daily']) {
          const targets = computeTargets({ gender, goal, targetCalories: 2000 }, scope, 'lunch');
          for (const def of NUTRIENT_DEFS) {
            assert.ok(targets[def.key], `missing target for ${def.key}`);
            assert.equal(typeof targets[def.key].target, 'number');
          }
        }
      }
    }

    const femaleDaily = computeTargets({ gender: 'female', goal: 'maintain', targetCalories: 1950 }, 'daily');
    const maleDaily = computeTargets({ gender: 'male', goal: 'maintain', targetCalories: 2300 }, 'daily');
    assert.ok(maleDaily.calories.target > femaleDaily.calories.target);
    assert.ok(maleDaily.salt.max > femaleDaily.salt.max);
  });

  it('sums dish nutrients respecting portion ratios', () => {
    const rice = instantiateDishFromDb('white_rice', 0.5);
    const egg = instantiateDishFromDb('soft_boiled_egg', 1.5);
    assert.ok(rice && egg);

    const totals = sumNutrients([rice, egg]);
    const expectedCal = Math.round(rice.baseNutrients.calories * 0.5 + egg.baseNutrients.calories * 1.5);
    assert.equal(totals.calories, expectedCal);
    assert.ok(totals.protein > 0);
  });

  it('evaluates nutrition into 0-100 score, PFC percent summing to 100, and 14 statuses', () => {
    const dishes = [
      instantiateDishFromDb('white_rice', 1.0),
      instantiateDishFromDb('grilled_chicken_breast', 1.0),
      instantiateDishFromDb('spinach_ohitashi', 1.0),
      instantiateDishFromDb('miso_soup_tofu_wakame', 1.0)
    ];
    const totals = sumNutrients(dishes);
    const targets = computeTargets({ gender: 'female', goal: 'lose', targetCalories: 1650 }, 'meal', 'lunch');
    const evaluation = evaluateNutrition(totals, targets, { scope: 'meal', goal: 'lose' });

    assert.ok(evaluation.score >= 18 && evaluation.score <= 100);
    assert.equal(evaluation.pfcPercent.p + evaluation.pfcPercent.f + evaluation.pfcPercent.c, 100);
    assert.equal(Object.keys(evaluation.statuses).length, NUTRIENT_DEFS.length);
    assert.ok(evaluation.advice.headline.length > 0);
    assert.ok(evaluation.advice.goodPoint.length > 0);
    assert.ok(evaluation.advice.improvePoint.length > 0);
  });

  it('builds deterministic demo fallback with valid dishes', () => {
    const fallback = buildSmartDemoFallback({ fileName: 'curry_lunch.jpg', mealType: 'lunch' });
    assert.equal(fallback.mode, 'demo');
    assert.ok(fallback.dishes.length > 0);
  });
});
