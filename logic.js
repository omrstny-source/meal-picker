// Pure rules, no browser code, so tests/logic.test.js can run them in Node.
const GAP = { loved: 14, unrated: 21, okay: 28 }; // days before a meal may return
const SIMILAR_DAYS = 4;

function emptyState() {
  return { v: 1, cooks: [], costs: {}, notes: [], hidden: [], own: [], shop: [], plan: [], devices: {} };
}

// Every change is a small operation, so two phones can edit at once: each phone
// replays its unsent operations on top of whatever the other one saved.
function applyOp(state, op) {
  const s = structuredClone({ ...emptyState(), ...state });
  const put = (list, item) => {
    const i = list.findIndex(x => x.id === item.id);
    if (i < 0) list.push(item); else list[i] = { ...list[i], ...item };
  };
  switch (op.t) {
    case 'hello': s.devices[op.who] = op.date; break;
    case 'cook': put(s.cooks, { id: op.id, rid: op.rid, date: op.date, portions: op.portions, ratings: {} });
      s.plan = s.plan.filter(p => p.rid !== op.rid); break;
    case 'plan': // keyed by recipe, so both phones picking the same meal gives one entry
      if (!s.plan.some(p => p.rid === op.rid)) s.plan.push({ rid: op.rid, portions: op.portions, date: op.date, bought: false });
      break;
    case 'unplan': s.plan = s.plan.filter(p => p.rid !== op.rid); break;
    case 'planBought': s.plan.forEach(p => { if (op.rids.includes(p.rid)) p.bought = true; }); break;
    case 'uncook': s.cooks = s.cooks.filter(c => c.id !== op.id); break;
    case 'rate': {
      const c = s.cooks.find(c => c.id === op.id);
      if (c) c.ratings = { ...c.ratings, [op.who]: { taste: op.taste, ease: op.ease } };
      break;
    }
    case 'cost': s.costs[op.rid] = op.cost; break;
    case 'note': put(s.notes, { id: op.id, rid: op.rid || null, who: op.who, text: op.text, date: op.date }); break;
    case 'unnote': s.notes = s.notes.filter(n => n.id !== op.id); break;
    case 'hide': s.hidden = s.hidden.filter(r => r !== op.rid); if (op.on) s.hidden.push(op.rid); break;
    case 'own': put(s.own, op.recipe); break;
    case 'unown': s.own = s.own.filter(r => r.id !== op.id); break;
    case 'shopAdd': op.items.forEach(i => put(s.shop, i)); break;
    case 'shopDone': s.shop.forEach(i => { if (op.ids.includes(i.id)) i.done = op.done; }); break;
    case 'shopClear': s.shop = s.shop.filter(i => !op.ids.includes(i.id)); break;
  }
  return s;
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// Latest rating from each person. Taste: 1 dislike, 2 okay, 3 loved.
function verdict(state, rid) {
  const latest = {};
  [...state.cooks].filter(c => c.rid === rid).sort((a, b) => a.date < b.date ? -1 : 1)
    .forEach(c => Object.entries(c.ratings || {}).forEach(([who, r]) => { latest[who] = r; }));
  const all = Object.values(latest);
  if (!all.length) return { level: 'unrated', ease: null, count: 0 };
  const avg = k => all.reduce((t, r) => t + r[k], 0) / all.length;
  const level = all.some(r => r.taste === 1) ? 'disliked' : avg('taste') >= 2.5 ? 'loved' : 'okay';
  return { level, ease: avg('ease'), count: all.length };
}

function lastCooked(state, rid, today) {
  const d = state.cooks.filter(c => c.rid === rid && c.date <= today).map(c => c.date).sort().pop();
  return d ? daysBetween(d, today) : null;
}

function noise(text) { // stable 0..1, so both phones show the same picks on the same day
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function eligible(r, state, today, relaxed) {
  if (r.pending || state.hidden.includes(r.id)) return false;
  const v = verdict(state, r.id);
  if (v.level === 'disliked') return false;
  const ago = lastCooked(state, r.id, today);
  return ago === null || ago >= (relaxed ? GAP.loved : GAP[v.level]);
}

function suggest(recipes, state, { meal, today, have = [], skip = [], n = 3 }) {
  const byId = Object.fromEntries(recipes.map(r => [r.id, r]));
  const planned = (state.plan || []).map(p => p.rid);
  const recent = state.cooks.filter(c => { const d = daysBetween(c.date, today); return d >= 0 && d < SIMILAR_DAYS; })
    .map(c => c.rid).concat(planned) // planned meals count too, so a plan stays varied
    .map(id => byId[id]).filter(Boolean);
  const recentCostly = recent.some(r => (state.costs[r.id] || r.cost) === 3);
  // Learned taste: loved proteins and styles score up, disliked ones down.
  const like = {};
  recipes.forEach(r => {
    const d = { loved: 1, disliked: -1 }[verdict(state, r.id).level] || 0;
    if (d) [r.main, r.style].forEach(k => { like[k] = Math.max(-3, Math.min(3, (like[k] || 0) + d)); });
  });
  // If too few are left, okay and unrated meals may return after two weeks as well.
  const mine = recipes.filter(r => r.meal === meal);
  const relaxed = mine.filter(r => eligible(r, state, today)).length < n;
  const pool = mine.filter(r => !skip.includes(r.id) && !planned.includes(r.id) && eligible(r, state, today, relaxed))
    .map(r => {
      const v = verdict(state, r.id), ago = lastCooked(state, r.id, today);
      const hits = have.filter(h => r.ing.some(([i]) => i === h)).length;
      const similar = recent.some(x => x.main === r.main && x.style === r.style);
      const sameMain = recent.some(x => x.main === r.main);
      let score = noise(today + r.id) * 3 + (like[r.main] || 0) * .3 + (like[r.style] || 0) * .3;
      if (v.level === 'loved') score += 1.5;
      if (r.base) score += .7;
      if (ago === null && !r.base) score += .5;
      if (v.ease) score += (v.ease - 2) * .5;
      if (recentCostly && (state.costs[r.id] || r.cost) === 3) score -= 1;
      if (sameMain) score -= 1.5;
      if (similar) score -= 5;
      score += hits * 10;
      return { r, score, hits, ago, level: v.level, sameMain };
    })
    .filter(x => !have.length || x.hits > 0)
    .sort((a, b) => b.score - a.score || (a.r.id < b.r.id ? -1 : 1));
  const picks = [];
  while (picks.length < n && pool.length) { // prefer three different proteins
    const top = pool[0].hits;
    let i = pool.findIndex(x => x.hits === top && !picks.some(p => p.r.main === x.r.main));
    if (i < 0) i = 0;
    picks.push(pool.splice(i, 1)[0]);
  }
  return picks.map(p => ({ id: p.r.id, reason:
    have.length ? 'fridge' : p.level === 'loved' ? 'loved' : p.ago !== null ? 'back' : p.r.base ? 'base'
      : recent.length && !p.sameMain ? 'change' : 'fresh', ago: p.ago, hits: p.hits }));
}

// Fresh fish and mince spoil first, other raw meat next.
const SPOILS = ['salmon', 'cod', 'trout', 'shrimp', 'beef_mince', 'turkey_mince'];
const KEEPS = ['turkey_ham', 'beef_jerky'];
function urgency(r, ingredients) {
  const ids = r.ing.map(([i]) => i);
  if (ids.some(i => SPOILS.includes(i))) return 0;
  return ids.some(i => ingredients[i]?.aisle === 'meat' && !KEEPS.includes(i)) ? 1 : 2;
}

const lunchDays = (r, portions) => Math.max(1, Math.min(Math.floor(portions / 2), r.keeps || 2));

// One list for all planned meals that have not been bought yet.
function planNeeds(recipes, state) {
  const need = {}, pantry = new Set();
  state.plan.filter(p => !p.bought).forEach(p => {
    const r = recipes.find(r => r.id === p.rid);
    r?.ing.forEach(([i, q]) => { if (q) need[i] = (need[i] || 0) + q * p.portions / r.portions; else pantry.add(i); });
  });
  return { need, pantry: [...pantry] };
}

// A batch lunch covers portions / 2 days for two people.
function covered(recipes, state, today) {
  return state.cooks.map(c => {
    const r = recipes.find(r => r.id === c.rid);
    if (!r || r.meal !== 'lunch') return null;
    const days = Math.min(Math.floor((c.portions || r.portions) / 2), r.keeps || 2);
    const left = days - 1 - daysBetween(c.date, today);
    return left >= 0 && c.date < today ? { r, left } : null;
  }).filter(Boolean)[0] || null;
}

if (typeof module !== 'undefined') module.exports = { emptyState, applyOp, verdict, suggest, covered, eligible, daysBetween, urgency, lunchDays, planNeeds };
