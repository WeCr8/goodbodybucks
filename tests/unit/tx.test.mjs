// Unit tests for the pure write builders (no emulator needed): node --test tests/unit/tx.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as tx from '../../public/js/tx.js';
import { defaultCatalog, buildCatalog, catalogToConfig, toCents } from '../../public/js/catalog-defaults.js';

const cat = defaultCatalog();
const wallet = (o = {}) => ({ balanceCents: 1000, minutes: 0, locked: false, updatedTs: {}, ...o });

test('cents conversion avoids float drift', () => {
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(2.25), 225);
  assert.equal(cat.screen.tab45.costCents, 225);
  assert.equal(cat.rewards.math_correct.deltaCents, 25);
});

test('legacy config lists merge over defaults (old app.py behaviour)', () => {
  const c = buildCatalog({ food: [{ id: 'pizza', label: 'Pizza', category: 'Dinner', cost_gb: 4.5 }, { id: 'l_coke', label: 'Coke', cost_gb: 1.25 }] });
  assert.equal(c.food.pizza.costCents, 450);
  assert.equal(c.food.l_coke.costCents, 125);
  assert.ok(c.food.b_eggs);
  const ui = catalogToConfig(c);
  assert.equal(ui.food[0].id, 'pizza');
  assert.equal(ui.food[0].cost_gb, 4.5);
});

test('purchase writes: exact cost, minutes, and guards', () => {
  const w = tx.purchaseWrites({ fid: 'f', kidUid: 'k', wallet: wallet(), catalog: cat, type: 'screen', itemId: 'tab20', purchaseId: 'p1' });
  assert.equal(w[0].data.costCents, 100);
  assert.deepEqual([w[1].data.balanceCents, w[1].data.minutes, w[1].data.lastTxId], [900, 20, 'p1']);
  assert.throws(() => tx.purchaseWrites({ fid: 'f', kidUid: 'k', wallet: wallet({ balanceCents: 10 }), catalog: cat, type: 'food', itemId: 'd_spaghetti', purchaseId: 'p' }), /Not enough/);
  assert.throws(() => tx.purchaseWrites({ fid: 'f', kidUid: 'k', wallet: wallet({ locked: true }), catalog: cat, type: 'screen', itemId: 'tab10', purchaseId: 'p' }), /locked/);
  assert.throws(() => tx.purchaseWrites({ fid: 'f', kidUid: 'k', wallet: { balanceGb: 5 }, catalog: cat, type: 'food', itemId: 'l_coke', purchaseId: 'p' }), /parent/);
});

test('session minutes: per started minute', () => {
  const start = 1_000_000;
  assert.equal(tx.elapsedMinutes(start, start), 0);
  assert.equal(tx.elapsedMinutes(start, start + 1), 1);
  assert.equal(tx.elapsedMinutes(start, start + 60000), 1);
  assert.equal(tx.elapsedMinutes(start, start + 60001), 2);
  assert.equal(tx.remainingMinutes({ minutes: 10 }, { active: true, startMs: start }, start + 125000), 7);
  assert.equal(tx.remainingMinutes({ minutes: 1 }, { active: true, startMs: start }, start + 9e6), 0);
  const stop = tx.stopSessionWrites({ fid: 'f', kidUid: 'k', wallet: { minutes: 10 }, session: { active: true, startMs: start }, nowMs: start + 61000, extraMinutes: 1 });
  assert.equal(stop[1].data.minutes, 7);
});

test('time consequence settles a running session first', () => {
  const start = 5_000_000;
  const w = tx.timeConsequenceWrites({ fid: 'f', actorUid: 'p', kidUid: 'k', wallet: { minutes: 30, locked: false }, session: { active: true, startMs: start }, consequence: { id: 'minus5', delta_minutes: -5 }, nowMs: start + 10 * 60000, ledgerId: 'l' });
  assert.equal(w[0].data.minutes, 15); // 30 - 10 used - 5
  assert.equal(w[1].data.startTs, tx.SERVER_TS); // clock restarted, still running
  const lock = tx.timeConsequenceWrites({ fid: 'f', actorUid: 'p', kidUid: 'k', wallet: { minutes: 30, locked: false }, session: { active: true, startMs: start }, consequence: { id: 'lock_day', lock: true }, nowMs: start, ledgerId: 'l' });
  assert.equal(lock[1].data.active, false);
});

test('balance adjustments clamp at zero', () => {
  const w = tx.adjustBalanceWrites({ fid: 'f', actorUid: 'p', kidUid: 'k', wallet: wallet({ balanceCents: 50 }), deltaCents: -200, type: 'CONSEQUENCE_MONEY', ledgerId: 'l' });
  assert.equal(w[0].data.balanceCents, 0);
});

test('kid login email is derived from name + family id', () => {
  assert.equal(tx.kidEmail('Miles J', 'AbC123'), 'milesj.abc123@gbucks.local');
  assert.throws(() => tx.kidEmail('!!', 'f'));
});

test('owner and self cannot be removed', () => {
  assert.throws(() => tx.removeMemberWrites({ fid: 'f', actorUid: 'p', uid: 'o', member: { name: 'O' }, ownerUid: 'o', ledgerId: 'l' }), /owner/);
  assert.throws(() => tx.removeMemberWrites({ fid: 'f', actorUid: 'p', uid: 'p', member: { name: 'P' }, ownerUid: 'o', ledgerId: 'l' }), /yourself/);
});
