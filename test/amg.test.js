'use strict';
const assert = require('assert');
const amg = require('../src/amg.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS:', name);
}

const DEF = { start: 0.2, step: 0.2, max: 1.5, rule: 'one', tol: 15 };

test('step-up on win and cap at max risk', () => {
  // Start $5,000 -> 0.2% = $10, +0.2% per win -> $20, $30, capped at 1.5% = $75
  assert.strictEqual(amg.calcLadderRisk(5000, 0, 0, 150, 100, DEF), 10);
  assert.strictEqual(amg.calcLadderRisk(5000, 1, 20, 150, 100, DEF), 20);
  assert.strictEqual(amg.calcLadderRisk(5000, 2, 60, 150, 100, DEF), 30);
  // High rung capped at 1.5% ($75) when target is far away
  assert.strictEqual(amg.calcLadderRisk(5000, 10, 0, 500, 500, DEF), 75);
});

test('final winning trade shrinks so 1:2 win lands cleanly on daily target', () => {
  // Running +$120 on $150 target -> remaining $30 -> risk must shrink from $40 (0.8%) to $15
  assert.strictEqual(amg.calcLadderRisk(5000, 3, 120, 150, 100, DEF), 15);
  // Once target reached, allowed risk is 0
  assert.strictEqual(amg.calcLadderRisk(5000, 4, 150, 150, 100, DEF), 0);
});

test('loss rules never increase risk after a loss', () => {
  assert.strictEqual(amg.nextRung(3, false, Object.assign({}, DEF, { rule: 'one' })), 2);
  assert.strictEqual(amg.nextRung(0, false, Object.assign({}, DEF, { rule: 'one' })), 0);
  assert.strictEqual(amg.nextRung(3, false, Object.assign({}, DEF, { rule: 'reset' })), 0);
  assert.strictEqual(amg.nextRung(3, false, Object.assign({}, DEF, { rule: 'two' })), 1);
  assert.strictEqual(amg.nextRung(1, false, Object.assign({}, DEF, { rule: 'two' })), 0);
  // House money caps risk to max(start, 50% of today's profit)
  const house = Object.assign({}, DEF, { rule: 'house' });
  assert.strictEqual(amg.calcLadderRisk(5000, 3, 30, 150, 100, house), 15); // 50% of $30 = $15
  assert.strictEqual(amg.calcLadderRisk(5000, 3, 0, 150, 100, house), 10);  // floor = start $10
});

test('daily loss limit cuts off trading at -2%', () => {
  // Start $5,000, -2% limit = $100. At -$95 running, only $5 room left.
  assert.strictEqual(amg.calcLadderRisk(5000, 0, -95, 150, 100, DEF), 5);
  assert.strictEqual(amg.calcLadderRisk(5000, 0, -100, 150, 100, DEF), 0);
});

test('lot size calculation matches sample ($30.67 at $5 stop -> 0.06 lot)', () => {
  assert.strictEqual(amg.calcLot(30.67, 5), 0.06);
  assert.strictEqual(amg.calcLot(0, 5), 0);
  assert.strictEqual(amg.calcLot(30.67, 0), 0);
});

test('evaluateDay flags above-ladder trades and computes counterfactual', () => {
  // Day 3 sample: start $5,171.80, target $159.14, usual stop $5
  // Ladder says $10.34 (0.02 lot) on all 3 losses; trader took 0.02, 0.04, 0.06 lots
  const res = amg.evaluateDay(
    '2026-12-16',
    { base: 5304.50, targetVal: 159.14 },
    5171.80,
    [
      { id: 'c1', volume: 0.02, realizedPl: -10.34, direction: 'LONG' },
      { id: 'c2', volume: 0.04, realizedPl: -20.00, direction: 'LONG' },
      { id: 'c3', volume: 0.06, realizedPl: -30.00, direction: 'SHORT' }
    ],
    -60.34,
    { maxLoss: 2 },
    5,
    false,
    DEF
  );
  assert.strictEqual(res.followed, 1);
  assert.strictEqual(res.checked, 3);
  assert.strictEqual(res.trades[0].check, 'on');
  assert.strictEqual(res.trades[1].check, 'above');
  assert.strictEqual(res.trades[2].check, 'above');
  assert.strictEqual(res.anyOff, true);
  assert.ok(res.counterfactual > res.pl, 'Counterfactual should lose less than actual');
});

test('five example day scenarios obey +3% target, shrunk final win, and -2% cap', () => {
  const scens = amg.buildExampleScenarios(DEF);
  assert.strictEqual(scens.length, 5);
  assert.strictEqual(scens[0].data.end, 3.00); // Four wins lands exactly on +3%
  assert.strictEqual(scens[0].data.trades[3].shrunk, true);
  assert.strictEqual(scens[3].data.end, -2.00); // Bad day stops cleanly at -2%
  assert.strictEqual(scens[3].data.trades.length, 10); // 10 losses at 0.2%
});

test('custom reward ratio (1:3) adjusts shrunk final trade and scenarios', () => {
  const rr3 = Object.assign({}, DEF, { reward: 3 });
  // Running +$120 on $150 target -> remaining $30 -> at 1:3 reward, risk shrinks to $10
  assert.strictEqual(amg.calcLadderRisk(5000, 3, 120, 150, 100, rr3), 10);
  const scens = amg.buildExampleScenarios(rr3);
  assert.strictEqual(scens[0].data.end, 3.00);
});

console.log(`All ${passed} AMG tests passed.`);
