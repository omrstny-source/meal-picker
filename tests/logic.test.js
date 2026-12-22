const test = require('node:test'), assert = require('node:assert');
const { emptyState, applyOp, verdict, suggest, covered, eligible, planNeeds, lunchDays, urgency } = require('../logic.js');
const { recipes, ingredients } = require('../recipes.json');
const run = (...ops) => ops.reduce(applyOp, emptyState());
const cook = (id, rid, date) => ({ t: 'cook', id, rid, date, portions: 4 });
const rate = (id, who, taste, ease = 2) => ({ t: 'rate', id, who, taste, ease });
const allFor = (s, today, meal = 'lunch') => recipes.filter(r => r.meal === meal && eligible(r, s, today)).map(r => r.id);
const R = 'koprovka';

test('loved returns after 14 days, unrated after 21, okay after 28', () => {
  const loved = run(cook('a', R, '2027-01-01'), rate('a', 'him', 3), rate('a', 'her', 2));
  assert(!allFor(loved, '2027-01-14').includes(R)); assert(allFor(loved, '2027-01-15').includes(R));
  const un = run(cook('a', R, '2027-01-01'));
  assert(!allFor(un, '2027-01-21').includes(R)); assert(allFor(un, '2027-01-22').includes(R));
  const ok = run(cook('a', R, '2027-01-01'), rate('a', 'her', 2));
  assert(!allFor(ok, '2027-01-28').includes(R)); assert(allFor(ok, '2027-01-29').includes(R));
});
test('one dislike removes a meal, a later better rating brings it back', () => {
  const s = run(cook('a', R, '2027-01-01'), rate('a', 'him', 3), rate('a', 'her', 1));
  assert.equal(verdict(s, R).level, 'disliked'); assert(!allFor(s, '2028-01-01').includes(R));
  assert(allFor(applyOp(s, rate('a', 'her', 3)), '2028-01-01').includes(R));
});
test('three picks with different proteins, stable within a day, "more" never repeats', () => {
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snack']) {
    const o = { meal, today: '2027-01-05' }, a = suggest(recipes, emptyState(), o);
    assert.deepEqual(a, suggest(recipes, emptyState(), o)); assert.equal(a.length, 3);
    assert.equal(new Set(a.map(p => recipes.find(r => r.id === p.id).main)).size, 3);
    const b = suggest(recipes, emptyState(), { ...o, skip: a.map(p => p.id) });
    assert(!b.some(p => a.some(x => x.id === p.id)));
  }
});
test('similar meals are not picked for a few days', () => {
  for (let d = 2; d < 5; d++) {
    const s = run(cook('a', 'chilli-con-carne', '2027-01-01'));
    const picks = suggest(recipes, s, { meal: 'lunch', today: `2027-01-0${d}` }).map(p => recipes.find(r => r.id === p.id));
    assert(!picks.some(r => r.main === 'beef' && r.style === 'mex'));
  }
});
test('fridge filter only returns meals that use the ingredient', () => {
  const p = suggest(recipes, emptyState(), { meal: 'breakfast', today: '2027-01-05', have: ['cottage'] });
  assert(p.length && p.every(x => recipes.find(r => r.id === x.id).ing.some(([i]) => i === 'cottage')));
});
test('120 days of following the first pick never breaks the gap', () => {
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snack']) {
    let s = emptyState(); const last = {};
    for (let d = 0; d < 120; d += meal === 'lunch' ? 2 : 1) {
      const today = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10);
      const picks = suggest(recipes, s, { meal, today });
      assert(picks.length, `${meal} ran out on day ${d}`);
      const id = picks[0].id;
      if (id in last) assert(d - last[id] >= 14);
      last[id] = d;
      s = applyOp(applyOp(s, cook('c' + d, id, today)), rate('c' + d, 'him', d % 3 ? 3 : 2));
    }
  }
});
test('replaying an operation changes nothing, and two phones merge', () => {
  const add = { t: 'shopAdd', items: [{ id: 'x', text: 'milk', done: false }] };
  const s = run(add); assert.deepEqual(applyOp(s, add), s);
  const him = rate('a', 'him', 3), her = rate('a', 'her', 2), b = run(cook('a', R, '2027-01-01'));
  assert.deepEqual(applyOp(applyOp(b, him), her).cooks[0].ratings, { him: { taste: 3, ease: 2 }, her: { taste: 2, ease: 2 } });
  const rated = applyOp(b, him); assert.equal(applyOp(rated, { t: 'unnote', id: 'zz' }).cooks.length, 1);
});
test('a four-portion lunch covers the next day only', () => {
  const s = run(cook('a', R, '2027-01-01'));
  assert.equal(covered(recipes, s, '2027-01-02').left, 0); assert.equal(covered(recipes, s, '2027-01-03'), null);
});

const plan = (rid, portions = 4) => ({ t: 'plan', rid, portions, date: '2027-01-01' });
test('planning: no duplicates, never suggested again, cooking removes the meal', () => {
  const s = run(plan(R), plan(R), plan('beef-goulash'));
  assert.equal(s.plan.length, 2);
  const all = suggest(recipes, s, { meal: 'lunch', today: '2027-01-01', n: 99 }).map(p => p.id);
  assert(!all.includes(R) && !all.includes('beef-goulash'));
  assert.deepEqual(applyOp(s, cook('a', R, '2027-01-02')).plan.map(p => p.rid), ['beef-goulash']);
});
test('the first suggestions avoid a meal similar to a planned one', () => {
  const s = run(plan('chilli-con-carne'));
  for (let d = 1; d < 10; d++) for (const p of suggest(recipes, s, { meal: 'lunch', today: `2027-01-0${d}` })) {
    const r = recipes.find(r => r.id === p.id); assert(!(r.main === 'beef' && r.style === 'mex'));
  }
});
test('shopping adds up amounts, scales portions and skips meals already bought', () => {
  const s = run(plan('chilli-con-carne'), plan('spaghetti-bolognese', 2));
  assert.equal(planNeeds(recipes, s).need.beef_mince, 750);
  assert(planNeeds(recipes, s).pantry.includes('oregano'));
  assert.equal(planNeeds(recipes, applyOp(s, { t: 'planBought', rids: ['chilli-con-carne'] })).need.beef_mince, 250);
});
test('older saved data without a plan still works', () => {
  const old = emptyState(); delete old.plan;
  assert.equal(applyOp(old, plan(R)).plan.length, 1);
  assert.equal(suggest(recipes, old, { meal: 'lunch', today: '2027-01-01' }).length, 3);
});
test('lunch days respect how long food keeps, fish and mince come first', () => {
  const r = id => recipes.find(r => r.id === id);
  assert.equal(lunchDays(r('chilli-con-carne'), 6), 3); assert.equal(lunchDays(r('salmon-potatoes'), 6), 2);
  assert.deepEqual(['salmon-potatoes', 'beef-goulash', 'shakshuka'].map(i => urgency(r(i), ingredients)), [0, 1, 2]);
});
