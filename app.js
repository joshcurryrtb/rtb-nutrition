/* RTB Nutrition coach dashboard (Coach Liz). Vanilla JS, no build step. */
(function () {
  'use strict';
  const C = window.Calc, DB = window.Store;
  const app = document.getElementById('app');
  const S = { recipes: [], clients: [], consults: [], plans: [], files: [], foods: [], me: null };
  const MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert'];
  const QUICK_TAGS = ['vegetarian', 'high protein', 'quick', 'meal prep', 'gluten free', 'dairy free'];
  const UNITS = ['g', 'ml', 'each', 'tsp', 'tbsp', 'cup', 'slice', 'scoop', 'packet', 'can', 'clove', 'rasher', 'kg'];
  const GYMS = ['Windsor', 'Chelsea Heights'];

  // ---------------- helpers ----------------
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
  const r0 = v => v == null ? '' : Math.round(v);
  const clone = o => JSON.parse(JSON.stringify(o));
  const fmtDate = d => d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const go = h => { location.hash = h; };
  const byId = (arr, id) => arr.find(x => x.id === id);
  const recipeById = id => byId(S.recipes, id);
  const clientById = id => byId(S.clients, id);
  const baseUrl = () => location.origin + location.pathname.replace(/[^/]*$/, '');
  const photo = (url, name) => url ? `<img src="${esc(url)}" alt="" loading="lazy">` : `<div class="noph">${esc((name || '').split(' ').slice(0, 3).join(' '))}</div>`;
  const macroLine = r => r ? [r.kcal != null ? `${r0(r.kcal)} kcal` : null, r.protein != null ? `P ${r0(r.protein)}` : null, r.carbs != null ? `C ${r0(r.carbs)}` : null, r.fat != null ? `F ${r0(r.fat)}` : null].filter(Boolean).join(' · ') : '';
  const needsWork = r => r.carbs == null || r.fat == null || r.kcal == null || r.protein == null || !(r.ingredients || []).length;
  const latestConsult = cid => S.consults.filter(c => c.client_id === cid).sort((a, b) => (b.consult_date || '').localeCompare(a.consult_date || '') || (b.created_at || '').localeCompare(a.created_at || ''))[0];

  function toast(msg, opts) {
    opts = opts || {};
    const t = document.createElement('div');
    t.className = 'toast' + (opts.err ? ' err' : '');
    t.dataset.t = Date.now();
    t.innerHTML = `<span class="grow">${esc(msg)}</span>` + (opts.undo ? '<button>Undo</button>' : '');
    $('#toasts').appendChild(t);
    if (opts.undo) t.querySelector('button').onclick = async () => { t.remove(); try { await opts.undo(); toast('Brought back.'); } catch (e) { toast('Could not undo: ' + e.message, { err: true }); } };
    setTimeout(() => t.remove(), opts.undo ? 9000 : opts.err ? 7000 : 3500);
  }

  // save indicator: one global status pill bottom right
  let saveTimer = null, lastRetry = null;
  function saveState(state, msg, retry) {
    const el = $('#savestate'), tx = $('#savetext'), rb = $('#saveretry');
    clearTimeout(saveTimer);
    el.className = 'savestate show' + (state === 'saved' ? ' ok' : state === 'error' ? ' err' : '');
    tx.textContent = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ('Not saved. ' + (msg || ''));
    rb.classList.toggle('hide', state !== 'error' || !retry);
    lastRetry = retry || null;
    if (state === 'saved') saveTimer = setTimeout(() => { el.className = 'savestate'; }, 2500);
  }
  $('#saveretry').onclick = () => lastRetry && lastRetry();
  let pending = 0;
  window.addEventListener('beforeunload', e => { if (pending) { e.preventDefault(); e.returnValue = ''; } });

  /** Debounced autosave. fn must return a promise. */
  function makeSaver(fn, wait) {
    let t = null, running = false, again = false;
    const run = async () => {
      if (running) { again = true; return; }
      running = true; saveState('saving');
      try { await fn(); saveState('saved'); } catch (e) { console.error(e); saveState('error', e.message, run); }
      running = false; pending = Math.max(0, pending - 1);
      if (again) { again = false; pending++; run(); }
    };
    const s = () => { if (!t) pending++; clearTimeout(t); t = setTimeout(() => { t = null; run(); }, wait || 700); };
    s.now = () => { if (t) { clearTimeout(t); t = null; return run(); } return Promise.resolve(); };
    return s;
  }

  async function guard(label, fn) {
    try { saveState('saving'); const r = await fn(); saveState('saved'); return r; }
    catch (e) { console.error(e); saveState('error', e.message); toast(label + ': ' + e.message, { err: true }); throw e; }
  }

  function modal(title, html, opts) {
    opts = opts || {};
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="x" aria-label="Close">×</button><h2>${esc(title)}</h2><div class="mb">${html}</div></div>`;
    document.body.appendChild(bg);
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    bg.querySelector('.x').onclick = close;
    bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
    return { el: bg.querySelector('.modal'), close };
  }
  function confirmBox(title, text, okLabel) {
    return new Promise(res => {
      const m = modal(title, `<p class="muted">${esc(text)}</p><div class="row end" style="margin-top:20px"><button class="btn ghost" data-a="no">Cancel</button><button class="btn" data-a="yes">${esc(okLabel || 'Yes')}</button></div>`);
      m.el.querySelector('[data-a=no]').onclick = () => { m.close(); res(false); };
      m.el.querySelector('[data-a=yes]').onclick = () => { m.close(); res(true); };
    });
  }

  async function loadAll() {
    const keys = ['recipes', 'clients', 'consults', 'plans', 'files', 'foods'];
    const res = await Promise.all(keys.map(k => DB.list(k)));
    keys.forEach((k, i) => { S[k] = res[i]; });
  }
  async function reload(k) { S[k] = await DB.list(k); }

  /** Soft delete with an Undo toast */
  async function softDelete(table, row, label, after) {
    await guard('Could not delete', () => DB.remove(table, row.id));
    S[table] = S[table].filter(x => x.id !== row.id);
    toast(`${label} deleted.`, { undo: async () => { await DB.restore(table, row.id); await reload(table); if (after) after(true); } });
    if (after) after(false);
  }

  // image compression for photos (keeps uploads small on phones)
  async function compressImage(file, maxW, q) {
    try {
      const url = URL.createObjectURL(file);
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const scale = Math.min(1, (maxW || 1400) / img.naturalWidth);
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * scale); cv.height = Math.round(img.naturalHeight * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      return await new Promise(res => cv.toBlob(b => res(b || file), 'image/jpeg', q || 0.82));
    } catch (e) { return file; } // HEIC on some browsers: upload as is
  }

  // ---------------- shell ----------------
  const TABS = [['home', 'Home'], ['members', 'Members'], ['plans', 'Plans'], ['recipes', 'Recipes'], ['files', 'Files'], ['foods', 'Foods']];
  function shell(active, inner) {
    $$('#toasts .toast').forEach(t => { if (!t.querySelector('button') && Date.now() - (+t.dataset.t || 0) > 1500) t.remove(); });
    const banner = DB.mode === 'practice' ? `<div class="practice-banner">Practice mode. Everything stays in this browser only and is not saved to the gym database. <a href="?practice=0">Leave practice mode</a></div>` : '';
    app.innerHTML = `${banner}<header class="nav"><div class="bar"><a class="brand" href="#/home"><img src="logo.png" alt="RTB"><span>Nutrition</span></a>
      <nav class="tabs">${TABS.map(([k, l]) => `<a href="#/${k}" class="${k === active ? 'on' : ''}">${l}</a>`).join('')}</nav>
      <button class="who" id="who" title="Log out">${esc((S.me && (S.me.full_name || S.me.email)) || '')} · Log out</button></div></header><main id="main">${inner}</main>`;
    $('#who').onclick = async () => { if (await confirmBox('Log out?', 'You can log back in any time with your email and password.', 'Log out')) { await DB.signOut(); location.hash = ''; location.reload(); } };
    window.scrollTo(0, 0);
  }

  // ---------------- login ----------------
  function loginScreen(msg, mode) {
    app.innerHTML = `<div class="login"><div class="box"><img src="logo.png" alt="RTB"><h1>${mode === 'newpw' ? 'Set a new password' : 'Coach login'}</h1>
      <p class="muted">${mode === 'newpw' ? 'Type a new password you will remember.' : 'RTB Nutrition. For Coach Liz and RTB staff.'}</p>
      <form id="lf">${mode === 'newpw' ? `<label class="field"><span>New password</span><input type="password" id="pw1" autocomplete="new-password" required minlength="8"></label>` :
      `<label class="field"><span>Email</span><input type="email" id="em" autocomplete="username" required></label>
       <label class="field"><span>Password</span><input type="password" id="pw" autocomplete="current-password" required></label>`}
       <div class="err" id="lerr">${esc(msg || '')}</div>
       <button class="btn big" id="lbtn">${mode === 'newpw' ? 'Save password' : 'Log in'}</button>
       ${mode === 'newpw' ? '' : '<button type="button" class="btn link" id="forgot">Forgot your password?</button><button type="button" class="btn link" id="practice">Try practice mode (nothing is saved)</button>'}
      </form></div></div>`;
    $('#lf').onsubmit = async e => {
      e.preventDefault(); $('#lbtn').disabled = true; $('#lerr').textContent = '';
      try {
        if (mode === 'newpw') { await DB.updatePassword($('#pw1').value); return start(); }
        await DB.signIn($('#em').value.trim(), $('#pw').value); await start();
      } catch (err) { $('#lerr').textContent = DB.friendly(err); $('#lbtn').disabled = false; }
    };
    if (mode !== 'newpw') {
      $('#forgot').onclick = async () => {
        const em = $('#em').value.trim();
        if (!em) { $('#lerr').textContent = 'Type your email above first, then press Forgot your password.'; return; }
        try { await DB.resetPassword(em); $('#lerr').textContent = ''; toast('Check your email for a link to set a new password.'); } catch (err) { $('#lerr').textContent = DB.friendly(err); }
      };
      $('#practice').onclick = () => { location.href = location.pathname + '?practice=1'; };
    }
  }

  async function start() {
    let user;
    try { user = await DB.user(); } catch (e) { user = null; }
    if (!user) return loginScreen();
    if (/type=recovery/.test(location.hash)) return loginScreen('', 'newpw');
    let prof = null;
    try { prof = await DB.profile(user.id); } catch (e) { /* profile read failure handled below */ }
    if (!prof || !['coach', 'admin'].includes(prof.role)) { await DB.signOut(); return loginScreen('This login is not a coach account. Ask Josh to give it the coach role.'); }
    S.me = { email: user.email, full_name: prof.full_name, role: prof.role };
    app.innerHTML = '<div class="spinner"></div>';
    try { await loadAll(); }
    catch (e) {
      app.innerHTML = `<div class="login"><div class="box"><h1>Nearly there</h1><p style="margin-top:12px">${esc(e.message)}</p><p class="muted small" style="margin-top:12px">If this says the tables are not set up, Josh needs to run the setup file once (supabase/RUN_ME in the nutrition repo).</p><button class="btn" style="margin-top:18px" onclick="location.reload()">Try again</button></div></div>`;
      return;
    }
    window.onhashchange = route;
    route();
  }

  // ---------------- router ----------------
  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    const [path, qs] = h.split('?');
    const q = new URLSearchParams(qs || '');
    const [p, id] = path.split('/');
    const pages = { home: pageHome, members: pageMembers, member: pageMember, consult: pageConsult, plans: pagePlans, plan: pagePlan, recipes: pageRecipes, recipe: pageRecipe, files: pageFiles, foods: pageFoods, import: pageImport };
    (pages[p] || pageHome)(id, q);
  }

  // ================= HOME =================
  function pageHome() {
    const first = (S.me.full_name || 'Coach').split(' ')[0];
    const recentPlans = S.plans.filter(p => !p.is_template).slice(0, 5);
    const recentConsults = S.consults.slice(0, 5);
    const empty = !S.recipes.length;
    shell('home', `
      <div class="pagehead"><div class="grow"><div class="label">RTB Nutrition</div><h1>G'day ${esc(first)}</h1><p>Run a consult, build a plan to their numbers, share it with the member. Everything saves as you go.</p></div></div>
      ${empty ? `<div class="card" style="border-color:#000;margin-bottom:16px"><h3>Your library is empty</h3><p class="muted">Load your starter recipes, or add your own.</p><div class="row" style="margin-top:12px"><a class="btn" href="#/import">Load or import recipes</a></div></div>` : ''}
      <div class="tiles">
        <a class="tile dark" href="#/consult/new"><div class="ic">✚</div><b>Start a consult</b><span>Fill it in while you talk. Calories and macros work themselves out.</span></a>
        <a class="tile" id="t-plan"><div class="ic">▦</div><b>Build a plan</b><span>Pick meals, scale portions to their targets, share it.</span></a>
        <a class="tile" href="#/recipe/new"><div class="ic">✎</div><b>Add a recipe</b><span>Photo, ingredients, macros and method.</span></a>
        <a class="tile" href="#/files"><div class="ic">⇪</div><b>Upload files</b><span>MyFitnessPal screenshots, PDFs and old plans.</span></a>
      </div>
      <div class="stats" style="margin-top:16px">
        <div class="stat"><b>${S.clients.filter(c => !c.is_test).length}</b><span>Members</span></div>
        <div class="stat"><b>${S.plans.filter(p => !p.is_template).length}</b><span>Member plans</span></div>
        <div class="stat"><b>${S.plans.filter(p => p.is_template).length}</b><span>Templates</span></div>
        <div class="stat"><b>${S.recipes.length}</b><span>Recipes</span></div>
      </div>
      <div class="grid g2" style="margin-top:8px">
        <div><div class="sec-title"><h2>Latest plans</h2><a class="btn sm ghost" href="#/plans">All plans</a></div>
          ${recentPlans.length ? `<div class="list">${recentPlans.map(planLi).join('')}</div>` : '<div class="empty">No member plans yet.</div>'}</div>
        <div><div class="sec-title"><h2>Latest consults</h2><a class="btn sm ghost" href="#/members">All members</a></div>
          ${recentConsults.length ? `<div class="list">${recentConsults.map(c => { const cl = clientById(c.client_id); return `<a class="li" href="#/consult/${c.id}"><div class="main"><b>${esc(cl ? cl.full_name : 'Member')}</b><span>${fmtDate(c.consult_date)} · ${r0(c.target_kcal)} kcal · P ${r0(c.protein_g)} C ${r0(c.carbs_g)} F ${r0(c.fat_g)}</span></div><span class="arrow">›</span></a>`; }).join('')}</div>` : '<div class="empty">No consults yet.</div>'}</div>
      </div>`);
    $('#t-plan').onclick = () => newPlanModal();
  }
  function planLi(p) {
    const cl = clientById(p.client_id);
    return `<a class="li" href="#/plan/${p.id}"><div class="main"><b>${esc(p.name)}</b><span>${p.is_template ? 'Template' : esc(cl ? cl.full_name : 'No member yet')} · ${p.weeks} week${p.weeks > 1 ? 's' : ''} · ${p.meals_per_day} meals a day${p.shared_at ? ' · Shared' : ''}</span></div>${cl && cl.is_test ? '<span class="chip test">TEST</span>' : ''}<span class="arrow">›</span></a>`;
  }

  // ================= MEMBERS =================
  function pageMembers() {
    shell('members', `
      <div class="pagehead"><div class="grow"><h1>Members</h1><p>Everyone you have done a consult with. Tap a name to see their consults and plans.</p></div>
        <a class="btn big" href="#/consult/new">✚ New consult</a></div>
      <div class="row" style="margin-bottom:14px"><input class="search" id="ms" placeholder="Search by name or email" type="search">
        <div class="filter" id="mg"><button class="on" data-g="">Both gyms</button>${GYMS.map(g => `<button data-g="${g}">${g}</button>`).join('')}</div></div>
      <div id="ml"></div>`);
    let gym = '';
    const draw = () => {
      const q = $('#ms').value.toLowerCase();
      const rows = S.clients.filter(c => (!gym || c.gym === gym) && (!q || (c.full_name + ' ' + (c.email || '')).toLowerCase().includes(q))).sort((a, b) => a.full_name.localeCompare(b.full_name));
      $('#ml').innerHTML = rows.length ? `<div class="list">${rows.map(c => {
        const lc = latestConsult(c.id); const np = S.plans.filter(p => p.client_id === c.id).length;
        return `<a class="li" href="#/member/${c.id}"><div class="main"><b>${esc(c.full_name)}</b><span>${esc(c.gym || 'Gym not set')}${lc ? ' · Last consult ' + fmtDate(lc.consult_date) : ' · No consult yet'} · ${np} plan${np === 1 ? '' : 's'}</span></div>${c.is_test ? '<span class="chip test">TEST</span>' : ''}<span class="arrow">›</span></a>`;
      }).join('')}</div>` : `<div class="empty">${S.clients.length ? 'No one matches that search.' : 'No members yet. Start a consult to add your first one.'}</div>`;
    };
    $('#ms').oninput = draw;
    $$('#mg button').forEach(b => b.onclick = () => { gym = b.dataset.g; $$('#mg button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
    draw();
  }

  function pageMember(id) {
    const c = clientById(id);
    if (!c) return notFound('member');
    const consults = S.consults.filter(x => x.client_id === id).sort((a, b) => (b.consult_date || '').localeCompare(a.consult_date || ''));
    const plans = S.plans.filter(p => p.client_id === id);
    shell('members', `
      <a class="back" href="#/members">Members</a>
      <div class="pagehead"><div class="grow"><h1>${esc(c.full_name)} ${c.is_test ? '<span class="chip test">TEST</span>' : ''}</h1><p>${esc([c.gym, c.email, c.phone].filter(Boolean).join(' · ') || 'No contact details yet')}</p></div>
        <a class="btn ghost" href="#/consult/new?client=${c.id}">✚ New consult</a><button class="btn" id="mp">Build a plan</button></div>
      <div class="grid g2">
        <div><div class="sec-title"><h2>Consults</h2></div>
          ${consults.length ? `<div class="list">${consults.map(k => `<a class="li" href="#/consult/${k.id}"><div class="main"><b>${fmtDate(k.consult_date)}</b><span>${k.answers && k.answers.weight ? k.answers.weight + ' kg · ' : ''}${esc(goalLabel(k.answers && k.answers.goal))} · ${r0(k.target_kcal)} kcal · P ${r0(k.protein_g)} C ${r0(k.carbs_g)} F ${r0(k.fat_g)}</span></div><span class="arrow">›</span></a>`).join('')}</div>` : '<div class="empty">No consults yet.</div>'}
          ${consults.length > 1 ? weightTrend(consults) : ''}</div>
        <div><div class="sec-title"><h2>Plans</h2></div>
          ${plans.length ? `<div class="list">${plans.map(planLi).join('')}</div>` : '<div class="empty">No plans yet. Press Build a plan.</div>'}</div>
      </div>
      <div class="card" style="margin-top:24px"><h3>Details</h3><div class="fields g3 grid">
        <label class="field"><span>Full name</span><input data-k="full_name" value="${esc(c.full_name)}"></label>
        <label class="field"><span>Email</span><input data-k="email" type="email" value="${esc(c.email || '')}"></label>
        <label class="field"><span>Mobile</span><input data-k="phone" type="tel" value="${esc(c.phone || '')}"></label>
        <label class="field"><span>Gym</span><select data-k="gym"><option value="">Not set</option>${GYMS.map(g => `<option ${c.gym === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        <label class="field" style="grid-column:span 2"><span>Notes</span><input data-k="notes" value="${esc(c.notes || '')}"></label>
      </div><div class="row" style="margin-top:16px"><label class="row small"><input type="checkbox" id="istest" ${c.is_test ? 'checked' : ''}> This is test data</label><span class="grow"></span><button class="btn danger sm" id="mdel">Delete member</button></div></div>`);
    const save = makeSaver(async () => {
      const patch = {}; $$('[data-k]').forEach(i => { patch[i.dataset.k] = i.value.trim() || null; });
      if (!patch.full_name) throw new Error('A name is needed.');
      patch.is_test = $('#istest').checked;
      Object.assign(c, await DB.update('clients', c.id, patch));
    });
    $$('[data-k]').forEach(i => i.addEventListener('input', save));
    $('#istest').onchange = save;
    $('#mp').onclick = () => newPlanModal({ client_id: c.id });
    $('#mdel').onclick = async () => { if (await confirmBox('Delete ' + c.full_name + '?', 'Their consults and plans stay in the system but they will disappear from your lists. You can undo straight after.', 'Delete')) softDelete('clients', c, c.full_name, restored => restored ? go('#/member/' + c.id) : go('#/members')); };
  }
  function weightTrend(consults) {
    const pts = consults.filter(k => k.answers && num(k.answers.weight)).slice().reverse();
    if (pts.length < 2) return '';
    const d = pts[pts.length - 1].answers.weight - pts[0].answers.weight;
    return `<div class="card" style="margin-top:12px"><div class="label">Weight across consults</div><p style="margin-top:6px"><b>${pts.map(p => p.answers.weight + ' kg').join(' → ')}</b></p><p class="muted small">${d > 0 ? 'Up' : d < 0 ? 'Down' : 'No change'} ${Math.abs(d).toFixed(1)} kg since ${fmtDate(pts[0].consult_date)}</p></div>`;
  }
  const goalLabel = k => (C.GOALS.find(g => g.key === k) || { label: 'Goal not set' }).label;

  function notFound(what) { shell('home', `<div class="empty" style="margin-top:40px">That ${what} could not be found. It may have been deleted.<div style="margin-top:14px"><a class="btn" href="#/home">Back to home</a></div></div>`); }

  // ================= CONSULT =================
  const DIET_STYLES = ['No preference', 'Vegetarian', 'Vegan', 'Pescatarian', 'Gluten free', 'Dairy free', 'Halal', 'Low FODMAP'];
  const CONSULT_FORM = [
    ['About them', [
      { k: 'consult_date', l: 'Consult date', t: 'date' },
      { k: 'age', l: 'Age', t: 'number', suf: 'years' },
      { k: 'sex', l: 'Sex (for the calorie formula)', t: 'choice', o: [['female', 'Female'], ['male', 'Male']] },
      { k: 'height', l: 'Height (cm)', t: 'number' },
      { k: 'weight', l: 'Weight today (kg)', t: 'number', step: '0.1' },
      { k: 'goal_weight', l: 'Goal weight (kg, optional)', t: 'number', step: '0.1' },
    ]],
    ['Goal and training', [
      { k: 'goal', l: 'Main goal', t: 'choice', o: C.GOALS.map(g => [g.key, g.label]), full: true },
      { k: 'activity', l: 'Day to day activity (outside training)', t: 'choice', stack: true, o: C.ACTIVITY.map(a => [a.key, a.label, a.help]), full: true },
      { k: 'training_days', l: 'Training sessions per week', t: 'choice', o: [0, 1, 2, 3, 4, 5, 6, 7].map(n => [String(n), String(n)]), full: true },
      { k: 'training_type', l: 'What training do they do?', t: 'text', ph: 'RTB classes, running, sport…', full: true },
    ]],
    ['Food', [
      { k: 'meals_per_day', l: 'Meals a day they want (including snacks)', t: 'choice', o: [3, 4, 5, 6].map(n => [String(n), String(n)]), full: true },
      { k: 'diet_style', l: 'Eating style (tap all that apply)', t: 'multi', o: DIET_STYLES, full: true },
      { k: 'dislikes', l: 'Foods they do not like', t: 'textarea' },
      { k: 'allergies', l: 'Allergies or intolerances', t: 'textarea' },
      { k: 'typical_day', l: 'What a normal day of eating looks like now', t: 'textarea', full: true },
      { k: 'cooking', l: 'Cooking', t: 'choice', o: [['quick', 'Keep it quick'], ['happy', 'Happy to cook'], ['prep', 'Meal preps on weekends']], full: true },
      { k: 'alcohol', l: 'Alcohol each week', t: 'text', ph: 'e.g. 4 wines on the weekend' },
      { k: 'supplements', l: 'Supplements', t: 'text', ph: 'e.g. protein powder, creatine' },
      { k: 'struggles', l: 'Biggest struggle with food', t: 'textarea', full: true },
    ]],
    ['Your notes', [{ k: 'notes', l: 'Notes (only coaches see these)', t: 'textarea', full: true }]],
  ];

  function pageConsult(id, q) {
    let consult, client;
    if (id === 'new') {
      client = q.get('client') ? clone(clientById(q.get('client')) || {}) : { full_name: '', email: '', phone: '', gym: '' };
      const prev = client.id ? latestConsult(client.id) : null;
      const carry = prev ? Object.fromEntries(['age', 'sex', 'height', 'weight', 'goal', 'activity', 'training_days', 'training_type', 'meals_per_day', 'diet_style', 'dislikes', 'allergies', 'cooking', 'goal_weight'].map(k => [k, prev.answers[k]]).filter(([, v]) => v != null)) : {};
      consult = { answers: Object.assign({ consult_date: today(), sex: 'female', goal: 'fat_loss', activity: 'light', training_days: '3', meals_per_day: '5', diet_style: [] }, carry, { overrides: {} }) };
    } else {
      const k = byId(S.consults, id); if (!k) return notFound('consult');
      consult = clone(k); client = clone(clientById(k.client_id) || { full_name: '(deleted member)' });
      consult.answers = consult.answers || {}; consult.answers.overrides = consult.answers.overrides || {};
    }
    const A = consult.answers;
    const field = f => {
      const v = A[f.k];
      let inner = '';
      if (f.t === 'choice') inner = `<div class="choice ${f.stack ? 'stack' : ''}" data-choice="${f.k}">${f.o.map(([val, lab, help]) => `<button type="button" data-v="${esc(val)}" class="${String(v) === String(val) ? 'on' : ''}">${esc(lab)}${help ? `<small>${esc(help)}</small>` : ''}</button>`).join('')}</div>`;
      else if (f.t === 'multi') inner = `<div class="choice" data-multi="${f.k}">${f.o.map(val => `<button type="button" data-v="${esc(val)}" class="${(v || []).includes(val) ? 'on' : ''}">${esc(val)}</button>`).join('')}</div>`;
      else if (f.t === 'textarea') inner = `<textarea data-a="${f.k}" placeholder="${esc(f.ph || '')}">${esc(v || '')}</textarea>`;
      else inner = `<input data-a="${f.k}" type="${f.t}" ${f.t === 'number' ? 'inputmode="decimal"' : ''} step="${f.step || 'any'}" value="${esc(v == null ? '' : v)}" placeholder="${esc(f.ph || '')}">`;
      return `<div class="field" style="${f.full ? 'grid-column:1/-1' : ''}"><span>${esc(f.l)}</span>${inner}</div>`;
    };
    const locked = !!client.id;
    shell('members', `
      <a class="back" href="${client.id ? '#/member/' + client.id : '#/members'}">${client.id ? esc(client.full_name) : 'Members'}</a>
      <div class="pagehead"><div class="grow"><h1>${id === 'new' ? 'New consult' : 'Consult'}</h1><p>${id === 'new' ? 'Fill it in as you talk. The numbers on the right update as you go. Press Save when you have their name.' : 'Changes save by themselves.'}</p></div></div>
      <div class="split"><div>
        <div class="card"><h3>Member</h3>
          ${locked ? `<p><b>${esc(client.full_name)}</b> <span class="muted">${esc([client.gym, client.email].filter(Boolean).join(' · '))}</span></p>` : `
          <div class="grid g2 fields">
            <label class="field"><span>Full name</span><input id="cn" autocomplete="off" placeholder="First and last name" value="${esc(client.full_name)}"><small id="cmatch"></small></label>
            <label class="field"><span>Email</span><input id="ce" type="email" value="${esc(client.email || '')}"></label>
            <label class="field"><span>Mobile</span><input id="cp" type="tel" value="${esc(client.phone || '')}"></label>
            <div class="field"><span>Gym</span><div class="choice" id="cg">${GYMS.map(g => `<button type="button" data-v="${g}" class="${client.gym === g ? 'on' : ''}">${g}</button>`).join('')}</div></div>
          </div>`}
        </div>
        ${CONSULT_FORM.map(([title, fs]) => `<div class="card"><h3>${title}</h3><div class="grid g2 fields">${fs.map(field).join('')}</div></div>`).join('')}
        <div class="row" style="margin-top:18px"><button class="btn big" id="csave">${id === 'new' ? 'Save consult' : 'Saved. Save again'}</button>
          ${id !== 'new' ? `<button class="btn ghost" id="cplan">Build a plan from this</button><span class="grow"></span><button class="btn danger sm" id="cdel">Delete consult</button>` : ''}</div>
      </div>
      <div class="side"><div class="card nums" id="nums"></div></div></div>`);

    // numbers panel
    const O = A.overrides;
    const NROWS = [
      ['bmr', 'BMR', 'Mifflin St Jeor, at rest', false],
      ['mult', 'Activity multiplier', 'From daily activity + training', false],
      ['maintenance', 'Maintenance', 'kcal a day to hold weight', true],
      ['adjust', 'Goal adjustment %', 'Minus for fat loss, plus to build', true],
      ['target', 'Target calories', 'kcal a day', true],
      ['proteinPerKg', 'Protein g per kg', "Liz's rule: 2, never under 1.6", true],
      ['protein', 'Protein (g)', '', true],
      ['fatPct', 'Fat % of calories', 'Usually 20 to 30', true],
      ['fat', 'Fat (g)', '', true],
      ['carbs', 'Carbs (g)', 'Whatever calories are left', true],
    ];
    $('#nums').innerHTML = `<div class="label">Their numbers</div><div style="margin:10px 0 4px">${NROWS.map(([k, l, h, ed]) => `<div class="nrow"><div class="k">${l}${h ? `<small>${h}</small>` : ''}<span class="edited hide" data-ed="${k}"> Edited by you. <button type="button" data-reset="${k}">Use calculated</button></span></div>${ed ? `<input data-n="${k}" inputmode="decimal">` : `<div class="ro" data-ro="${k}"></div>`}</div>`).join('')}</div>
      <div class="big"><span class="label" style="color:#bbb">Daily target</span><b id="bigk"></b></div><div class="row" style="margin-top:10px" id="bigm"></div><div id="nwarn"></div>`;
    const calcNums = () => C.numbers(A, O);
    const updateNums = () => {
      const n = calcNums();
      $$('[data-ro]').forEach(el => { const v = n[el.dataset.ro]; el.textContent = v == null ? '–' : (el.dataset.ro === 'mult' ? v.toFixed(2) : v); });
      $$('[data-n]').forEach(el => { if (el !== document.activeElement) el.value = n[el.dataset.n] == null ? '' : n[el.dataset.n]; });
      $$('[data-ed]').forEach(el => el.classList.toggle('hide', num(O[el.dataset.ed]) == null));
      $('#bigk').textContent = n.target ? n.target + ' kcal' : 'Fill in age, height, weight';
      $('#bigm').innerHTML = n.target ? `<span class="chip dark">Protein ${n.protein} g</span><span class="chip">Carbs ${n.carbs} g</span><span class="chip">Fat ${n.fat} g</span>` : '';
      $('#nwarn').innerHTML = n.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('');
      return n;
    };
    $$('[data-n]').forEach(el => el.addEventListener('change', () => {
      const k = el.dataset.n, v = num(el.value);
      if (v == null) delete O[k]; else O[k] = v;
      // editing an upstream number clears downstream overrides that depended on it
      const chain = { maintenance: ['target', 'fat', 'carbs'], adjust: ['target', 'fat', 'carbs'], target: ['fat', 'carbs'], proteinPerKg: ['protein', 'carbs'], protein: ['carbs'], fatPct: ['fat', 'carbs'], fat: ['carbs'] };
      (chain[k] || []).forEach(d => { delete O[d]; });
      if (k === 'protein') delete O.proteinPerKg;
      updateNums(); autosave();
    }));
    $('#nums').addEventListener('click', e => { const b = e.target.closest('[data-reset]'); if (!b) return; delete O[b.dataset.reset]; updateNums(); autosave(); });

    // answers
    const onAns = () => { updateNums(); autosave(); };
    $$('[data-a]').forEach(el => el.addEventListener('input', () => { A[el.dataset.a] = el.value; onAns(); }));
    $$('[data-choice]').forEach(g => g.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; A[g.dataset.choice] = b.dataset.v; $$('button', g).forEach(x => x.classList.toggle('on', x === b)); onAns(); }));
    $$('[data-multi]').forEach(g => g.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return; const k = g.dataset.multi; let arr = A[k] || [];
      arr = arr.includes(b.dataset.v) ? arr.filter(x => x !== b.dataset.v) : arr.filter(x => x !== 'No preference').concat(b.dataset.v);
      if (b.dataset.v === 'No preference') arr = ['No preference'];
      A[k] = arr; $$('button', g).forEach(x => x.classList.toggle('on', arr.includes(x.dataset.v))); onAns();
    }));
    if (!locked) {
      $('#cn').addEventListener('input', () => {
        client.full_name = $('#cn').value;
        const m = S.clients.find(c => c.full_name.toLowerCase() === client.full_name.trim().toLowerCase());
        $('#cmatch').innerHTML = m ? `${esc(m.full_name)} is already a member. <a href="#/consult/new?client=${m.id}">Use their file instead</a>` : '';
        autosave();
      });
      $('#ce').addEventListener('input', () => { client.email = $('#ce').value; autosave(); });
      $('#cp').addEventListener('input', () => { client.phone = $('#cp').value; autosave(); });
      $('#cg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; client.gym = b.dataset.v; $$('#cg button').forEach(x => x.classList.toggle('on', x === b)); autosave(); });
    }

    const persist = async () => {
      if (!client.id) {
        if (!client.full_name || !client.full_name.trim()) throw new Error('Type their name first.');
        const row = await DB.insert('clients', { full_name: client.full_name.trim(), email: (client.email || '').trim() || null, phone: (client.phone || '').trim() || null, gym: client.gym || null, is_test: /^TEST\b/i.test(client.full_name.trim()) });
        client.id = row.id; S.clients.unshift(row);
      } else if (!locked) {
        const row = await DB.update('clients', client.id, { full_name: client.full_name.trim(), email: (client.email || '').trim() || null, phone: (client.phone || '').trim() || null, gym: client.gym || null });
        Object.assign(clientById(client.id) || {}, row);
      }
      const n = calcNums();
      const row = { client_id: client.id, consult_date: A.consult_date || today(), answers: A, bmr: n.bmr, maintenance: n.maintenance, target_kcal: n.target, protein_g: n.protein, carbs_g: n.carbs, fat_g: n.fat };
      if (!consult.id) { const r = await DB.insert('consults', row); consult.id = r.id; S.consults.unshift(r); }
      else { const r = await DB.update('consults', consult.id, row); const i = S.consults.findIndex(x => x.id === r.id); if (i >= 0) S.consults[i] = r; }
    };
    const saver = makeSaver(persist, 900);
    function autosave() { if (consult.id) saver(); }
    $('#csave').onclick = async () => {
      try { saveState('saving'); await saver.now(); await persist(); saveState('saved'); }
      catch (e) { saveState('error', e.message); toast(e.message, { err: true }); return; }
      if (id === 'new') { toast('Consult saved.'); history.replaceState(null, '', '#/consult/' + consult.id); pageConsult(consult.id); }
    };
    if (id !== 'new') {
      $('#cplan').onclick = () => newPlanModal({ client_id: consult.client_id, consult_id: consult.id });
      $('#cdel').onclick = async () => { if (await confirmBox('Delete this consult?', 'You can undo straight after.', 'Delete')) softDelete('consults', consult, 'Consult', restored => restored ? go('#/consult/' + consult.id) : go('#/member/' + consult.client_id)); };
    }
    updateNums();
  }

  // ================= PLANS =================
  function pagePlans(_, q) {
    let tab = q.get('tab') || 'members';
    shell('plans', `
      <div class="pagehead"><div class="grow"><h1>Plans</h1><p>Member plans, and templates you can reuse. A template is a plan with no member, ready to copy.</p></div><button class="btn big" id="np">✚ New plan</button></div>
      <div class="row" style="margin-bottom:14px"><div class="filter" id="pt"><button data-t="members">Member plans</button><button data-t="templates">Templates</button></div><input class="search" id="ps" type="search" placeholder="Search plans"></div>
      <div id="pl"></div>`);
    const draw = () => {
      $$('#pt button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
      const s = $('#ps').value.toLowerCase();
      const rows = S.plans.filter(p => (tab === 'templates') === !!p.is_template).filter(p => { const cl = clientById(p.client_id); return !s || (p.name + ' ' + (cl ? cl.full_name : '')).toLowerCase().includes(s); });
      $('#pl').innerHTML = rows.length ? `<div class="list">${rows.map(planLi).join('')}</div>` : `<div class="empty">${tab === 'templates' ? 'No templates yet. Open any plan and press Save as template.' : 'No member plans yet.'}</div>`;
    };
    $$('#pt button').forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
    $('#ps').oninput = draw; $('#np').onclick = () => newPlanModal(); draw();
  }

  function newPlanModal(pre) {
    pre = pre || {};
    const templates = S.plans.filter(p => p.is_template);
    const clients = S.clients.slice().sort((a, b) => a.full_name.localeCompare(b.full_name));
    const m = modal('New plan', `
      <div class="fields">
        <label class="field"><span>Who is it for?</span><select id="nc"><option value="">No member yet (make a template)</option>${clients.map(c => `<option value="${c.id}" ${c.id === pre.client_id ? 'selected' : ''}>${esc(c.full_name)}${c.is_test ? ' (test)' : ''}</option>`).join('')}</select></label>
        <div class="field"><span>Start from</span><select id="nt"><option value="">A blank plan</option>${templates.map(t => `<option value="${t.id}">Template: ${esc(t.name)}</option>`).join('')}</select><small>Starting from a template copies its meals. You can change anything after.</small></div>
        <div class="field"><span>Plan type</span><select id="nwave"><option value="">Once off plan</option><option value="1">Liz's wave loading (16 weeks)</option></select><small id="nwh" style="display:none">Week 1 at maintenance, calories come down each week to week 8, week 9 back up to maintenance, then down again to week 16.</small></div>
        <div class="grid g3" id="nsetup">
          <label class="field"><span>Weeks</span><select id="nw">${[1, 2, 3, 4, 6, 8, 12, 16].map(n => `<option ${n === 1 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span>Different days a week</span><select id="nd">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option ${n === 1 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span>Meals a day</span><select id="nm">${[3, 4, 5, 6, 7].map(n => `<option ${n === 5 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        </div>
        <p class="muted small">Different days a week: 1 means they eat the same day all week. 7 means every day is different. Most members do best with 1 to 3.</p>
        <label class="field"><span>Plan name</span><input id="nn"></label>
      </div>
      <div class="row end" style="margin-top:18px"><button class="btn big" id="ngo">Create plan</button></div>`);
    const nameFor = () => { const c = clientById($('#nc', m.el).value); const t = byId(S.plans, $('#nt', m.el).value); return c ? `${c.full_name.split(' ')[0]}'s plan` : t ? t.name + ' copy' : 'New template'; };
    const sync = () => {
      const c = $('#nc', m.el).value, lc = c ? latestConsult(c) : null;
      if (lc && lc.answers && lc.answers.meals_per_day) $('#nm', m.el).value = String(lc.answers.meals_per_day);
      $('#nsetup', m.el).style.display = $('#nt', m.el).value ? 'none' : '';
      $('#nn', m.el).value = nameFor();
      const wv = !!$('#nwave', m.el).value;
      $('#nwh', m.el).style.display = wv ? '' : 'none';
      if (wv) $('#nw', m.el).value = '16';
      $('#nw', m.el).disabled = wv;
    };
    $('#nwave', m.el).onchange = sync;
    $('#nc', m.el).onchange = sync; $('#nt', m.el).onchange = sync; sync();
    $('#ngo', m.el).onclick = async () => {
      const cid = $('#nc', m.el).value || null, tpl = byId(S.plans, $('#nt', m.el).value);
      const lc = cid ? (pre.consult_id ? byId(S.consults, pre.consult_id) : latestConsult(cid)) : null;
      let p = tpl ? { weeks: tpl.weeks, days_per_week: tpl.days_per_week, meals_per_day: tpl.meals_per_day, meal_names: clone(tpl.meal_names), days: clone(tpl.days), notes: tpl.notes, member_message: tpl.member_message, targets: clone(tpl.targets || {}) }
        : { weeks: +$('#nw', m.el).value, days_per_week: +$('#nd', m.el).value, meals_per_day: +$('#nm', m.el).value };
      const wantWave = !!$('#nwave', m.el).value;
      if (wantWave && p.weeks < 16) p.weeks = 16;
      p = C.normalisePlan(p);
      Object.assign(p, { name: $('#nn', m.el).value.trim() || nameFor(), client_id: cid, consult_id: lc ? lc.id : null, is_template: !cid });
      const tw = p.targets && p.targets.wave;
      if (lc) p.targets = { kcal: lc.target_kcal, protein: lc.protein_g, carbs: lc.carbs_g, fat: lc.fat_g };
      if (wantWave || (tw && tw.on)) p.targets.wave = newWave(p.targets, lc, tw);
      try {
        const row = await guard('Could not create the plan', () => DB.insert('plans', p));
        S.plans.unshift(row); m.close(); go('#/plan/' + row.id);
      } catch (e) { /* toast shown */ }
    };
  }

  /** Starting numbers for Liz's wave: maintenance from the consult, 100 kcal off each week. */
  function newWave(T, lc, old) {
    old = old || {};
    return {
      on: true,
      maintenance: (lc && num(lc.maintenance)) || num(old.maintenance) || num(T.kcal) || null,
      drop: num(old.drop) ?? 100,
      fat_pct: num(old.fat_pct) ?? (num(T.kcal) && num(T.fat) ? Math.round(T.fat * 9 / T.kcal * 100) : 25),
      start: lc ? '' : (old.start || ''),
    };
  }
  const commas = v => v == null ? '' : Math.round(v).toLocaleString('en-AU');

  // ---------- plan builder ----------
  function pagePlan(id) {
    const src = byId(S.plans, id); if (!src) return notFound('plan');
    const P = C.normalisePlan(clone(src));
    let week = 1, libFilter = '', libSearch = '';
    const save = makeSaver(async () => {
      const patch = { name: P.name, client_id: P.client_id || null, is_template: !P.client_id && P.is_template, weeks: P.weeks, days_per_week: P.days_per_week, meals_per_day: P.meals_per_day, meal_names: P.meal_names, targets: P.targets, days: P.days, notes: P.notes || null, member_message: P.member_message || null };
      const row = await DB.update('plans', P.id, patch);
      const i = S.plans.findIndex(x => x.id === P.id); if (i >= 0) S.plans[i] = row;
    });
    const clients = S.clients.slice().sort((a, b) => a.full_name.localeCompare(b.full_name));
    const T = P.targets;
    shell('plans', `
      <a class="back" href="${P.client_id ? '#/member/' + P.client_id : '#/plans?tab=templates'}">${P.client_id ? esc((clientById(P.client_id) || {}).full_name || 'Member') : 'Templates'}</a>
      <div class="pagehead"><div class="grow"><input id="pname" value="${esc(P.name)}" style="font-family:Anton;font-size:clamp(24px,3vw,38px);width:100%;text-transform:uppercase;border:0;background:transparent;padding:0;min-height:0" aria-label="Plan name"></div>
        <button class="btn ghost" id="ptpl">Save as template</button><button class="btn ghost" id="pview">Member view / PDF</button><button class="btn" id="pshare">${P.shared_at ? 'Sent ✓' : 'Send to member'}</button></div>
      <div class="card">
        <div class="grid g2">
          <label class="field"><span>Member</span><select id="pcl"><option value="">No member (template)</option>${clients.map(c => `<option value="${c.id}" ${c.id === P.client_id ? 'selected' : ''}>${esc(c.full_name)}</option>`).join('')}</select></label>
          <div class="field"><span id="tlabel">Daily targets</span><div class="macin">
            ${[['kcal', 'Calories'], ['protein', 'Protein g'], ['carbs', 'Carbs g'], ['fat', 'Fat g']].map(([k, l]) => `<label class="field"><small>${l}</small><input data-t="${k}" inputmode="decimal" value="${esc(T[k] == null ? '' : Math.round(T[k]))}"></label>`).join('')}
          </div><button class="btn link small" id="pfill" style="align-self:flex-start">Use the member's latest consult numbers</button></div>
        </div>
        <div class="wave" id="wavebox"></div>
        <details style="margin-top:12px"><summary style="cursor:pointer;font-weight:600">Plan setup: ${P.weeks} week${P.weeks > 1 ? 's' : ''}, ${P.days_per_week} different day${P.days_per_week > 1 ? 's' : ''} a week, ${P.meals_per_day} meals a day</summary>
          <div class="setup" style="margin-top:12px">
            <label class="field"><span>Weeks</span><select id="sw">${Array.from({ length: 16 }, (_, i) => i + 1).map(n => `<option ${n === P.weeks ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
            <label class="field"><span>Different days a week</span><select id="sd">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option ${n === P.days_per_week ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
            <label class="field"><span>Meals a day</span><select id="sm">${[3, 4, 5, 6, 7, 8].map(n => `<option ${n === P.meals_per_day ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          </div>
          <div class="field" style="margin-top:12px"><span>Meal names</span><div class="row" id="mnames">${P.meal_names.map((n, i) => `<input data-mn="${i}" value="${esc(n)}" style="width:140px">`).join('')}</div></div>
          <div class="grid g2" style="margin-top:12px">
            <label class="field"><span>Message for the member (shows at the top of their plan)</span><textarea id="pmsg" placeholder="e.g. Hit your protein first. Swap any meal for another in the same row if you need to.">${esc(P.member_message || '')}</textarea></label>
            <label class="field"><span>Your notes (only coaches see these)</span><textarea id="pnotes">${esc(P.notes || '')}</textarea></label>
          </div>
          <div class="row" style="margin-top:12px"><button class="btn sm ghost" id="pdup">Duplicate plan</button><button class="btn sm danger" id="pdel">Delete plan</button></div>
        </details>
      </div>
      <div class="row" style="margin-top:18px"><div class="weektabs grow" id="wt"></div></div>
      <div class="row" style="margin-bottom:12px"><div class="legend"><span><i style="background:var(--greenbg);border:1px solid var(--green)"></i>On target</span><span><i style="background:var(--amberbg);border:1px solid var(--amber)"></i>Under</span><span><i style="background:var(--redbg);border:1px solid #C00020"></i>Over</span></div><span class="grow"></span>
        <button class="btn sm" id="scw">⚖ Scale every day this week</button><button class="btn sm ghost" id="cpw">Copy this week to…</button><button class="btn sm ghost" id="scall">Scale whole plan</button></div>
      <div class="pb"><div id="days" class="days"></div>
        <aside class="lib card"><div class="label">Recipes. Drag onto a meal</div><input id="ls" type="search" placeholder="Search recipes" style="margin-top:8px"><div class="filter" id="lf" style="margin-top:8px"><button class="on" data-f="">All</button>${MEAL_TYPES.slice(0, 4).map(t => `<button data-f="${t}">${t}</button>`).join('')}</div><div class="items" id="li"></div></aside></div>`);

    const changed = (redraw) => { save(); if (redraw) drawDays(); };
    $('#pname').oninput = e => { P.name = e.target.value; save(); };
    $('#pcl').onchange = e => {
      P.client_id = e.target.value || null; P.is_template = !P.client_id;
      const lc = P.client_id && latestConsult(P.client_id);
      if (lc && !num(T.kcal)) fillTargets(lc);
      changed(true);
    };
    $$('[data-t]').forEach(i => i.oninput = () => { T[i.dataset.t] = num(i.value); save(); drawTotalsOnly(); if (C.waveOf(P)) { showTargets(); drawWeeks(); } });
    const WT = w => C.weekTargets(P, w);
    // With the wave on, calories, carbs and fat follow the week. Only protein is typed in.
    function showTargets() {
      const wv = C.waveOf(P), t = wv ? WT(week) : T;
      $('#tlabel').textContent = wv ? `Daily targets · Week ${week}` : 'Daily targets';
      $$('[data-t]').forEach(i => {
        const k = i.dataset.t, lock = !!wv && k !== 'protein';
        if (document.activeElement !== i) i.value = t[k] == null ? '' : Math.round(t[k]);
        i.disabled = lock; i.title = lock ? 'Set by the wave. Change maintenance or the weekly drop below.' : '';
      });
    }
    function fillTargets(lc) {
      Object.assign(T, { kcal: lc.target_kcal, protein: lc.protein_g, carbs: lc.carbs_g, fat: lc.fat_g });
      if (T.wave && num(lc.maintenance)) T.wave.maintenance = num(lc.maintenance);
      showTargets(); drawWave();
    }
    function drawWave() {
      const w = T.wave || {}, on = !!w.on;
      $('#wavebox').innerHTML = `
        <label class="switch"><input type="checkbox" id="wvon" ${on ? 'checked' : ''}><i></i><span><b>Liz's wave loading</b><small>${on ? 'On. Week 1 at maintenance, down each week to week 8, back to maintenance in week 9, then down again.' : 'Off. This is a once off plan with the same targets every week.'}</small></span></label>
        ${on ? `<div class="wavein">
          <label class="field"><small>Maintenance calories</small><input id="wvm" inputmode="decimal" value="${esc(w.maintenance == null ? '' : Math.round(w.maintenance))}"></label>
          <label class="field"><small>Drop each week (kcal)</small><input id="wvd" inputmode="decimal" value="${esc(w.drop == null ? '' : w.drop)}"></label>
          <label class="field"><small>Fat, % of calories</small><input id="wvf" inputmode="decimal" value="${esc(w.fat_pct == null ? '' : w.fat_pct)}"></label>
          <label class="field"><small>Week 1 starts (blank = the day you send it)</small><input id="wvs" type="date" value="${esc(w.start || '')}"></label>
        </div><div class="wavechips" id="wvc"></div>` : ''}`;
      $('#wvon').onchange = e => toggleWave(e.target.checked);
      if (!on) return;
      const bind = (id, key, cast) => { $(id).oninput = e => { w[key] = cast(e.target.value); save(); drawChips(); showTargets(); drawWeeks(); drawTotalsOnly(); }; };
      bind('#wvm', 'maintenance', num); bind('#wvd', 'drop', num); bind('#wvf', 'fat_pct', num); bind('#wvs', 'start', v => v || '');
      drawChips();
    }
    function drawChips() {
      const el = $('#wvc'); if (!el) return;
      const wv = C.waveOf(P);
      el.innerHTML = wv ? Array.from({ length: P.weeks }, (_, i) => i + 1).map(n => `<button data-wc="${n}" class="${(n - 1) % 8 === 0 ? 'mnt' : ''} ${n === week ? 'on' : ''}"><span>Wk ${n}</span><b>${commas(C.waveKcal(wv, n))}</b></button>`).join('') + (P.weeks < 9 ? '<p class="muted small" style="flex-basis:100%">The full wave is 16 weeks. Add weeks in Plan setup to see the week 9 reset.</p>' : '')
        : '<p class="muted small">Type the maintenance calories to see every week.</p>';
      $$('[data-wc]', el).forEach(b => b.onclick = () => { week = +b.dataset.wc; drawWeeks(); drawDays(); });
    }
    function toggleWave(on) {
      if (!on) { if (T.wave) T.wave.on = false; drawWave(); showTargets(); drawWeeks(); changed(true); return toast('Wave off. Every week now uses the same daily targets.'); }
      const lc = P.client_id && latestConsult(P.client_id);
      T.wave = newWave(T, lc, T.wave);
      let grew = false, filled = 0;
      if (P.weeks < 16) {
        P.weeks = 16; $('#sw').value = '16'; C.normalisePlan(P); grew = true;
        // new weeks start as a copy of week 1 so there is something to scale
        P.days.filter(d => d.week > 1 && !d.meals.some(s => s.recipe_id)).forEach(d => {
          const s = P.days.find(x => x.week === 1 && x.day === d.day);
          if (s && s.meals.some(x => x.recipe_id)) { d.meals = clone(s.meals); d.label = s.label; filled++; }
        });
      }
      let scaled = 0;
      if (C.waveOf(P)) P.days.forEach(d => { const r = C.scaleDay(d, recipeById, WT(d.week)); if (r.ok) { rematchAlts(d); scaled++; } });
      drawWave(); showTargets(); drawWeeks(); changed(true);
      toast(!C.waveOf(P) ? 'Wave on. Type the maintenance calories to set every week.' : `Wave on${grew ? ', plan is now 16 weeks' : ''}.${filled ? ' Week 1 meals copied into the new weeks.' : ''}${scaled ? ' Portions scaled to each week.' : ''}`);
    }
    $('#pfill').onclick = () => {
      const lc = P.client_id && latestConsult(P.client_id);
      if (!lc) return toast(P.client_id ? 'This member has no consult yet.' : 'Pick a member first.', { err: true });
      fillTargets(lc); P.consult_id = lc.id; drawWeeks(); changed(true); toast(`Targets set from the consult on ${fmtDate(lc.consult_date)}.`);
    };
    const setup = () => { P.weeks = +$('#sw').value; P.days_per_week = +$('#sd').value; P.meals_per_day = +$('#sm').value; C.normalisePlan(P); if (week > P.weeks) week = P.weeks; $('#mnames').innerHTML = P.meal_names.map((n, i) => `<input data-mn="${i}" value="${esc(n)}" style="width:140px">`).join(''); bindNames(); changed(true); drawWeeks(); };
    $('#sw').onchange = setup; $('#sd').onchange = setup; $('#sm').onchange = setup;
    const bindNames = () => $$('[data-mn]').forEach(i => i.oninput = () => { P.meal_names[+i.dataset.mn] = i.value; C.normalisePlan(P); save(); drawDays(); });
    bindNames();
    $('#pmsg').oninput = e => { P.member_message = e.target.value; save(); };
    $('#pnotes').oninput = e => { P.notes = e.target.value; save(); };

    function drawWeeks() {
      const wv = C.waveOf(P);
      $('#wt').innerHTML = P.weeks > 1 ? Array.from({ length: P.weeks }, (_, i) => `<button data-w="${i + 1}" class="${i + 1 === week ? 'on' : ''}">Week ${i + 1}${wv ? `<small> · ${commas(C.waveKcal(wv, i + 1))}</small>` : ''}</button>`).join('') : '';
      showTargets(); drawChips();
      $$('#wt button').forEach(b => b.onclick = () => { week = +b.dataset.w; drawWeeks(); drawDays(); });
      $('#cpw').style.display = P.weeks > 1 ? '' : 'none';
      $('#scall').style.display = P.weeks > 1 || P.days_per_week > 1 ? '' : 'none';
    }
    const dayTitle = d => P.weeks > 1 ? (P.days_per_week > 1 ? `Week ${d.week} · Day ${d.day}` : `Week ${d.week}`) : (P.days_per_week > 1 ? `Day ${d.day}` : 'Every day');
    function totalsHtml(d) {
      const t = C.dayTotals(d, recipeById), T = WT(d.week);
      const L = { kcal: ['kcal', ''], protein: ['Protein', 'g'], carbs: ['Carbs', 'g'], fat: ['Fat', 'g'] };
      return `<div class="macros">${C.MACROS.map(k => { const st = C.status(t[k], num(T[k]), k); return `<div class="mac ${st}" title="${st === 'on' ? 'On target' : st === 'under' ? 'Under target' : st === 'over' ? 'Over target' : 'No target set'}"><span>${L[k][0]}</span><b>${Math.round(t[k])}${L[k][1]}${num(T[k]) ? `<small style="font-weight:500"> / ${Math.round(T[k])}</small>` : ''}</b></div>`; }).join('')}</div>${t.missing ? '<div class="small" style="margin-top:6px;color:var(--amber)">Some meals are missing carbs or fat, so totals are short. Fill them in on the recipe.</div>' : ''}`;
    }
    function drawTotalsOnly() { P.days.filter(d => d.week === week).forEach((d, i) => { const el = $(`[data-tot="${i}"]`); if (el) el.innerHTML = totalsHtml(d); }); }
    function drawDays() {
      const days = P.days.filter(d => d.week === week);
      $('#days').innerHTML = days.map((d, di) => `
        <div class="day"><div class="dh"><h3>${dayTitle(d)}</h3><input data-label="${di}" placeholder="Label, e.g. Training day (optional)" value="${esc(d.label || '')}"></div>
          <div class="tot" data-tot="${di}">${totalsHtml(d)}</div>
          ${d.meals.map((s, si) => { const r = s.recipe_id ? recipeById(s.recipe_id) : null; const k = `${di}:${si}`; const nx = d.meals[si + 1]; const low = esc(s.slot.toLowerCase()); let h = si; while (h > 0 && d.meals[h].extra) h--; const head = d.meals[h];
            return `<div class="slot${s.extra ? ' extra' : ''}${nx && nx.extra ? ' joined' : ''}" data-slot="${k}"><div class="sl">${s.extra ? '' : esc(s.slot)}</div>
            ${s.recipe_id ? (r ? `<div class="pic" data-pick="${k}">${photo(r.photo_url, r.name)}</div><div class="info"><b data-pick="${k}" title="Change this food">${esc(r.name)}</b><span>${macroLine(C.slotMacros(r, s.servings))}</span></div>
              <div class="stepper" title="Portion size"><button data-step="${k}:-1" aria-label="Smaller">−</button><span>×${(+s.servings).toFixed(2).replace(/\.?0+$/, '')}</span><button data-step="${k}:1" aria-label="Bigger">+</button></div>
              <button class="iconbtn ${s.locked ? 'on' : ''}" data-lock="${k}" title="${s.locked ? 'Portion locked. Scaling will not change it' : 'Lock this portion so scaling leaves it alone'}">${s.locked ? '🔒' : '🔓'}</button>
              <button class="iconbtn" data-rm="${k}" title="Remove">✕</button>` : `<div class="info"><b>Recipe deleted</b><span>Pick another meal</span></div><button class="iconbtn" data-rm="${k}">✕</button>`)
              : `<button class="add" data-pick="${k}">+ Add ${low}</button>${s.own ? `<button class="iconbtn" data-rm="${k}" title="Remove this meal">✕</button>` : ''}`}</div>${head.recipe_id && !(nx && nx.extra) ? altsHtml(d, di, h) + `<div class="slotmore" data-more="${k}"><div class="sl"></div><button data-morebtn="${k}">+ Add another food to ${low}</button>${(head.alts || []).length < 2 ? `<button data-altadd="${di}:${h}" title="Another choice the member can swipe to in the portal">⇄ Add a swap option</button>` : ''}</div>` : ''}`; }).join('')}
          <div class="addmeal"><button data-addmeal="${di}">+ Add a meal</button></div>
          <div class="df"><button class="btn sm" data-scale="${di}">⚖ Scale to targets</button><button class="btn sm ghost" data-copy="${di}">Copy day…</button><button class="btn sm ghost" data-clear="${di}">Clear</button></div></div>`).join('');
      bindDays(days);
    }
    // swap options: other choices for a whole meal. The member swipes between them in the portal.
    const groupKcal = (d, h) => { let k = 0, i = h; do { const r = d.meals[i].recipe_id && recipeById(d.meals[i].recipe_id); if (r && r.kcal != null) k += r.kcal * (+d.meals[i].servings || 1); i++; } while (d.meals[i] && d.meals[i].extra); return k; };
    const altKcal = a => a.items.reduce((n, it) => { const r = recipeById(it.recipe_id); return n + (r && r.kcal != null ? r.kcal * (+it.servings || 1) : 0); }, 0);
    const matchServ = (rid, kcal) => { const r = recipeById(rid); if (!r || !r.kcal || !kcal) return 1; return Math.min(2, Math.max(0.5, Math.round(kcal / r.kcal * 4) / 4)); };
    const rematchAlts = d => d.meals.forEach((s, h) => (s.alts || []).forEach(a => { if (a.items.length === 1) a.items[0].servings = matchServ(a.items[0].recipe_id, groupKcal(d, h)); }));
    function altsHtml(d, di, h) {
      const main = groupKcal(d, h);
      return (d.meals[h].alts || []).map((a, ai) => {
        const kc = altKcal(a), diff = main ? Math.round(kc - main) : 0;
        return `<div class="alt"><div class="sl">Swap ${ai + 1}<small>${r0(kc)} kcal${main && Math.abs(diff) >= 15 ? `<br>${diff > 0 ? '+' : '−'}${Math.abs(diff)} vs main` : ''}</small></div><div class="altitems">${a.items.map((it, ii) => {
          const r = recipeById(it.recipe_id), k = `${di}:${h}:${ai}:${ii}`;
          return `<div class="altitem"><div class="pic">${r ? photo(r.photo_url, r.name) : ''}</div><div class="info"><b>${esc(r ? r.name : 'Recipe deleted')}</b><span>${r ? macroLine(C.slotMacros(r, it.servings)) : 'Remove it and pick another'}</span></div>
            <div class="stepper" title="Portion size"><button data-astep="${k}:-1" aria-label="Smaller">−</button><span>×${(+it.servings).toFixed(2).replace(/\.?0+$/, '')}</span><button data-astep="${k}:1" aria-label="Bigger">+</button></div><button class="iconbtn" data-arm="${k}" title="Remove">✕</button></div>`; }).join('')}
          <button class="altmore" data-aadd="${di}:${h}:${ai}">+ Add another food to this swap</button></div></div>`; }).join('');
    }
    function bindDays(days) {
      $$('[data-altadd]').forEach(b => b.onclick = () => { const [di, h] = b.dataset.altadd.split(':').map(Number), d = days[di], head = d.meals[h];
        pickRecipe(head.slot, rid => { const before = clone(d.meals); head.alts = head.alts || []; head.alts.push({ items: [{ recipe_id: rid, servings: matchServ(rid, groupKcal(d, h)) }] }); changed(true);
          toast('Swap option added. Its portion is set to match the calories of the main meal.', { undo: async () => { d.meals = before; changed(true); } }); }); });
      $$('[data-aadd]').forEach(b => b.onclick = () => { const [di, h, ai] = b.dataset.aadd.split(':').map(Number), d = days[di]; pickRecipe(d.meals[h].slot, rid => { d.meals[h].alts[ai].items.push({ recipe_id: rid, servings: 1 }); changed(true); }, true); });
      $$('[data-astep]').forEach(b => b.onclick = () => { const [di, h, ai, ii, dir] = b.dataset.astep.split(':').map(Number), it = days[di].meals[h].alts[ai].items[ii]; it.servings = Math.max(0.25, Math.round(((+it.servings || 1) + dir * 0.25) * 4) / 4); changed(true); });
      $$('[data-arm]').forEach(b => b.onclick = () => { const [di, h, ai, ii] = b.dataset.arm.split(':').map(Number), d = days[di], head = d.meals[h], before = clone(d.meals);
        head.alts[ai].items.splice(ii, 1); if (!head.alts[ai].items.length) head.alts.splice(ai, 1); if (!head.alts.length) delete head.alts; changed(true);
        toast('Removed.', { undo: async () => { d.meals = before; changed(true); } }); });
      const at = s => { const [di, si] = s.split(':').map(Number); return [days[di], days[di].meals[si]]; };
      $$('[data-label]').forEach(i => i.oninput = () => { days[+i.dataset.label].label = i.value; save(); });
      $$('[data-pick]').forEach(b => b.onclick = () => { const [d, s] = at(b.dataset.pick); pickRecipe(s.slot, rid => { s.recipe_id = rid; s.servings = 1; changed(true); }, s.extra); });
      const addFood = (d, s, rid) => { const before = clone(d.meals); let i = d.meals.indexOf(s) + 1; while (d.meals[i] && d.meals[i].extra) i++; d.meals.splice(i, 0, { slot: s.slot, recipe_id: rid, servings: 1, locked: false, extra: true }); changed(true); toast('Added to ' + s.slot.toLowerCase() + '.', { undo: async () => { d.meals = before; changed(true); } }); };
      $$('[data-morebtn]').forEach(b => b.onclick = () => { const [d, s] = at(b.dataset.morebtn); pickRecipe(s.slot, rid => addFood(d, s, rid), true); });
      $$('[data-addmeal]').forEach(b => b.onclick = () => addMealModal(days[+b.dataset.addmeal]));
      $$('[data-step]').forEach(b => b.onclick = () => { const [di, si, dir] = b.dataset.step.split(':').map(Number); const s = days[di].meals[si]; s.servings = Math.max(0.25, Math.round(((+s.servings || 1) + dir * 0.25) * 4) / 4); changed(true); });
      $$('[data-lock]').forEach(b => b.onclick = () => { const [, s] = at(b.dataset.lock); s.locked = !s.locked; changed(true); });
      $$('[data-rm]').forEach(b => b.onclick = () => {
        const [d, s] = at(b.dataset.rm); const before = clone(d.meals); const i = d.meals.indexOf(s), nx = d.meals[i + 1];
        if (s.extra || (!s.recipe_id && s.own)) d.meals.splice(i, 1);
        else if (nx && nx.extra) { delete nx.extra; if (s.own) nx.own = true; if (s.alts) nx.alts = s.alts; d.meals.splice(i, 1); } // the next food in this meal moves up
        else { s.recipe_id = null; s.servings = 1; s.locked = false; delete s.alts; }
        changed(true);
        toast('Removed.', { undo: async () => { d.meals = before; changed(true); } });
      });
      $$('[data-scale]').forEach(b => b.onclick = () => {
        const r = C.scaleDay(days[+b.dataset.scale], recipeById, WT(days[+b.dataset.scale].week));
        if (!r.ok) return toast(r.reason, { err: true });
        rematchAlts(days[+b.dataset.scale]);
        changed(true); toast('Portions scaled. Lock any meal you want to keep as is, then scale again.');
      });
      $$('[data-clear]').forEach(b => b.onclick = () => {
        const d = days[+b.dataset.clear]; const before = clone(d.meals);
        d.meals = d.meals.filter(s => !s.extra && !s.own); d.meals.forEach(s => { s.recipe_id = null; s.servings = 1; s.locked = false; delete s.alts; }); changed(true);
        toast('Day cleared.', { undo: async () => { d.meals = before; changed(true); } });
      });
      $$('[data-copy]').forEach(b => b.onclick = () => copyDayModal(days[+b.dataset.copy]));
      // drag and drop from the library
      $$('.slot').forEach(el => {
        el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
        el.addEventListener('dragleave', () => el.classList.remove('drop'));
        el.addEventListener('drop', e => {
          e.preventDefault(); el.classList.remove('drop');
          const rid = e.dataTransfer.getData('text/recipe'); if (!rid) return;
          const [, s] = at(el.dataset.slot); s.recipe_id = rid; s.servings = 1; changed(true);
        });
      });
      // dropping on the "add another food" row adds to that meal instead of replacing
      $$('.slotmore').forEach(el => {
        el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
        el.addEventListener('dragleave', () => el.classList.remove('drop'));
        el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('drop'); const rid = e.dataTransfer.getData('text/recipe'); if (!rid) return; const [d, s] = at(el.dataset.more); addFood(d, s, rid); });
      });
    }
    function addMealModal(d) {
      const heads = d.meals.map((s, i) => ({ s, i })).filter(x => !x.s.extra);
      const m = modal('Add a meal', `<div class="fields"><label class="field"><span>What is it?</span><input id="amn" value="Snack" list="amnl"><datalist id="amnl">${['Snack', 'Breakfast', 'Lunch', 'Dinner', 'Dessert', 'Pre training', 'Post training', 'Supper'].map(n => `<option value="${n}">`).join('')}</datalist></label>
        <label class="field"><span>Where does it go?</span><select id="amp"><option value="-1">First thing</option>${heads.map((x, n) => `<option value="${x.i}" ${n === heads.length - 1 ? 'selected' : ''}>After ${esc(x.s.slot.toLowerCase())}${heads.filter(y => y.s.slot === x.s.slot).length > 1 ? ' (meal ' + (n + 1) + ')' : ''}</option>`).join('')}</select></label></div>
        <p class="muted small" style="margin-top:8px">This adds the meal to ${esc(dayTitle(d).toLowerCase())} only. Use Copy day to put it on other days.</p><div class="row end" style="margin-top:16px"><button class="btn" id="amgo">Add and pick a food</button></div>`);
      $('#amgo', m.el).onclick = () => {
        const name = $('#amn', m.el).value.trim() || 'Snack', before = clone(d.meals);
        let i = +$('#amp', m.el).value + 1; while (d.meals[i] && d.meals[i].extra) i++;
        const meal = { slot: name, recipe_id: null, servings: 1, locked: false, own: true };
        d.meals.splice(i, 0, meal); m.close(); changed(true);
        toast(name + ' added.', { undo: async () => { d.meals = before; changed(true); } });
        pickRecipe(name, rid => { meal.recipe_id = rid; changed(true); });
      };
      setTimeout(() => { const el = $('#amn', m.el); el.focus(); el.select(); }, 50);
    }
    function copyDayModal(src) {
      const opts = P.days.filter(d => d !== src);
      if (!opts.length) return toast('This plan only has one day. Add more weeks or days in Plan setup.', { err: true });
      const m = modal('Copy ' + dayTitle(src), `<label class="field"><span>Copy these meals to</span><select id="cpt">
        <option value="all">Every other day in the plan</option>${P.weeks > 1 && P.days_per_week > 1 ? `<option value="week">Every other day in week ${src.week}</option><option value="sameday">Day ${src.day} in every week</option>` : ''}
        ${opts.map(d => `<option value="${d.week}:${d.day}">${dayTitle(d)}</option>`).join('')}</select></label>
        <p class="muted small" style="margin-top:8px">This replaces the meals already on those days.</p><div class="row end" style="margin-top:16px"><button class="btn" id="cpgo">Copy</button></div>`);
      $('#cpgo', m.el).onclick = () => {
        const v = $('#cpt', m.el).value;
        const targets = v === 'all' ? opts : v === 'week' ? opts.filter(d => d.week === src.week) : v === 'sameday' ? opts.filter(d => d.day === src.day) : opts.filter(d => `${d.week}:${d.day}` === v);
        const before = clone(P.days);
        targets.forEach(d => { d.meals = clone(src.meals); });
        m.close(); changed(true);
        toast(`Copied to ${targets.length} day${targets.length > 1 ? 's' : ''}.`, { undo: async () => { P.days = before; changed(true); } });
      };
    }
    $('#cpw').onclick = () => {
      const m = modal('Copy week ' + week, `<label class="field"><span>Copy every day of week ${week} to</span><select id="cwt"><option value="all">All other weeks</option>${Array.from({ length: P.weeks }, (_, i) => i + 1).filter(w => w !== week).map(w => `<option value="${w}">Week ${w}</option>`).join('')}</select></label><p class="muted small" style="margin-top:8px">This replaces the meals already in those weeks.</p><div class="row end" style="margin-top:16px"><button class="btn" id="cwgo">Copy</button></div>`);
      $('#cwgo', m.el).onclick = () => {
        const v = $('#cwt', m.el).value, before = clone(P.days);
        P.days.filter(d => d.week !== week && (v === 'all' || d.week === +v)).forEach(d => { const s = P.days.find(x => x.week === week && x.day === d.day); if (s) { d.meals = clone(s.meals); d.label = s.label; } });
        m.close(); changed(true); toast('Week copied.', { undo: async () => { P.days = before; changed(true); } });
      };
    };
    const scaleMany = days => {
      const before = clone(P.days); let n = 0, why = '';
      days.forEach(d => { const r = C.scaleDay(d, recipeById, WT(d.week)); if (r.ok) { rematchAlts(d); n++; } else why = r.reason; });
      if (!n) return toast(why || 'Nothing to scale.', { err: true });
      changed(true); toast(`Scaled ${n} day${n > 1 ? 's' : ''}.`, { undo: async () => { P.days = before; changed(true); } });
    };
    $('#scw').onclick = () => scaleMany(P.days.filter(d => d.week === week));
    $('#scall').onclick = () => scaleMany(P.days);

    // library side panel
    function drawLib() {
      const s = libSearch.toLowerCase();
      const rows = S.recipes.filter(r => (!libFilter || (r.meal_types || []).includes(libFilter)) && (!s || r.name.toLowerCase().includes(s))).slice(0, 150);
      $('#li').innerHTML = rows.map(r => `<div class="libitem" draggable="true" data-rid="${r.id}">${r.photo_url ? `<img src="${esc(r.photo_url)}" alt="" loading="lazy">` : '<div class="t"></div>'}<div><b>${esc(r.name)}</b><span>${macroLine(r)}</span></div></div>`).join('') || '<div class="muted small">No recipes match.</div>';
      $$('#li .libitem').forEach(el => el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/recipe', el.dataset.rid); e.dataTransfer.effectAllowed = 'copy'; }));
    }
    $('#ls').oninput = e => { libSearch = e.target.value; drawLib(); };
    $$('#lf button').forEach(b => b.onclick = () => { libFilter = b.dataset.f; $$('#lf button').forEach(x => x.classList.toggle('on', x === b)); drawLib(); });

    // top actions
    $('#ptpl').onclick = async () => {
      const copy = { name: P.name.replace(/'s plan$/i, '') + ' (template)', is_template: true, client_id: null, weeks: P.weeks, days_per_week: P.days_per_week, meals_per_day: P.meals_per_day, meal_names: P.meal_names, targets: P.targets, days: clone(P.days).map(d => Object.assign(d, { meals: d.meals.map(s => Object.assign(s, { locked: false })) })), notes: P.notes, member_message: P.member_message };
      try { const row = await guard('Could not save the template', () => DB.insert('plans', copy)); S.plans.unshift(row); toast('Saved as a template. Find it under Plans, Templates.'); } catch (e) { /* shown */ }
    };
    $('#pdup').onclick = async () => {
      const copy = Object.assign(clone(P), { name: P.name + ' copy', share_token: null, shared_at: null }); delete copy.id; delete copy.created_at; delete copy.updated_at; delete copy.created_by; delete copy.source_key; delete copy.deleted_at;
      try { const row = await guard('Could not duplicate', () => DB.insert('plans', copy)); S.plans.unshift(row); go('#/plan/' + row.id); toast('Duplicated. You are now in the copy.'); } catch (e) { /* shown */ }
    };
    $('#pdel').onclick = async () => { if (await confirmBox('Delete this plan?', 'The member link will stop working. You can undo straight after.', 'Delete')) { await save.now(); softDelete('plans', P, 'Plan', restored => restored ? go('#/plan/' + P.id) : go('#/plans')); } };
    $('#pview').onclick = async () => { await save.now(); window.open(baseUrl() + 'plan.html?id=' + P.id + (DB.mode === 'practice' ? '&practice=1' : ''), '_blank'); };
    $('#pshare').onclick = () => shareModal(P, save);

    drawWave(); drawWeeks(); drawDays(); drawLib();
  }

  function shareModal(P, save) {
    const link = () => baseUrl() + 'plan.html?t=' + P.share_token + (DB.mode === 'practice' ? '&practice=1' : '');
    const draw = () => {
      const cl = clientById(P.client_id);
      m.el.querySelector('.mb').innerHTML = P.shared_at ? `
        <p>${cl && cl.email ? `<b>This plan is in ${esc(cl.full_name.split(' ')[0])}'s RTB Portal</b>, under Nutrition. It shows when they sign in with ${esc(cl.email)}.` : '<b>Not in the portal yet.</b> Add the member\'s email on their profile (the one they use for the RTB Portal) and it will show under Nutrition.'}</p>
        <p style="margin-top:10px">There is also a private link. Anyone with this link can see the plan. It shows ${cl ? esc(cl.full_name.split(' ')[0]) + "'s first name" : 'the plan name'}, the meals, portions, recipes and shopping list. Nothing else.</p>
        <div class="row" style="margin-top:14px"><input id="shl" readonly value="${esc(link())}" class="grow"><button class="btn" id="shc">Copy link</button></div>
        <div class="row" style="margin-top:12px"><a class="btn ghost" href="${esc(link())}" target="_blank" rel="noopener">Open it</a><span class="grow"></span><button class="btn danger sm" id="shoff">Take it back</button></div>
        <p class="muted small" style="margin-top:14px">Text or email the link to the member yourself. Changes you make to the plan show up on their link straight away.</p>`
        : `<p>This puts the plan in the member's RTB Portal, under Nutrition${cl && cl.email ? ` (they sign in with ${esc(cl.email)})` : ''}. You also get a private link you can text them. The link only shows this plan.</p>${cl && !cl.email ? '<div class="warn">This member has no email saved, so the plan cannot show in their portal. Add the email they use for the RTB Portal on their profile.</div>' : ''}${!P.client_id ? '<div class="warn">This plan has no member yet. You can still share it, for example as a sample plan.</div>' : ''}
        <div class="row end" style="margin-top:18px"><button class="btn big" id="shon">Send it</button></div>`;
      const on = $('#shon', m.el), off = $('#shoff', m.el), cp = $('#shc', m.el);
      if (on) on.onclick = async () => {
        P.share_token = P.share_token || DB.newToken(); P.shared_at = new Date().toISOString();
        try { await save.now(); await guard('Could not share', () => DB.update('plans', P.id, { share_token: P.share_token, shared_at: P.shared_at })); const i = S.plans.findIndex(x => x.id === P.id); if (i >= 0) Object.assign(S.plans[i], { share_token: P.share_token, shared_at: P.shared_at }); draw(); $('#pshare').textContent = 'Sent ✓'; } catch (e) { P.shared_at = null; }
      };
      if (off) off.onclick = async () => {
        try { await guard('Could not stop sharing', () => DB.update('plans', P.id, { shared_at: null, share_token: DB.newToken() })); P.shared_at = null; P.share_token = null; const i = S.plans.findIndex(x => x.id === P.id); if (i >= 0) S.plans[i].shared_at = null; toast('Plan taken back. It is out of their portal and the old link no longer works.'); draw(); $('#pshare').textContent = 'Send to member'; } catch (e) { /* shown */ }
      };
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link()); toast('Link copied. Paste it into a text or email.'); } catch (e) { $('#shl', m.el).select(); document.execCommand('copy'); toast('Link copied.'); } };
    };
    const m = modal('Send to member', '');
    draw();
  }

  /** A single food used as a meal. Makes a small library entry for it the first time, so plans, macros and the member page all just work. */
  async function foodRecipe(f) {
    const key = 'single:' + f.id, have = S.recipes.find(x => x.source_key === key);
    if (have) return have.id;
    const k = (+f.each_grams || 100) / 100, r1 = v => Math.round((+v || 0) * k * 10) / 10;
    const row = { name: f.name, meal_types: ['Snack'], tags: ['single food'], photo_url: f.photo_url || null, serves: 1,
      ingredients: [{ name: f.name, qty: f.each_grams ? 1 : 100, unit: f.each_grams ? 'each' : 'g', food_id: f.id }],
      method: [f.each_grams ? 'No prep needed.' : 'Weigh out the amount shown.'],
      kcal: Math.round((+f.kcal || 0) * k), protein: r1(f.protein), carbs: r1(f.carbs), fat: r1(f.fat), macros_from: 'typed', source: 'Single food', source_key: key };
    const r = await guard('Could not add that food', () => DB.insert('recipes', row));
    S.recipes.unshift(r);
    return r.id;
  }

  function pickRecipe(slotName, cb, all) {
    const guess = all ? '' : MEAL_TYPES.find(t => (slotName || '').toLowerCase().includes(t.toLowerCase())) || '';
    let f = guess, s = '';
    const m = modal(all ? 'Add to ' + (slotName || 'meal').toLowerCase() : 'Pick a ' + (slotName || 'meal').toLowerCase(), `<input id="pks" type="search" placeholder="Search recipes" autofocus><div class="filter" id="pkf" style="margin-top:10px"><button data-f="">All</button>${MEAL_TYPES.map(t => `<button data-f="${t}">${t}</button>`).join('')}<button data-f="__food">Single foods</button></div><div class="pick" id="pkl"></div><div class="row" style="margin-top:12px"><a class="btn sm ghost" href="#/recipe/new" id="pknew">✚ New recipe</a></div>`);
    const draw = () => {
      $$('#pkf button', m.el).forEach(b => b.classList.toggle('on', b.dataset.f === f));
      if (f === '__food') { // one food on its own: an apple, a tub of yoghurt, 100 g of chicken
        const foods = S.foods.filter(x => !s || x.name.toLowerCase().includes(s.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
        $('#pkl', m.el).innerHTML = foods.map(x => { const k = (+x.each_grams || 100) / 100; return `<div class="libitem" data-fid="${x.id}">${x.photo_url ? `<img src="${esc(x.photo_url)}" alt="" loading="lazy">` : '<div class="t"></div>'}<div><b>${esc(x.name)}</b><span>${x.each_grams ? '1 item' : '100 g'} · ${r0(x.kcal * k)} kcal · P ${r0(x.protein * k)} · C ${r0(x.carbs * k)} · F ${r0(x.fat * k)}</span></div></div>`; }).join('') || '<div class="empty">No foods match. Add it on the Foods page.</div>';
        $$('#pkl .libitem', m.el).forEach(el => el.onclick = async () => { try { const rid = await foodRecipe(byId(S.foods, el.dataset.fid)); m.close(); cb(rid); } catch (e) { /* shown */ } });
        return;
      }
      const rows = S.recipes.filter(r => (!f || (r.meal_types || []).includes(f)) && (!s || r.name.toLowerCase().includes(s.toLowerCase())));
      $('#pkl', m.el).innerHTML = rows.map(r => `<div class="libitem" data-rid="${r.id}">${r.photo_url ? `<img src="${esc(r.photo_url)}" alt="" loading="lazy">` : '<div class="t"></div>'}<div><b>${esc(r.name)}</b><span>${macroLine(r)}${needsWork(r) ? ' · needs details' : ''}</span></div></div>`).join('') || '<div class="empty">No recipes match. Try All.</div>';
      $$('#pkl .libitem', m.el).forEach(el => el.onclick = () => { m.close(); cb(el.dataset.rid); });
    };
    $('#pks', m.el).oninput = e => { s = e.target.value; draw(); };
    $$('#pkf button', m.el).forEach(b => b.onclick = () => { f = b.dataset.f; draw(); });
    $('#pknew', m.el).onclick = () => m.close();
    draw(); setTimeout(() => $('#pks', m.el).focus(), 50);
  }

  // ================= RECIPES =================
  let recFilter = { type: '', q: '', work: false };
  function pageRecipes() {
    shell('recipes', `
      <div class="pagehead"><div class="grow"><h1>Recipes</h1><p>Your library. Every recipe here can go into any plan.</p></div>
        <a class="btn ghost" href="#/import">Import a spreadsheet</a><a class="btn big" href="#/recipe/new">✚ New recipe</a></div>
      <div class="row" style="margin-bottom:16px"><input class="search" id="rs" type="search" placeholder="Search recipes or ingredients" value="${esc(recFilter.q)}">
        <div class="filter" id="rf"><button data-f="">All</button>${MEAL_TYPES.map(t => `<button data-f="${t}">${t}</button>`).join('')}<button data-w="1">Needs details</button></div></div>
      <div id="rg"></div>`);
    const draw = () => {
      $$('#rf button').forEach(b => b.classList.toggle('on', b.dataset.w ? recFilter.work : (!recFilter.work && b.dataset.f === recFilter.type)));
      const q = recFilter.q.toLowerCase();
      const rows = S.recipes.filter(r => (!recFilter.type || (r.meal_types || []).includes(recFilter.type)) && (!recFilter.work || needsWork(r)) && (!q || (r.name + ' ' + (r.ingredients || []).map(i => i.name).join(' ') + ' ' + (r.tags || []).join(' ')).toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
      $('#rg').innerHTML = `<p class="muted small" style="margin-bottom:10px">${rows.length} recipe${rows.length === 1 ? '' : 's'}</p>` + (rows.length ? `<div class="rgrid">${rows.map(r => `<a class="rcard" href="#/recipe/${r.id}"><div class="ph">${photo(r.photo_url, r.name)}</div><div class="bd"><div class="nm">${esc(r.name)}</div><div class="mm">${macroLine(r) || 'No macros yet'}</div><div class="chips">${(r.meal_types || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}${needsWork(r) ? '<span class="chip warn">Needs details</span>' : ''}</div></div></a>`).join('')}</div>` : '<div class="empty">No recipes match.</div>');
    };
    $('#rs').oninput = e => { recFilter.q = e.target.value; draw(); };
    $$('#rf button').forEach(b => b.onclick = () => { if (b.dataset.w) recFilter = { type: '', q: recFilter.q, work: !recFilter.work }; else recFilter = { type: b.dataset.f, q: recFilter.q, work: false }; draw(); });
    draw();
  }

  async function pageRecipe(id, q) {
    let R;
    if (id === 'new') {
      R = { name: '', meal_types: [], tags: [], serves: 1, ingredients: [{ name: '', qty: '', unit: 'g', note: '' }], method: [], kcal: null, protein: null, carbs: null, fat: null, macros_from: 'typed', photo_url: null, notes: '' };
      if (q.get('file')) { const f = byId(S.files, q.get('file')); if (f) { R.name = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '); R.notes = 'Typed up from ' + f.name; R._file = f.id; } }
    } else { const src = recipeById(id); if (!src) return notFound('recipe'); R = clone(src); }
    R.ingredients = R.ingredients && R.ingredients.length ? R.ingredients : [{ name: '', qty: '', unit: 'g', note: '' }];
    const showFile = q.get('file') || (R._file);
    const attached = () => S.files.filter(f => R.id && f.recipe_id === R.id);
    const editor = `
      <div class="grid" style="grid-template-columns:minmax(0,1fr);gap:16px">
        <div class="card"><div class="grid g2">
          <div><div class="photo-drop" id="pd">${R.photo_url ? `<img src="${esc(R.photo_url)}" alt="">` : ''}<b>${R.photo_url ? '' : 'Add a photo'}</b><span class="muted small">${R.photo_url ? '' : 'Tap to choose, or drag a photo here'}</span></div>
            <input type="file" id="pf" accept="image/*" class="hide"><div class="row" style="margin-top:8px">${R.photo_url ? '<button class="btn sm ghost" id="pchg">Change photo</button><button class="btn sm danger" id="prm">Remove photo</button>' : ''}</div></div>
          <div class="fields">
            <label class="field"><span>Recipe name</span><input id="rn" value="${esc(R.name)}" placeholder="e.g. Chicken Burrito Bowl"></label>
            <div class="field"><span>Meal type</span><div class="choice" id="rmt">${MEAL_TYPES.map(t => `<button type="button" data-v="${t}" class="${(R.meal_types || []).includes(t) ? 'on' : ''}">${t}</button>`).join('')}</div></div>
            <div class="field"><span>Tags</span><div class="choice" id="rtg">${QUICK_TAGS.map(t => `<button type="button" data-v="${t}" class="${(R.tags || []).includes(t) ? 'on' : ''}">${t}</button>`).join('')}</div></div>
            <div class="grid g3"><label class="field"><span>Serves</span><input id="rsv" inputmode="decimal" value="${esc(R.serves)}"></label><label class="field"><span>Prep (min)</span><input id="rpm" inputmode="numeric" value="${esc(R.prep_mins || '')}"></label><label class="field"><span>Cook (min)</span><input id="rcm" inputmode="numeric" value="${esc(R.cook_mins || '')}"></label></div>
          </div></div></div>
        <div class="card"><h3>Ingredients</h3><p class="muted small" style="margin:-6px 0 12px">Amounts are for the whole recipe (all ${'<span id="svx">' + esc(R.serves) + '</span>'} serves). Use grams where you can so the shopping list adds up.</p>
          <div class="inghead"><span>Ingredient</span><span>Amount</span><span>Unit</span><span class="note">Note</span><span></span></div>
          <div class="ings" id="ings"></div><div class="row" style="margin-top:10px"><button class="btn sm ghost" id="iadd">✚ Add ingredient</button><button class="btn sm ghost" id="ipaste">Paste a list</button></div></div>
        <div class="card"><h3>Macros per serve</h3>
          <div class="macin">${[['kcal', 'Calories'], ['protein', 'Protein g'], ['carbs', 'Carbs g'], ['fat', 'Fat g']].map(([k, l]) => `<label class="field"><span>${l}</span><input data-m="${k}" inputmode="decimal" value="${esc(R[k] == null ? '' : R[k])}"></label>`).join('')}</div>
          <div class="row" style="margin-top:12px"><button class="btn sm" id="mcalc">Work it out from the ingredients</button><span class="muted small" id="msrc">${R.macros_from === 'ingredients' ? 'Worked out from the ingredients.' : 'Typed in.'}</span></div><div id="mwarn"></div></div>
        <div class="card"><h3>Method</h3><label class="field"><span>One step per line</span><textarea id="rmeth" style="min-height:180px">${esc((R.method || []).join('\n'))}</textarea></label>
          <label class="field" style="margin-top:12px"><span>Notes (only coaches see these)</span><textarea id="rnotes">${esc(R.notes || '')}</textarea></label>${R.source ? `<p class="muted small" style="margin-top:8px">Source: ${esc(R.source)}</p>` : ''}</div>
        <div class="card"><h3>Files</h3><p class="muted small" style="margin:-6px 0 10px">Screenshots or PDFs this recipe came from.</p><div id="rfiles"></div><input type="file" id="raf" class="hide" multiple accept="image/*,application/pdf"><button class="btn sm ghost" id="rattach" style="margin-top:10px">✚ Attach a file</button></div>
        <div class="row"><button class="btn big" id="rsave">${id === 'new' ? 'Save recipe' : 'Saved'}</button><span class="grow"></span>${id !== 'new' ? '<button class="btn ghost" id="rdup">Duplicate</button><button class="btn danger" id="rdel">Delete recipe</button>' : ''}</div>
      </div>`;
    shell('recipes', `<a class="back" href="#/recipes">Recipes</a><div class="pagehead"><div class="grow"><h1>${id === 'new' ? 'New recipe' : esc(R.name)}</h1><p>${id === 'new' ? 'Press Save once it has a name. After that it saves by itself.' : 'Changes save by themselves.'}</p></div></div>
      ${showFile ? `<div class="viewer"><div class="doc-view" id="docv"><div class="spinner"></div></div><div>${editor}</div></div>` : editor}`);

    if (showFile) { const f = byId(S.files, showFile); if (f) showDoc(f, $('#docv')); }

    const persist = async () => {
      if (!R.name.trim()) throw new Error('Give the recipe a name first.');
      const row = { name: R.name.trim(), meal_types: R.meal_types, tags: R.tags, serves: num(R.serves) || 1, prep_mins: num(R.prep_mins), cook_mins: num(R.cook_mins), photo_url: R.photo_url || null, ingredients: R.ingredients.filter(i => i.name && i.name.trim()).map(i => Object.assign({}, i, { qty: num(i.qty) })), method: R.method, kcal: num(R.kcal), protein: num(R.protein), carbs: num(R.carbs), fat: num(R.fat), macros_from: R.macros_from || 'typed', notes: R.notes || null };
      if (!R.id) {
        const r = await DB.insert('recipes', row); R.id = r.id; S.recipes.unshift(r);
        if (R._file) { await DB.update('files', R._file, { recipe_id: r.id }); const f = byId(S.files, R._file); if (f) f.recipe_id = r.id; }
      } else { const r = await DB.update('recipes', R.id, row); const i = S.recipes.findIndex(x => x.id === R.id); if (i >= 0) S.recipes[i] = r; }
    };
    const saver = makeSaver(persist);
    const auto = () => { if (R.id) saver(); };

    $('#rn').oninput = e => { R.name = e.target.value; auto(); };
    $('#rsv').oninput = e => { R.serves = e.target.value; $('#svx').textContent = e.target.value || '1'; auto(); };
    $('#rpm').oninput = e => { R.prep_mins = e.target.value; auto(); };
    $('#rcm').oninput = e => { R.cook_mins = e.target.value; auto(); };
    const toggles = (sel, key) => $(sel).onclick = e => { const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v; R[key] = (R[key] || []).includes(v) ? R[key].filter(x => x !== v) : (R[key] || []).concat(v); b.classList.toggle('on'); auto(); };
    toggles('#rmt', 'meal_types'); toggles('#rtg', 'tags');
    $$('[data-m]').forEach(i => i.oninput = () => { R[i.dataset.m] = num(i.value); R.macros_from = 'typed'; $('#msrc').textContent = 'Typed in.'; auto(); });
    $('#rmeth').oninput = e => { R.method = e.target.value.split('\n').map(s => s.trim()).filter(Boolean); auto(); };
    $('#rnotes').oninput = e => { R.notes = e.target.value; auto(); };

    // photo
    const pickPhoto = () => $('#pf').click();
    $('#pd').onclick = pickPhoto; if ($('#pchg')) $('#pchg').onclick = pickPhoto;
    if ($('#prm')) $('#prm').onclick = () => { R.photo_url = null; auto(); rerenderPhoto(); };
    const handlePhoto = async file => {
      if (!file || !/^image\//.test(file.type || 'image/')) return toast('That is not a photo.', { err: true });
      $('#pd').innerHTML = '<div class="spinner" style="margin:0"></div><span class="muted small">Uploading…</span>';
      try {
        const blob = await compressImage(file, 1400, 0.82);
        R.photo_url = await DB.uploadPhoto(blob, file.name.replace(/\.[^.]+$/, '') + '.jpg');
        if (R.id) saver(); toast('Photo added.'); rerenderPhoto();
      } catch (e) { toast('Photo did not upload: ' + DB.friendly(e), { err: true }); rerenderPhoto(); }
    };
    function rerenderPhoto() {
      $('#pd').innerHTML = R.photo_url ? `<img src="${esc(R.photo_url)}" alt="">` : '<b>Add a photo</b><span class="muted small">Tap to choose, or drag a photo here</span>';
    }
    $('#pf').onchange = e => handlePhoto(e.target.files[0]);
    $('#pd').addEventListener('dragover', e => { e.preventDefault(); $('#pd').classList.add('over'); });
    $('#pd').addEventListener('dragleave', () => $('#pd').classList.remove('over'));
    $('#pd').addEventListener('drop', e => { e.preventDefault(); $('#pd').classList.remove('over'); handlePhoto(e.dataTransfer.files[0]); });

    // ingredients
    const foodHint = ing => {
      if (!ing.name) return '';
      const f = ing.food_id ? byId(S.foods, ing.food_id) : C.matchFood(ing.name, S.foods);
      if (!f) return `<div class="fm">Not in your food list, so macros are not added up for this one.</div>`;
      const g = C.ingredientGrams(ing, f);
      return `<div class="fm ok">Matched: ${esc(f.name)}${g != null ? ` · ${Math.round(f.kcal * g / 100)} kcal, P ${Math.round(f.protein * g / 10) / 10}` : ' · add an amount in grams to count it'}</div>`;
    };
    function drawIngs() {
      $('#ings').innerHTML = R.ingredients.map((g, i) => `<div><div class="ing">
        <input data-i="${i}" data-f="name" value="${esc(g.name)}" placeholder="e.g. Chicken breast, raw" list="foodlist">
        <input data-i="${i}" data-f="qty" inputmode="decimal" value="${esc(g.qty == null ? '' : g.qty)}" placeholder="150">
        <select data-i="${i}" data-f="unit">${UNITS.concat(g.unit && !UNITS.includes(g.unit) ? [g.unit] : []).map(u => `<option ${u === (g.unit || 'g') ? 'selected' : ''}>${u}</option>`).join('')}</select>
        <input class="note" data-i="${i}" data-f="note" value="${esc(g.note || '')}" placeholder="optional">
        <button class="iconbtn" data-irm="${i}" title="Remove">✕</button></div><div data-hint="${i}">${foodHint(g)}</div></div>`).join('') + `<datalist id="foodlist">${S.foods.map(f => `<option value="${esc(f.name)}">`).join('')}</datalist>`;
      $$('#ings [data-f]').forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
        const g = R.ingredients[+el.dataset.i]; g[el.dataset.f] = el.value; if (el.dataset.f === 'name') delete g.food_id;
        $(`[data-hint="${el.dataset.i}"]`).innerHTML = foodHint(g); auto();
      }));
      $$('[data-irm]').forEach(b => b.onclick = () => { const i = +b.dataset.irm; const gone = R.ingredients.splice(i, 1)[0]; if (!R.ingredients.length) R.ingredients.push({ name: '', qty: '', unit: 'g', note: '' }); drawIngs(); auto(); toast('Ingredient removed.', { undo: async () => { R.ingredients.splice(i, 0, gone); drawIngs(); auto(); } }); });
    }
    drawIngs();
    $('#iadd').onclick = () => { R.ingredients.push({ name: '', qty: '', unit: 'g', note: '' }); drawIngs(); $$('#ings [data-f=name]').pop().focus(); };
    $('#ipaste').onclick = () => {
      const m = modal('Paste a list of ingredients', `<p class="muted small">One per line, like <b>Chicken breast 150g</b> or <b>2 eggs</b>. They get added to the bottom.</p><textarea id="ipt" style="min-height:200px;margin-top:10px"></textarea><div class="row end" style="margin-top:12px"><button class="btn" id="ipgo">Add them</button></div>`);
      $('#ipgo', m.el).onclick = () => {
        const lines = $('#ipt', m.el).value.split('\n').map(s => s.trim()).filter(Boolean);
        R.ingredients = R.ingredients.filter(i => i.name).concat(lines.map(parseIngredient)); m.close(); drawIngs(); auto();
      };
    };
    $('#mcalc').onclick = () => {
      const res = C.recipeFromIngredients(R, S.foods);
      if (res.unmatched.length === R.ingredients.filter(i => i.name).length) return toast('None of these ingredients are in your food list yet. Add them on the Foods page, or type the macros in.', { err: true });
      C.MACROS.forEach(k => { R[k] = res.perServe[k]; });
      $$('[data-m]').forEach(i => { i.value = R[i.dataset.m]; });
      R.macros_from = 'ingredients'; $('#msrc').textContent = 'Worked out from the ingredients.';
      $('#mwarn').innerHTML = res.unmatched.length ? `<div class="warn">Not counted (not in your food list or no amount): ${esc(res.unmatched.join(', '))}. Add them on the Foods page or adjust the numbers by hand.</div>` : '';
      auto();
    };

    // files
    function drawRecipeFiles() {
      const fs = attached();
      $('#rfiles').innerHTML = fs.length ? `<div class="list">${fs.map(f => `<div class="li" data-fid="${f.id}"><div class="main"><b>${esc(f.name)}</b><span>${fmtDate(f.created_at)}</span></div><span class="arrow">›</span></div>`).join('')}</div>` : '<p class="muted small">No files attached.</p>';
      $$('#rfiles [data-fid]').forEach(el => el.onclick = () => openFile(byId(S.files, el.dataset.fid)));
    }
    drawRecipeFiles();
    $('#rattach').onclick = () => { if (!R.id) return toast('Save the recipe first, then attach files.', { err: true }); $('#raf').click(); };
    $('#raf').onchange = async e => { await uploadFiles(Array.from(e.target.files), { recipe_id: R.id }); drawRecipeFiles(); };

    $('#rsave').onclick = async () => {
      try { saveState('saving'); await saver.now(); await persist(); saveState('saved'); } catch (e) { saveState('error', e.message); return toast(e.message, { err: true }); }
      if (id === 'new') { toast('Recipe saved.'); history.replaceState(null, '', '#/recipe/' + R.id); pageRecipe(R.id, new URLSearchParams(R._file ? 'file=' + R._file : '')); }
      else toast('Saved.');
    };
    if (id !== 'new') {
      $('#rdel').onclick = async () => {
        const used = S.plans.filter(p => (p.days || []).some(d => (d.meals || []).some(s => s.recipe_id === R.id)));
        if (await confirmBox('Delete ' + R.name + '?', used.length ? `It is used in ${used.length} plan${used.length > 1 ? 's' : ''} (${used.slice(0, 3).map(p => p.name).join(', ')}). Those meals will show as deleted. You can undo straight after.` : 'You can undo straight after.', 'Delete'))
          softDelete('recipes', R, R.name, restored => restored ? go('#/recipe/' + R.id) : go('#/recipes'));
      };
      $('#rdup').onclick = async () => {
        const copy = clone(R); ['id', 'created_at', 'updated_at', 'created_by', 'source_key', 'deleted_at', '_file'].forEach(k => delete copy[k]); copy.name += ' copy';
        try { const r = await guard('Could not duplicate', () => DB.insert('recipes', copy)); S.recipes.unshift(r); go('#/recipe/' + r.id); toast('Duplicated. You are now editing the copy.'); } catch (e) { /* shown */ }
      };
    }
  }

  function parseIngredient(line) {
    let s = line.replace(/^[-•*\d]+[.)]\s+/, '').trim();
    const m = s.match(/(?:^|\s)(\d+\/\d+|\d+(?:\.\d+)?|½|¼|¾)\s*(kg|g|ml|tbsp|tsp|cups?|cloves?|slices?|packets?|cans?|scoops?|rashers?)?(?=\s|$|,)/i);
    if (!m) return { name: s, qty: '', unit: 'g', note: '' };
    let q = m[1].replace('½', '0.5').replace('¼', '0.25').replace('¾', '0.75');
    if (q.includes('/')) { const [a, b] = q.split('/'); q = +a / +b; }
    const unit = (m[2] || 'each').toLowerCase().replace(/s$/, '').replace(/^clove$/, 'clove');
    const rest = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim().replace(/^,|,$/g, '').trim();
    const [name, ...note] = rest.split(',');
    return { name: name.trim().replace(/^./, c => c.toUpperCase()), qty: +q, unit: unit === 'kg' || unit === 'g' || unit === 'ml' ? unit : unit, note: note.join(',').trim() };
  }

  // ================= FILES =================
  const urlCache = {};
  async function fileUrl(f) { if (!urlCache[f.path]) urlCache[f.path] = await DB.fileUrl(f.path); return urlCache[f.path]; }
  async function uploadFiles(files, extra) {
    let ok = 0;
    for (const file of files) {
      try {
        saveState('saving');
        const body = /^image\//.test(file.type) && file.size > 2.5e6 ? await compressImage(file, 2000, 0.85) : file;
        const path = await DB.uploadFile(body instanceof File ? body : new File([body], file.name, { type: 'image/jpeg' }));
        const row = await DB.insert('files', Object.assign({ name: file.name, path, mime: file.type || null, size_bytes: file.size }, extra || {}));
        S.files.unshift(row); ok++;
      } catch (e) { saveState('error', e.message); toast(`${file.name} did not upload: ${DB.friendly(e)}`, { err: true }); }
    }
    if (ok) { saveState('saved'); toast(`${ok} file${ok > 1 ? 's' : ''} uploaded.`); }
  }
  function pageFiles() {
    shell('files', `
      <div class="pagehead"><div class="grow"><h1>Files</h1><p>Drop in MyFitnessPal screenshots, PDFs and old plans. Open one and press <b>Make a recipe from this</b> to type it up with the file right next to the form.</p></div></div>
      <label class="upload-zone" id="uz"><b>Upload files</b><span class="muted">Tap to choose, or drag files here. Photos, screenshots and PDFs. Lots at once is fine.</span><input type="file" id="uf" multiple accept="image/*,application/pdf" class="hide"></label>
      <div class="row" style="margin:18px 0 12px"><input class="search" id="fs" type="search" placeholder="Search files"><div class="filter" id="ff"><button class="on" data-f="">All</button><button data-f="todo">Not typed up yet</button><button data-f="done">Linked to a recipe</button></div></div>
      <div id="fg"></div>`);
    let flt = '';
    const draw = () => {
      const s = $('#fs').value.toLowerCase();
      const rows = S.files.filter(f => (!s || (f.name + ' ' + (f.notes || '')).toLowerCase().includes(s)) && (!flt || (flt === 'todo' ? !f.recipe_id : !!f.recipe_id)));
      $('#fg').innerHTML = rows.length ? `<div class="fgrid">${rows.map(f => { const r = f.recipe_id && recipeById(f.recipe_id); return `<div class="fcard"><div class="fp" data-open="${f.id}">${/^image\//.test(f.mime || '') ? `<img data-thumb="${f.id}" alt="">` : '<span class="doc">PDF</span>'}</div><div class="fb"><b>${esc(f.name)}</b><span class="muted small">${fmtDate(f.created_at)}${r ? ' · ' + esc(r.name) : ''}</span><div class="row"><button class="btn sm" data-open="${f.id}">Open</button>${r ? '' : `<a class="btn sm ghost" href="#/recipe/new?file=${f.id}">Make a recipe</a>`}</div></div></div>`; }).join('')}</div>` : `<div class="empty">${S.files.length ? 'No files match.' : 'No files yet. Upload your first ones above.'}</div>`;
      $$('[data-open]').forEach(el => el.onclick = () => openFile(byId(S.files, el.dataset.open), draw));
      $$('[data-thumb]').forEach(async img => { const f = byId(S.files, img.dataset.thumb); try { img.src = await fileUrl(f); } catch (e) { /* leave blank */ } });
    };
    $('#fs').oninput = draw;
    $$('#ff button').forEach(b => b.onclick = () => { flt = b.dataset.f; $$('#ff button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
    $('#uf').onchange = async e => { await uploadFiles(Array.from(e.target.files)); e.target.value = ''; draw(); };
    const uz = $('#uz');
    uz.addEventListener('dragover', e => { e.preventDefault(); uz.classList.add('over'); });
    uz.addEventListener('dragleave', () => uz.classList.remove('over'));
    uz.addEventListener('drop', async e => { e.preventDefault(); uz.classList.remove('over'); await uploadFiles(Array.from(e.dataTransfer.files)); draw(); });
    draw();
  }
  async function showDoc(f, el) {
    try {
      const u = await fileUrl(f);
      el.innerHTML = /^image\//.test(f.mime || '') ? `<img src="${esc(u)}" alt="">` : `<iframe src="${esc(u)}" title="${esc(f.name)}"></iframe>`;
    } catch (e) { el.innerHTML = `<div class="empty">Could not open this file. ${esc(DB.friendly(e))}</div>`; }
  }
  function openFile(f, after) {
    if (!f) return;
    const r = f.recipe_id && recipeById(f.recipe_id);
    const m = modal(f.name, `<div class="doc-view" id="mdv" style="max-height:60vh;overflow:auto;border:1px solid var(--line)"><div class="spinner"></div></div>
      <label class="field" style="margin-top:12px"><span>Notes</span><input id="fn" value="${esc(f.notes || '')}" placeholder="e.g. Phase 1 week 3, from MyFitnessPal"></label>
      <label class="field" style="margin-top:10px"><span>Linked recipe</span><select id="fr"><option value="">None</option>${S.recipes.slice().sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${x.id}" ${x.id === f.recipe_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <div class="row" style="margin-top:16px">${r ? `<a class="btn" href="#/recipe/${r.id}?file=${f.id}">Open the recipe</a>` : `<a class="btn" href="#/recipe/new?file=${f.id}">Make a recipe from this</a>`}<button class="btn ghost" id="fo">Open full size</button><span class="grow"></span><button class="btn danger sm" id="fd">Delete file</button></div>`, { wide: true });
    showDoc(f, $('#mdv', m.el));
    $$('a.btn', m.el).forEach(a => a.addEventListener('click', () => m.close()));
    const sv = makeSaver(async () => { const row = await DB.update('files', f.id, { notes: $('#fn', m.el).value || null, recipe_id: $('#fr', m.el).value || null }); Object.assign(f, row); if (after) after(); });
    $('#fn', m.el).oninput = sv; $('#fr', m.el).onchange = sv;
    $('#fo', m.el).onclick = async () => window.open(await fileUrl(f), '_blank');
    $('#fd', m.el).onclick = async () => { m.close(); softDelete('files', f, 'File', () => { if (after) after(); else route(); }); };
  }

  // ================= FOODS =================
  function pageFoods() {
    shell('foods', `
      <div class="pagehead"><div class="grow"><h1>Foods</h1><p>Your food list, macros per 100 g (or 100 ml). Recipes use it to add up their macros. Starter values are approximate, so check labels for brands you use a lot. Copy numbers straight from MyFitnessPal or the packet.</p></div><button class="btn big" id="fadd">✚ Add a food</button></div>
      <input class="search" id="fs" type="search" placeholder="Search foods" style="margin-bottom:14px">
      <div class="tblwrap"><table class="tbl"><thead><tr><th>Photo</th><th>Food</th><th>kcal</th><th>Protein</th><th>Carbs</th><th>Fat</th><th title="Weight of one, for eggs, bananas and so on">1 item (g)</th><th></th></tr></thead><tbody id="ft"></tbody></table></div>`);
    const savers = {};
    const draw = () => {
      const s = $('#fs').value.toLowerCase();
      const rows = S.foods.filter(f => !s || f.name.toLowerCase().includes(s)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 300);
      $('#ft').innerHTML = rows.map(f => `<tr data-id="${f.id}"><td><button class="fph" data-ph="${f.id}" title="${f.photo_url ? 'Change photo' : 'Add a photo'}">${f.photo_url ? `<img src="${esc(f.photo_url)}" alt="" loading="lazy">` : '＋'}</button></td><td><input data-k="name" value="${esc(f.name)}" style="min-width:220px"></td>${['kcal', 'protein', 'carbs', 'fat', 'each_grams'].map(k => `<td class="n"><input data-k="${k}" inputmode="decimal" value="${esc(f[k] == null ? '' : f[k])}"></td>`).join('')}<td><button class="iconbtn" data-del="${f.id}" title="Delete">✕</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">No foods match.</td></tr>';
      $$('[data-ph]').forEach(b => b.onclick = () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
        inp.onchange = async () => { const file = inp.files[0], f = byId(S.foods, b.dataset.ph); if (!file) return; b.innerHTML = '…';
          try { const url = await DB.uploadPhoto(await compressImage(file, 800, 0.82), f.name + '.jpg'); await DB.update('foods', f.id, { photo_url: url }); f.photo_url = url;
            const sr = S.recipes.find(x => x.source_key === 'single:' + f.id); if (sr) { await DB.update('recipes', sr.id, { photo_url: url }); sr.photo_url = url; }
            toast('Photo added.'); } catch (e) { toast('Photo did not upload: ' + DB.friendly(e), { err: true }); }
          draw(); };
        inp.click(); });
      $$('#ft input').forEach(i => i.oninput = () => {
        const id = i.closest('tr').dataset.id, f = byId(S.foods, id);
        f[i.dataset.k] = i.dataset.k === 'name' ? i.value : num(i.value);
        savers[id] = savers[id] || makeSaver(async () => { const x = byId(S.foods, id); if (!x.name.trim()) throw new Error('A food needs a name.'); await DB.update('foods', id, { name: x.name.trim(), kcal: x.kcal || 0, protein: x.protein || 0, carbs: x.carbs || 0, fat: x.fat || 0, each_grams: x.each_grams }); });
        savers[id]();
      });
      $$('[data-del]').forEach(b => b.onclick = () => softDelete('foods', byId(S.foods, b.dataset.del), 'Food', draw));
    };
    $('#fs').oninput = draw;
    $('#fadd').onclick = async () => {
      try { const row = await guard('Could not add', () => DB.insert('foods', { name: 'New food', kcal: 0, protein: 0, carbs: 0, fat: 0 })); S.foods.unshift(row); $('#fs').value = 'New food'; draw(); const i = $('#ft input[data-k=name]'); if (i) { i.focus(); i.select(); } } catch (e) { /* shown */ }
    };
    draw();
  }

  // ================= IMPORT =================
  const CSV_COLS = ['Name', 'Meal type', 'Tags', 'Serves', 'Calories', 'Protein', 'Carbs', 'Fat', 'Ingredients', 'Method', 'Photo link', 'Notes'];
  function parseCSV(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim()));
  }
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the spreadsheet reader. Save the file as CSV and try again.')); document.head.appendChild(s); }); }
  async function readSheet(file) {
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCSV(await file.text());
    if (!window.XLSX) await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }).map(r => r.map(c => String(c)));
  }
  function rowsToRecipes(rows) {
    const head = rows[0].map(h => h.trim().toLowerCase());
    const col = name => head.findIndex(h => h === name.toLowerCase() || h.startsWith(name.toLowerCase().split(' ')[0]));
    const ix = Object.fromEntries(CSV_COLS.map(c => [c, col(c)]));
    if (ix.Name < 0) throw new Error('The first row needs a Name column. Download the template to see the layout.');
    const get = (r, c) => ix[c] >= 0 ? String(r[ix[c]] || '').trim() : '';
    return rows.slice(1).map(r => {
      const types = get(r, 'Meal type').split(/[,;/]/).map(s => s.trim()).filter(Boolean).map(s => MEAL_TYPES.find(t => t.toLowerCase() === s.toLowerCase()) || s);
      return {
        name: get(r, 'Name'), meal_types: types, tags: get(r, 'Tags').split(/[,;]/).map(s => s.trim().toLowerCase()).filter(Boolean),
        serves: num(get(r, 'Serves')) || 1, kcal: num(get(r, 'Calories')), protein: num(get(r, 'Protein')), carbs: num(get(r, 'Carbs')), fat: num(get(r, 'Fat')),
        ingredients: get(r, 'Ingredients').split(/\n|;/).map(s => s.trim()).filter(Boolean).map(parseIngredient),
        method: get(r, 'Method').split(/\n|\|/).map(s => s.trim()).filter(Boolean), photo_url: get(r, 'Photo link') || null, notes: get(r, 'Notes') || null, source: 'Spreadsheet import', macros_from: 'typed',
      };
    }).filter(r => r.name);
  }
  function pageImport() {
    const practice = DB.mode === 'practice';
    shell('recipes', `<a class="back" href="#/recipes">Recipes</a>
      <div class="pagehead"><div class="grow"><h1>Import</h1><p>Bring your existing recipes in.</p></div></div>
      <div class="card" id="starter"><h3>Your starter library</h3><p class="muted">Your 16 week female plan (75 meals with ingredients, grams, macros and method, plus the whole plan as a template), the Meal Matrix recipes, breakfasts and snacks, and a starter food list.</p><div class="row" style="margin-top:12px"><button class="btn" id="seedgo">Load the starter library</button><span class="muted small" id="seedmsg"></span></div></div>
      <div class="card"><h3>Import recipes from a spreadsheet</h3>
        <p class="muted">Excel or CSV. One recipe per row. Ingredients go in one cell separated by semicolons, like <b>Chicken breast 150g; Rice 100g; 2 eggs</b>. Method steps separated by a new line or a | sign.</p>
        <div class="row" style="margin-top:12px"><button class="btn ghost" id="tpl">Download the template</button><label class="btn">Choose a spreadsheet<input type="file" id="xf" accept=".csv,.xlsx,.xls,text/csv" class="hide"></label></div>
        <div id="xprev" style="margin-top:16px"></div></div>
      <div class="card"><h3>Screenshots and PDFs</h3><p class="muted">MyFitnessPal screenshots and PDF plans go in Files. Open one and press Make a recipe from this, and you can type it up with the screenshot beside the form.</p><a class="btn ghost" href="#/files" style="margin-top:12px">Go to Files</a></div>`);
    $('#seedgo').onclick = async () => {
      $('#seedgo').disabled = true; $('#seedmsg').textContent = 'Loading…';
      try {
        const res = await fetch('seed.json', { cache: 'no-store' });
        if (!res.ok) throw new Error(practice ? 'The starter file is not on this site.' : 'The starter library is loaded by Josh with the setup file. Ask him to run it.');
        const seed = await res.json();
        const n = await importSeed(seed);
        $('#seedmsg').textContent = `Added ${n.recipes} recipes, ${n.foods} foods and ${n.templates} template.`; toast('Starter library loaded.');
      } catch (e) { $('#seedmsg').textContent = DB.friendly(e); $('#seedgo').disabled = false; }
    };
    $('#tpl').onclick = () => {
      const ex = ['Chicken Burrito Bowl', 'Lunch; Dinner', 'high protein', '1', '520', '45', '55', '12', 'Chicken breast 150g; Microwave rice 125g; Black beans 60g; Corn 40g; Salsa 2 tbsp', 'Cook the chicken | Heat the rice | Build the bowl', '', ''];
      const csv = [CSV_COLS, ex].map(r => r.map(c => /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'RTB recipe import template.csv'; a.click();
    };
    $('#xf').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const recs = rowsToRecipes(await readSheet(f));
        const dup = new Set(S.recipes.map(r => r.name.toLowerCase()));
        $('#xprev').innerHTML = `<p><b>${recs.length} recipes found.</b> ${recs.filter(r => dup.has(r.name.toLowerCase())).length ? 'Ones already in your library are skipped.' : ''}</p>
          <div class="tblwrap" style="margin-top:10px;max-height:360px;overflow:auto"><table class="tbl"><thead><tr><th>Name</th><th>Meal</th><th>kcal</th><th>P</th><th>C</th><th>F</th><th>Ingredients</th><th>Steps</th></tr></thead><tbody>${recs.map(r => `<tr style="${dup.has(r.name.toLowerCase()) ? 'opacity:.4' : ''}"><td>${esc(r.name)}</td><td>${esc(r.meal_types.join(', '))}</td><td>${r0(r.kcal)}</td><td>${r0(r.protein)}</td><td>${r0(r.carbs)}</td><td>${r0(r.fat)}</td><td>${r.ingredients.length}</td><td>${r.method.length}</td></tr>`).join('')}</tbody></table></div>
          <div class="row" style="margin-top:12px"><button class="btn big" id="xgo">Import ${recs.filter(r => !dup.has(r.name.toLowerCase())).length} recipes</button></div>`;
        $('#xgo').onclick = async () => {
          const todo = recs.filter(r => !dup.has(r.name.toLowerCase()));
          try { const rows = await guard('Import failed', () => DB.insertMany('recipes', todo)); S.recipes = rows.concat(S.recipes); toast(`${rows.length} recipes imported.`); go('#/recipes'); } catch (e2) { /* shown */ }
        };
      } catch (err) { $('#xprev').innerHTML = `<div class="warn">${esc(err.message)}</div>`; }
      e.target.value = '';
    };
  }
  async function importSeed(seed) {
    const out = { recipes: 0, foods: 0, templates: 0 };
    const fk = await DB.existingKeys('foods');
    const foods = seed.foods.filter(f => !fk.has(f.source_key));
    for (let i = 0; i < foods.length; i += 200) out.foods += (await DB.insertMany('foods', foods.slice(i, i + 200))).length;
    const rk = await DB.existingKeys('recipes');
    const recs = seed.recipes.filter(r => !rk.has(r.source_key));
    for (let i = 0; i < recs.length; i += 100) { const rows = await DB.insertMany('recipes', recs.slice(i, i + 100)); rows.forEach(r => rk.set(r.source_key, r.id)); out.recipes += rows.length; }
    const pk = await DB.existingKeys('plans');
    for (const t of seed.templates || []) {
      if (pk.has(t.source_key)) continue;
      const p = clone(t); p.days.forEach(d => d.meals.forEach(s => { s.recipe_id = rk.get(s.recipe_key) || null; delete s.recipe_key; s.locked = false; }));
      await DB.insert('plans', C.normalisePlan(p)); out.templates++;
    }
    await loadAll();
    return out;
  }

  start();
})();
