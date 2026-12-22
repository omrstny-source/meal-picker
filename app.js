const REPO = 'omrstny-source/meal-picker';
const STATE_URL = `https://api.github.com/repos/${REPO}/contents/state.json`;
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const AISLES = ['meat', 'fish', 'dairy', 'veg', 'frozen', 'can', 'dry', 'bakery', 'other'];
const ICON = {
  today: '<path d="M4 11h16M6 11a6 6 0 0 0 12 0M5 20h14M9 4v3M12 3v4M15 4v3"/>',
  plan: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  recipes: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6M9 13h6"/>',
  shop: '<path d="M4 8h16l-2 12H6zM8 8a4 4 0 0 1 8 0"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/>',
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('meal_' + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('meal_' + k, JSON.stringify(v)); },
};

let lang = store.get('lang', navigator.language.startsWith('en') ? 'en' : 'cs');
let who = store.get('who', null), token = store.get('token', '');
let base = store.get('base', emptyState()), pending = store.get('pending', []);
let state = pending.reduce(applyOp, { ...emptyState(), ...base });
let DB = { recipes: [], ingredients: {} }, loadFailed = false;
let ui = { meal: guessMeal(), have: [], skip: [], filter: 'all', q: '', portions: {}, offer: null, home: [] };
let syncing = null, syncState = '';

const t = (k, v = {}) => (TXT[lang][k] ?? k).replace(/\{(\w)\}/g, (_, x) => v[x]);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
function guessMeal() { const h = new Date().getHours(); return h < 9 ? 'breakfast' : h < 14 ? 'lunch' : 'dinner'; }
const niceDate = d => new Date(d + 'T12:00').toLocaleDateString(lang === 'cs' ? 'cs-CZ' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'numeric' });
const recipes = () => [...DB.recipes, ...state.own.filter(o => !DB.recipes.some(r => r.id === o.id)).map(o => ({
  id: o.id, meal: o.meal, cs: o.name, en: o.name, pending: true, own: o, ing: [], portions: o.meal === 'lunch' ? 4 : 2, cost: 2, flags: '' }))];
const find = id => recipes().find(r => r.id === id);
const ingName = id => DB.ingredients[id]?.[lang] ?? id;
const planOf = id => state.plan.find(p => p.rid === id);
const portionsOf = r => ui.portions[r.id] ?? planOf(r.id)?.portions ?? r.portions;
const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const seg = (act, opts, cur) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${v === cur}">${l}</button>`).join('')}</div>`;

// --- saving -------------------------------------------------------------
function act(op) {
  pending.push(op); store.set('pending', pending);
  state = applyOp(state, op);
  sync();
}
function setSync(s) {
  syncState = s;
  const el = $('#sync');
  el.textContent = s ? t('s_' + s) : '';
  el.className = ['token', 'bad', 'err'].includes(s) ? 'bad' : '';
}
function sync() { return syncing ??= doSync().finally(() => { syncing = null; }); }
async function doSync() {
  if (pending.length) setSync(token ? 'wait' : 'token');
  const headers = { Accept: 'application/vnd.github+json', ...(token && { Authorization: 'Bearer ' + token }) };
  try {
    for (let tries = 0; tries < 6; tries++) {
      const res = await fetch(`${STATE_URL}?ref=data`, { headers, cache: 'no-store' });
      if (res.status === 401) return setSync('bad');
      if (!res.ok) return setSync(pending.length ? 'err' : '');
      const file = await res.json();
      const remote = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content), c => c.charCodeAt(0))));
      const sent = token ? pending.slice() : [];
      const next = sent.reduce(applyOp, remote);
      if (sent.length) {
        const bytes = new TextEncoder().encode(JSON.stringify(next, null, 1));
        let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b); });
        const put = await fetch(STATE_URL, { method: 'PUT', headers,
          body: JSON.stringify({ message: 'Update from the app', branch: 'data', sha: file.sha, content: btoa(bin) }) });
        if (put.status === 409 || put.status === 422) { // the other phone saved first: reload and replay
          await new Promise(r => setTimeout(r, 200 + Math.random() * 500)); continue;
        }
        if (!put.ok) return setSync([401, 403, 404].includes(put.status) ? 'bad' : 'err');
      }
      base = next; pending = pending.slice(sent.length);
      store.set('base', base); store.set('pending', pending);
      const before = JSON.stringify(state);
      state = pending.reduce(applyOp, { ...emptyState(), ...base });
      if (JSON.stringify(state) !== before && !$('#sheet').open && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) render();
      if (pending.length && token) continue;
      return setSync(pending.length || !token ? 'token' : sent.length ? 'ok' : syncState === 'ok' ? 'ok' : '');
    }
    setSync('err');
  } catch { setSync(pending.length ? 'off' : ''); }
}

// --- screens ------------------------------------------------------------
const cost = r => state.costs[r.id] || r.cost;
function amount(id, q, f = 1) {
  const u = DB.ingredients[id]?.unit; q *= f;
  if (u === 'pc') { q = Math.max(.5, Math.round(q * 2) / 2); return q.toLocaleString(lang) + ' ' + t('pc'); }
  return (q >= 100 ? Math.round(q / 10) * 10 : q >= 20 ? Math.round(q / 5) * 5 : Math.round(q)) + ' ' + u;
}
const timeText = r => `${r.active} ${t('work')}${r.wait ? ` + ${r.wait} ${t('hands')}` : ''}`;
function card(r, why = '') {
  return `<a class="card" href="#/r/${esc(r.id)}"><div><h2>${esc(r[lang])}</h2>
    <p class="meta">${r.pending ? t('ownPending') : `${timeText(r)}, ${t('cost' + cost(r))}`}</p></div>
    ${r.pending ? '' : `<div class="prot">${r.protein} g<small>${t('protein')}</small></div>`}
    ${why ? `<p class="why">${esc(why)}</p>` : ''}</a>`;
}
function vToday() {
  const picks = suggest(recipes(), state, { meal: ui.meal, today: today(), have: ui.have, skip: ui.skip });
  ui.shown = picks.map(p => p.id);
  const plannedNow = state.plan.map(p => find(p.rid)).filter(r => r?.meal === ui.meal).map(r => r[lang]);
  const cov = covered(recipes(), state, today());
  const unrated = who ? state.cooks.filter(c => !c.ratings?.[who] && daysBetween(c.date, today()) < 10 && find(c.rid)).slice(-3).reverse() : [];
  const why = p => p.reason === 'fridge'
    ? t('r_fridge', { x: ui.have.filter(h => find(p.id).ing.some(([i]) => i === h)).map(ingName).join(', ') })
    : t('r_' + p.reason, { n: p.ago });
  return `${seg('meal', MEALS.map(m => [m, t(m)]), ui.meal)}
  <div class="stack">
    ${cov && ui.meal === 'lunch' ? `<p class="note">${esc(t('covered', { x: cov.r[lang] }))}, ${t(cov.left ? 'coveredMore' : 'coveredLast')}.</p>` : ''}
    ${plannedNow.length ? `<a class="note" href="#/plan">${esc(t('planToday', { x: plannedNow.join(', ') }))}</a>` : ''}
    ${picks.map(p => card(find(p.id), why(p))).join('') || `<p class="empty">${t('none')}</p>`}
    <button class="btn alt" data-act="${picks.length ? 'more' : 'restart'}">${t(picks.length ? 'more' : 'restart')}</button>
  </div>
  <h3><label for="fridge">${t('fridge')}</label></h3>
  <input id="fridge" autocomplete="off" placeholder="${t('fridgePh')}">
  <div class="stack"><div class="chips" id="sug"></div>
  <div class="chips">${ui.have.map(h => `<button class="chip on" data-act="unhave" data-v="${h}">${esc(ingName(h))} ×</button>`).join('')}</div></div>
  ${unrated.length ? `<h3>${t('rateWait')}</h3><div class="stack">${unrated.map(c => `<div class="hist row"><div style="flex:1"><b>${esc(find(c.rid)[lang])}</b><p class="meta">${niceDate(c.date)}</p></div><button class="link" data-act="rate" data-v="${esc(c.id)}">${t('rate')}</button></div>`).join('')}</div>` : ''}`;
}
function planSummary() {
  const meals = state.plan.map(p => ({ p, r: find(p.rid) })).filter(x => x.r);
  const days = meals.filter(x => x.r.meal === 'lunch').reduce((n, x) => n + lunchDays(x.r, x.p.portions), 0);
  return MEALS.map(m => [m, meals.filter(x => x.r.meal === m).length]).filter(([, n]) => n)
    .map(([m, n]) => `${t('cnt_' + m)}: ${n}`).concat(days ? t('planDays', { n: days }) : []).join(', ');
}
function vPlan() {
  const { b } = route();
  if (b === 'pick') return vPlanPick();
  if (b === 'buy') return vPlanBuy();
  const items = state.plan.map(p => ({ p, r: find(p.rid) })).filter(x => x.r);
  if (!items.length) return `<p class="empty">${t('planEmpty')}</p><a class="btn" href="#/plan/pick">${t('planPick')}</a>`;
  return `<p class="meta">${planSummary()}</p>
  <div class="stack">${items.some(x => !x.p.bought) ? `<a class="btn" href="#/plan/buy">${t('planShop')}</a>` : ''}<a class="btn alt" href="#/plan/pick">${t('planAdd')}</a></div>
  ${MEALS.map(m => {
    const x = items.filter(x => x.r.meal === m).sort((a, b) => urgency(a.r, DB.ingredients) - urgency(b.r, DB.ingredients));
    return x.length ? `<h3>${t(m)}</h3><div class="stack">${x.map(({ p, r }) => `<div>${card(r,
      [urgency(r, DB.ingredients) === 0 && t('planFirst'), p.bought && t('planHas')].filter(Boolean).join('. '))}
      <button class="link red" data-act="unplan" data-v="${esc(r.id)}">${t('planOut')}</button></div>`).join('')}</div>` : '';
  }).join('')}`;
}
function vPlanPick() {
  // The offer stays put while you tap, so nothing moves under your finger.
  if (ui.offer?.meal !== ui.meal) ui.offer = { meal: ui.meal, seen: [], ids: offerMeals([]) };
  return `${seg('meal', MEALS.map(m => [m, t(m)]), ui.meal)}
  <div class="stack">${ui.offer.ids.map(find).filter(Boolean).map(r => {
    const on = !!planOf(r.id);
    return `<div class="card"><a href="#/r/${esc(r.id)}" class="plainlink"><h2>${esc(r[lang])}</h2><p class="meta">${timeText(r)}, ${t('cost' + cost(r))}</p></a>
      <div class="prot">${r.protein} g<small>${t('protein')}</small></div>
      <button class="btn why ${on ? '' : 'alt'}" data-act="planToggle" data-v="${esc(r.id)}" aria-pressed="${on}">${on ? '✓ ' + t('planned') : t('planTo')}</button></div>`;
  }).join('') || `<p class="empty">${t('none')}</p>`}
  <button class="btn alt" data-act="${ui.offer.ids.length ? 'offerMore' : 'offerRestart'}">${t(ui.offer.ids.length ? 'planMore' : 'restart')}</button></div>
  <div class="bar"><span>${planSummary()}</span><a class="btn" href="#/plan">${t('planDone')}</a></div>`;
}
const offerMeals = skip => suggest(recipes(), state, { meal: ui.meal, today: today(), skip, n: 6 }).map(p => p.id);
function vPlanBuy() {
  const { need, pantry } = planNeeds(recipes(), state), ids = Object.keys(need);
  const left = ids.filter(i => !ui.home.includes(i)).length;
  return `<p class="meta">${t('planBuyInfo')}</p>
  ${AISLES.map(a => {
    const x = ids.filter(i => (DB.ingredients[i]?.aisle ?? 'other') === a);
    return x.length ? `<h3>${t(a)}</h3><div class="shop">${x.map(i => { const h = ui.home.includes(i);
      return `<button class="have ${h ? 'done' : ''}" data-act="home" data-v="${i}" aria-pressed="${h}"><span>${esc(ingName(i))}</span><b>${h ? t('planHome') : amount(i, need[i])}</b></button>`; }).join('')}</div>` : '';
  }).join('')}
  ${pantry.length ? `<p class="note" style="margin-top:18px">${t('planPantry')}: ${esc(pantry.map(ingName).join(', '))}</p>` : ''}
  <div class="stack"><button class="btn" data-act="planShop">${left ? t('planToShop', { n: left }) : t('planNone')}</button></div>`;
}
function listRecipes() {
  const q = plain(ui.q);
  return recipes().filter(r => (ui.filter === 'all' || r.meal === ui.filter) &&
    (!q || plain(`${r.cs} ${r.en} ${r.ing.map(([i]) => ingName(i)).join(' ')}`).includes(q)))
    .sort((a, b) => a[lang].localeCompare(b[lang], lang))
    .map(r => {
      const v = verdict(state, r.id);
      return card(r, state.hidden.includes(r.id) ? t('hidden') : v.count ? t({ loved: 'taste3', okay: 'taste2', disliked: 'taste1' }[v.level]) : '');
    }).join('') || `<p class="empty">${t('notFound')}</p>`;
}
function vRecipes() {
  return `<input id="q" type="search" aria-label="${t('search')}" placeholder="${t('search')}" value="${esc(ui.q)}">
  <div class="stack">${seg('filter', [['all', t('all')], ...MEALS.map(m => [m, t(m)])], ui.filter)}
  <button class="btn alt" data-act="own">${t('ownAdd')}</button></div><div class="stack" id="list">${listRecipes()}</div>`;
}
function vRecipe(id) {
  const r = find(id);
  if (!r) return `<p class="empty">${t('notFound')}</p>`;
  const p = portionsOf(r), f = p / r.portions;
  const flagged = x => r.ing.filter(([i]) => DB.ingredients[i].flags.includes(x)).map(([i]) => ingName(i)).join(', ');
  const amounts = r.ing.filter(([, q]) => q), pantry = r.ing.filter(([, q]) => !q).map(([i]) => ingName(i)).join(', ');
  const notes = state.notes.filter(n => n.rid === id);
  const body = r.pending ? `<p class="note">${t('ownInfo')}</p>
    <h3>${t('ingredients')}</h3><p style="white-space:pre-wrap">${esc(r.own.ingredients)}</p><h3>${t('steps')}</h3><p style="white-space:pre-wrap">${esc(r.own.steps)}</p>` : `
    <div class="row"><div class="prot" style="text-align:left">${r.protein} g<small>${t('protein')} ${t('perPortion')}</small></div>
    <p class="meta" style="flex:1">${timeText(r)}<br>${r.kcal} ${t('kcal')}, ${t('cost' + cost(r))}, ${t(r.style).toLowerCase()}<br>${r.keeps > 1 ? t('keeps', { n: r.keeps }) : t('keeps1')}</p></div>
    <div class="stack">${notes.map(n => `<p class="note">${esc(n.text)}</p>`).join('')}
    ${flagged('P') ? `<p class="note warn">${t('peanut')}${esc(flagged('P'))}</p>` : ''}
    ${flagged('K') ? `<p class="note warn">${t('pork')}${esc(flagged('K'))}</p>` : ''}</div>
    <div class="row"><h3 style="flex:1">${t('ingredients')}</h3><div class="step" aria-label="${t('portions')}"><span class="meta">${t('portions')}</span><button data-act="port" data-v="-1" aria-label="${t('portions')} −">−</button><output>${p}</output><button data-act="port" data-v="1" aria-label="${t('portions')} +">+</button></div></div>
    <ul class="ings">${amounts.map(([i, q]) => `<li><b>${amount(i, q, f)}</b><span>${esc(ingName(i))}</span></li>`).join('')}</ul>
    ${pantry ? `<p class="meta" style="margin-top:10px">${t('pantry')}: ${esc(pantry)}</p>` : ''}
    <div class="stack"><button class="btn alt" data-act="toShop">${t('addShop')}</button></div>
    <h3>${t('steps')}</h3><ol class="steps">${r.steps[lang].map(s => `<li><span>${esc(s)}</span></li>`).join('')}</ol>`;
  return `${body}<div class="stack" style="margin-top:22px"><button class="btn" data-act="cook">${t('cooked')}</button>
    ${r.pending ? '' : `<button class="btn alt" data-act="planToggle" data-v="${esc(id)}">${t(planOf(id) ? 'planOut' : 'planTo')}</button>`}</div>
    <h3>${t('notes')}</h3>${notes.map(n => `<div class="row"><span style="flex:1">${esc(n.text)}</span><button class="link red" data-act="unnote" data-v="${esc(n.id)}">${t('del')}</button></div>`).join('')}
    <div class="stack"><input id="note" aria-label="${t('notes')}" placeholder="${t('notePh')}" maxlength="400"><button class="btn alt" data-act="note">${t('addNote')}</button></div>
    ${r.pending ? `<button class="link red" data-act="unown">${t('del')}</button>` : `<button class="link" data-act="hide">${t(state.hidden.includes(id) ? 'unhide' : 'hide')}</button>`}`;
}
function shopGroups() { // the same ingredient from two recipes becomes one line
  const g = {};
  state.shop.forEach(i => {
    const k = (i.ing || 'text:' + plain(i.text)) + (i.done ? '|1' : '|0');
    (g[k] ??= { ids: [], qty: 0, ing: i.ing, text: i.text, done: !!i.done }).ids.push(i.id);
    g[k].qty += i.qty || 0;
  });
  return Object.values(g);
}
function vShop() {
  const all = shopGroups();
  const line = g => `<label class="${g.done ? 'done' : ''}"><input type="checkbox" data-ids="${esc(g.ids.join(' '))}" ${g.done ? 'checked' : ''}><span>${esc(g.ing ? ingName(g.ing) : g.text)}</span>${g.qty ? `<b>${amount(g.ing, g.qty)}</b>` : ''}</label>`;
  return `<form class="row" data-form="shop"><input id="shopText" style="flex:1;width:auto" aria-label="${t('shopPh')}" placeholder="${t('shopPh')}" maxlength="120"><button class="btn" style="flex:none">${t('add')}</button></form>
  ${all.length ? '' : `<p class="empty">${t('shopEmpty')}</p>`}
  <div class="shop">${AISLES.map(a => {
    const x = all.filter(g => (DB.ingredients[g.ing]?.aisle ?? 'other') === a).sort((p, q) => p.done - q.done);
    return x.length ? `<h3>${t(a)}</h3>${x.map(line).join('')}` : '';
  }).join('')}</div>
  ${all.some(g => g.done) ? `<div class="stack"><button class="btn alt" data-act="shopClear">${t('shopClear')}</button></div>` : ''}`;
}
function vHistory() {
  const rows = [...state.cooks].sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1).filter(c => find(c.rid));
  return rows.length ? `<div class="stack">${rows.map(c => `<div class="hist"><p class="meta">${niceDate(c.date)}, ${t(find(c.rid).meal).toLowerCase()}</p>
    <h2><a href="#/r/${esc(c.rid)}" style="color:inherit">${esc(find(c.rid)[lang])}</a></h2>
    ${['him', 'her'].map(w => `<p class="meta">${t(w)}: ${c.ratings?.[w] ? `${t('taste' + +c.ratings[w].taste)}, ${t('ease' + +c.ratings[w].ease).toLowerCase()}` : t('noRating')}</p>`).join('')}
    <div class="row"><button class="link" data-act="rate" data-v="${esc(c.id)}">${t(c.ratings?.[who] ? 'change' : 'rate')}</button><button class="link red" data-act="uncook" data-v="${esc(c.id)}">${t('delCook')}</button></div></div>`).join('')}</div>`
    : `<p class="empty">${t('histEmpty')}</p>`;
}
function vSettings() {
  const msgs = state.notes.filter(n => !n.rid).slice().reverse();
  return `<h3>${t('who')}</h3>${seg('who', [['him', t('him')], ['her', t('her')]], who)}
  <h3>${t('lang')}</h3>${seg('lang', [['cs', 'Čeština'], ['en', 'English']], lang)}
  <h3>${t('token')}</h3><div class="stack"><p class="meta">${t(token ? 'tokenSet' : 'tokenInfo')}</p>
  <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">${t('tokenLink')}</a>
  <input id="token" type="password" autocomplete="off" aria-label="${t('token')}" placeholder="github_pat_…"><button class="btn" data-act="token">${t('tokenSave')}</button>
  ${token ? `<button class="link red" data-act="untoken">${t('tokenDel')}</button>` : ''}</div>
  <h3>${t('tell')}</h3><div class="stack"><p class="meta">${t('tellInfo')}</p><textarea id="tell" aria-label="${t('tell')}" placeholder="${t('tellPh')}" maxlength="1000"></textarea>
  <button class="btn alt" data-act="tell">${t('send')}</button>
  ${msgs.map(n => `<div class="hist"><p>${esc(n.text)}</p><p class="meta">${niceDate(n.date)}, ${n.reply ? `${t('reply')}: ${esc(n.reply)}` : t('waiting')}</p></div>`).join('')}</div>`;
}

const route = () => { const [, a = 'today', b] = location.hash.split('/'); return { a: a || 'today', b: b && decodeURIComponent(b) }; };
function render() {
  const { a, b } = route();
  document.documentElement.lang = lang;
  const views = { today: vToday, plan: vPlan, recipes: vRecipes, shop: vShop, history: vHistory, settings: vSettings, r: () => vRecipe(b) };
  const title = a === 'r' ? find(b)?.[lang] ?? t('notFound') : a === 'plan' && b ? t(b === 'buy' ? 'planBuy' : 'planPick') : t(a === 'today' ? 'app' : a in views ? a : 'app');
  $('#title').textContent = title; document.title = title;
  $('#gear').innerHTML = svg('settings'); $('#gear').setAttribute('aria-label', t('settings'));
  $('#nav').innerHTML = ['today', 'plan', 'recipes', 'shop', 'history'].map(n => `<a href="#/${n}" ${a === n || (a === 'r' && n === 'recipes') ? 'aria-current="page"' : ''}>${svg(n)}${t(n)}</a>`).join('');
  $('#main').innerHTML = loadFailed && a !== 'settings' ? `<p class="empty">${t('loadErr')}</p>` : !DB.recipes.length && a !== 'settings' ? '' : (views[a] || vToday)();
}
let toastTimer;
function toast(m) { const el = $('#toast'); el.textContent = m; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2200); }

// --- cooking and rating sheet -------------------------------------------
let draft;
function openSheet(d) { draft = d; drawSheet(); if (!$('#sheet').open) $('#sheet').showModal(); }
function drawSheet() {
  const r = find(draft.rid);
  const three = (k, l) => seg('d_' + k, [1, 2, 3].map(n => [n, t(l + n + (k === 'cost' ? 's' : ''))]), draft[k]);
  $('#sheet').innerHTML = draft.own ? `<h2>${t('ownAdd')}</h2><form class="stack" data-form="own">
      <label class="f">${t('name')}<input name="name" required maxlength="100"></label>
      <label class="f">${t('meal')}<select name="meal">${MEALS.map(m => `<option value="${m}" ${m === ui.meal ? 'selected' : ''}>${t(m)}</option>`).join('')}</select></label>
      <label class="f">${t('ownIng')}<textarea name="ingredients" required maxlength="1500"></textarea></label>
      <label class="f">${t('ownSteps')}<textarea name="steps" maxlength="3000"></textarea></label>
      <p class="meta">${t('ownInfo')}</p><button class="btn">${t('save')}</button><button type="button" class="btn alt" data-act="close">${t('cancel')}</button></form>`
    : `<h2>${esc(r[lang])}</h2><div class="stack">
      ${draft.isNew ? `<label class="f">${t('when')}<input type="date" id="when" value="${draft.date}" max="${today()}"></label>` : ''}
      ${who ? '' : `<b>${t('who')}</b>${seg('who', [['him', t('him')], ['her', t('her')]], who)}`}
      <b>${t('taste')}</b>${three('taste', 'taste')}<p class="meta">${t('dislikeInfo')}</p>
      <b>${t('ease')}</b>${three('ease', 'ease')}<b>${t('costQ')}</b>${three('cost', 'cost')}
      <button class="btn" data-act="saveRate" ${draft.taste && draft.ease && who ? '' : 'disabled'}>${t('save')}</button>
      ${draft.isNew ? `<button class="btn alt" data-act="cookOnly">${t('later')}</button>` : ''}
      <button class="btn alt" data-act="close">${t('cancel')}</button></div>`;
}
function saveCook() {
  if (draft.isNew) act({ t: 'cook', id: draft.id, rid: draft.rid, date: draft.date, portions: draft.portions });
}
function done(msg) { $('#sheet').close(); render(); toast(msg); }

const ACT = {
  meal: v => { ui.meal = v; ui.skip = []; }, filter: v => { ui.filter = v; },
  more: () => { ui.skip.push(...ui.shown); }, restart: () => { ui.skip = []; },
  have: v => { ui.have.push(v); ui.skip = []; }, unhave: v => { ui.have = ui.have.filter(h => h !== v); ui.skip = []; },
  who: v => { who = v; store.set('who', v); }, lang: v => { lang = v; store.set('lang', v); setSync(syncState); },
  port: v => { const { b } = route(), r = find(b); ui.portions[b] = Math.min(12, Math.max(1, portionsOf(r) + +v)); },
  planToggle: v => { const r = find(v); act(planOf(v) ? { t: 'unplan', rid: v } : { t: 'plan', rid: v, portions: portionsOf(r), date: today() }); },
  unplan: v => act({ t: 'unplan', rid: v }),
  offerMore: () => { ui.offer.seen.push(...ui.offer.ids); ui.offer.ids = offerMeals(ui.offer.seen); scrollTo(0, 0); },
  offerRestart: () => { ui.offer = null; },
  home: v => { ui.home = ui.home.includes(v) ? ui.home.filter(h => h !== v) : [...ui.home, v]; },
  planShop: () => {
    const { need } = planNeeds(recipes(), state), ids = Object.keys(need).filter(i => !ui.home.includes(i));
    if (ids.length) act({ t: 'shopAdd', items: ids.map(ing => ({ id: uid(), ing, qty: +need[ing].toFixed(2), done: false })) });
    act({ t: 'planBought', rids: state.plan.filter(p => !p.bought).map(p => p.rid) });
    ui.home = []; location.hash = ids.length ? '#/shop' : '#/plan'; if (ids.length) toast(t('added'));
  },
  toShop: () => {
    const { b } = route(), r = find(b), f = portionsOf(r) / r.portions;
    act({ t: 'shopAdd', items: r.ing.filter(([, q]) => q).map(([ing, q]) => ({ id: uid(), ing, qty: +(q * f).toFixed(2), done: false })) });
    toast(t('added'));
  },
  cook: () => { const r = find(route().b); openSheet({ isNew: true, id: uid(), rid: r.id, date: today(), portions: portionsOf(r), cost: cost(r) }); return true; },
  rate: v => { const c = state.cooks.find(c => c.id === v); openSheet({ id: c.id, rid: c.rid, cost: cost(find(c.rid)), ...(c.ratings?.[who] || {}) }); return true; },
  own: () => { openSheet({ own: true }); return true; },
  close: () => { $('#sheet').close(); },
  saveRate: () => {
    saveCook();
    act({ t: 'rate', id: draft.id, who, taste: draft.taste, ease: draft.ease });
    if (draft.cost !== cost(find(draft.rid))) act({ t: 'cost', rid: draft.rid, cost: draft.cost });
    done(t('saved')); return true;
  },
  cookOnly: () => { saveCook(); done(t('saved')); return true; },
  uncook: v => { if (confirm(t('sure'))) act({ t: 'uncook', id: v }); },
  hide: () => { const rid = route().b; act({ t: 'hide', rid, on: !state.hidden.includes(rid) }); },
  unown: () => { if (confirm(t('sure'))) { act({ t: 'unown', id: route().b }); location.hash = '#/recipes'; } },
  note: () => { const text = $('#note').value.trim(); if (text) act({ t: 'note', id: uid(), rid: route().b, who, text, date: today() }); },
  unnote: v => act({ t: 'unnote', id: v }),
  tell: () => { const text = $('#tell').value.trim(); if (text) act({ t: 'note', id: uid(), who, text, date: today() }); },
  shopClear: () => act({ t: 'shopClear', ids: state.shop.filter(i => i.done).map(i => i.id) }),
  untoken: () => { token = ''; store.set('token', ''); },
  token: async () => {
    const v = $('#token').value.trim(); if (!v) return true;
    await syncing; token = v; store.set('token', v);
    act({ t: 'hello', who: who || 'him', date: today() }); // a real write, so a read-only token is caught here
    await syncing; render(); toast(t(['bad', 'err'].includes(syncState) ? 'tokenBad' : syncState === 'off' ? 's_off' : 'tokenOk')); return true;
  },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const { act: a, v } = el.dataset;
  if (a.startsWith('d_')) { draft[a.slice(2)] = +v; return drawSheet(); }
  const handled = ACT[a](v);
  if (a === 'who' && $('#sheet').open) return drawSheet();
  if (!handled) render();
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') { ui.q = e.target.value; $('#list').innerHTML = listRecipes(); }
  if (e.target.id === 'when') draft.date = e.target.value && e.target.value <= today() ? e.target.value : today();
  if (e.target.id === 'fridge') {
    const q = plain(e.target.value.trim());
    $('#sug').innerHTML = q.length < 2 ? '' : Object.keys(DB.ingredients).filter(i => DB.ingredients[i].aisle !== 'pantry' && !ui.have.includes(i) && plain(DB.ingredients[i].cs + ' ' + DB.ingredients[i].en).includes(q)).slice(0, 8)
      .map(i => `<button class="chip" data-act="have" data-v="${i}">${esc(ingName(i))}</button>`).join('');
  }
});
document.addEventListener('change', e => {
  if (e.target.dataset.ids) { act({ t: 'shopDone', ids: e.target.dataset.ids.split(' '), done: e.target.checked }); render(); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.form === 'shop') {
    const text = $('#shopText').value.trim(); if (!text) return;
    act({ t: 'shopAdd', items: [{ id: uid(), text, done: false }] }); render(); $('#shopText').focus();
  } else {
    act({ t: 'own', recipe: { id: 'own-' + uid(), who, date: today(), ...Object.fromEntries(new FormData(e.target)) } });
    done(t('saved'));
  }
});
window.addEventListener('hashchange', () => { if (route().a !== 'plan' && route().a !== 'r') ui.offer = null; $('#sheet').close(); render(); scrollTo(0, 0); $('#main').focus({ preventScroll: true }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); render(); } });
window.addEventListener('online', sync);
setInterval(() => { if (!document.hidden && token) sync(); }, 60000);

render();
fetch('recipes.json').then(r => { if (!r.ok) throw r; return r.json(); }).then(d => { DB = d; }).catch(() => { loadFailed = true; }).then(() => { render(); sync(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // without it the app still works online
