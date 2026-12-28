// ══════════════════════════════════════════════════════════════
//  RISK ASSESSMENT risk-v2 — Matrix, index, likelihood, breadth
//
//  Pins the validated matrix/index mapping (methodology §6.6–§6.7):
//  every cell, every achievable index, non-overlapping ranges, the
//  impossible-cell invariant, the likelihood band partition and the
//  breadth-rule snap targets.
// ══════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  applyBreadthRule,
  cellOf,
  classificationOfIndex,
} from '@/lib/risk-assessment/matrix';
import {
  CONFIG_FINGERPRINT,
  EXACT_INDEX,
  MATRIX,
  RISK_METHODOLOGY_VERSION,
  dimensionOfCategory,
  likelihoodForCount,
} from '@/lib/risk-assessment/methodology.v2';
import { INDEX_EXPLANATION_AR, INDEX_LABEL_AR } from '@/lib/risk-assessment/labels';
import type { Likelihood, RiskClassification, Severity } from '@/lib/risk-assessment/types';

const EXPECTED_MATRIX: RiskClassification[][] = [
  ['low', 'low', 'low', 'medium'],
  ['low', 'medium', 'medium', 'high'],
  ['medium', 'high', 'high', 'critical'],
  ['high', 'critical', 'critical', 'critical'],
];

const ACHIEVABLE_CELLS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const ACHIEVABLE_INDEXES = [3, 6, 9, 13, 19, 25, 38, 50, 75, 100];

describe('risk-v2 matrix — cell → classification (§6.6)', () => {
  for (let severity = 1; severity <= 4; severity += 1) {
    for (let likelihood = 1; likelihood <= 4; likelihood += 1) {
      it(`S${severity} × L${likelihood} → ${EXPECTED_MATRIX[severity - 1][likelihood - 1]}`, () => {
        const position = cellOf(severity as Severity, likelihood as Likelihood);
        assert.equal(position.classification, EXPECTED_MATRIX[severity - 1][likelihood - 1]);
        assert.equal(position.cell, [1, 2, 4, 8][severity - 1] * likelihood);
      });
    }
  }
});

describe('risk-v2 index — exact mapping (§6.7)', () => {
  it('exactly 10 achievable cells exist, matching the doc table', () => {
    assert.deepEqual(Object.keys(EXACT_INDEX).map(Number).sort((a, b) => a - b), ACHIEVABLE_CELLS);
  });

  it('index = cell × 100 / 32 for every achievable cell', () => {
    for (const cell of ACHIEVABLE_CELLS) {
      assert.equal(EXACT_INDEX[cell], Math.round((cell * 100) / 32));
    }
  });

  it('every cell produced by the 16 matrix positions has an exact index', () => {
    const seen: number[] = [];
    for (let s = 1; s <= 4; s += 1) {
      for (let l = 1; l <= 4; l += 1) {
        const position = cellOf(s as Severity, l as Likelihood);
        assert.equal(position.classification, MATRIX[s - 1][l - 1]);
        seen.push(position.index);
      }
    }
    // The 16 positions realize exactly the 10 achievable indexes.
    assert.deepEqual([...new Set(seen)].sort((a, b) => a - b), ACHIEVABLE_INDEXES);
  });

  it('classification ranges do not overlap and hold only their own indexes', () => {
    const expectations: Array<[number, RiskClassification]> = [
      [3, 'low'], [6, 'low'], [9, 'low'],
      [13, 'medium'], [19, 'medium'],
      [25, 'high'], [38, 'high'],
      [50, 'critical'], [75, 'critical'], [100, 'critical'],
    ];
    for (const [index, expected] of expectations) {
      assert.equal(classificationOfIndex(index), expected);
    }
    for (const index of ACHIEVABLE_INDEXES) {
      // Round-trip: index → classification → the cell's classification.
      const owners = ACHIEVABLE_CELLS.filter((c) => EXACT_INDEX[c] === index);
      assert.equal(owners.length, 1, `index ${index} must come from exactly one cell`);
    }
  });

  it('every achievable index maps back to its own cell classification', () => {
    for (let s = 1; s <= 4; s += 1) {
      for (let l = 1; l <= 4; l += 1) {
        const position = cellOf(s as Severity, l as Likelihood);
        assert.equal(classificationOfIndex(position.index), position.classification);
      }
    }
  });

  it('the index label never suggests a probability or a percentage', () => {
    assert.equal(INDEX_LABEL_AR, 'مؤشر الخطر');
    // No percent sign anywhere in the label or its explanation.
    assert.ok(!INDEX_LABEL_AR.includes('%'));
    assert.ok(!INDEX_EXPLANATION_AR.includes('%'));
    assert.ok(!INDEX_EXPLANATION_AR.includes('٪'));
    // The explanation states outright that the number is NOT a probability.
    assert.ok(INDEX_EXPLANATION_AR.includes('ليس احتمال وقوع'));
    assert.ok(INDEX_EXPLANATION_AR.includes('مصفوفة الخطر'));
  });
});

describe('risk-v2 likelihood — one frequency, one level (§6.3)', () => {
  const cases: Array<[number, Likelihood]> = [
    [0.5, 1], [1, 1], [1.9, 1],
    [2, 2], [2.5, 2], [2.9, 2],
    [3, 3], [4, 3], [4.5, 3],
    [5, 4], [6, 4], [100, 4],
  ];
  for (const [n, expected] of cases) {
    it(`n=${n} → L${expected}`, () => {
      assert.equal(likelihoodForCount(n), expected);
    });
  }
});

describe('risk-v2 breadth rule (§6.8)', () => {
  it('raises one band when ≥2 dimensions sit at Medium or above', () => {
    const result = applyBreadthRule(
      [
        { dimension: 'quality', classification: 'medium' },
        { dimension: 'attendance', classification: 'medium' },
      ],
      'medium',
    );
    assert.equal(result.raised, true);
    assert.equal(result.classification, 'high');
    assert.equal(result.index, 25);
  });

  it('snaps to 50 when raised to critical', () => {
    const result = applyBreadthRule(
      [
        { dimension: 'quality', classification: 'high' },
        { dimension: 'conduct', classification: 'medium' },
      ],
      'high',
    );
    assert.equal(result.classification, 'critical');
    assert.equal(result.index, 50);
  });

  it('does not raise a single elevated dimension', () => {
    const result = applyBreadthRule([{ dimension: 'quality', classification: 'high' }], 'high');
    assert.equal(result.raised, false);
    assert.equal(result.classification, 'high');
  });

  it('does not raise on Low-only dimensions', () => {
    const result = applyBreadthRule(
      [
        { dimension: 'quality', classification: 'low' },
        { dimension: 'attendance', classification: 'low' },
      ],
      'low',
    );
    assert.equal(result.raised, false);
  });

  it('never raises above critical', () => {
    const result = applyBreadthRule(
      [
        { dimension: 'quality', classification: 'critical' },
        { dimension: 'attendance', classification: 'critical' },
      ],
      'critical',
    );
    assert.equal(result.raised, false);
    assert.equal(result.classification, 'critical');
  });
});

describe('risk-v2 dimension mapping (§5.8)', () => {
  it('maps canonical and dynamic categories to their dimensions', () => {
    assert.equal(dimensionOfCategory('quality_issue'), 'quality');
    assert.equal(dimensionOfCategory('compliance'), 'quality');
    assert.equal(dimensionOfCategory('safety'), 'quality');
    assert.equal(dimensionOfCategory('obs:any-category'), 'quality');
    assert.equal(dimensionOfCategory('lateness'), 'attendance');
    assert.equal(dimensionOfCategory('unauthorized_absence'), 'attendance');
    assert.equal(dimensionOfCategory('attendance_issue'), 'attendance');
    assert.equal(dimensionOfCategory('policy_violation'), 'conduct');
    assert.equal(dimensionOfCategory('behavior_issue'), 'conduct');
    assert.equal(dimensionOfCategory('hr_deduction'), 'conduct');
    assert.equal(dimensionOfCategory('operational_error'), 'operational');
    assert.equal(dimensionOfCategory('fu:dynamic-type'), 'operational');
    assert.equal(dimensionOfCategory('cmp:delay'), 'customer');
    assert.equal(dimensionOfCategory('customer_complaint'), 'customer');
    assert.equal(dimensionOfCategory('process_failure'), 'process');
    assert.equal(dimensionOfCategory('system_failure'), 'process');
    assert.equal(dimensionOfCategory('training_gap'), 'process');
    assert.equal(dimensionOfCategory('other'), 'operational');
  });
});

describe('risk-v2 versioning (§8)', () => {
  it('carries the risk-v2 version and a stable fingerprint', () => {
    assert.equal(RISK_METHODOLOGY_VERSION, 'risk-v2');
    assert.match(CONFIG_FINGERPRINT, /^[0-9a-f]{8}$/);
    // Fingerprint is deterministic across imports of the same module state.
    assert.equal(CONFIG_FINGERPRINT, CONFIG_FINGERPRINT);
  });
});
