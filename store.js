/* RTB Nutrition: data layer. Supabase in real use, browser storage in practice mode (?practice=1). */
(function (root) {
  'use strict';
  const SUPABASE_URL = 'https://lilmmmxgoprrvsnrzppb.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxpbG1tbXhnb3BycnZzbnJ6cHBiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkxMzQ1NzUsImV4cCI6MjA5NDcxMDU3NX0.nXlG6oZbqCX-c-h-94mlg0LtbPinxmDh2PcSXsevU_w';
  const T = { foods: 'nutrition_foods', recipes: 'nutrition_lib_recipes', clients: 'nutrition_clients', consults: 'nutrition_consults', plans: 'nutrition_plans', files: 'nutrition_lib_files' };
  const PHOTO_BUCKET = 'nutrition-photos', FILE_BUCKET = 'nutrition-files';

  const params = new URLSearchParams(location.search);
  if (params.get('practice') === '1') sessionStorage.setItem('rtbn-practice', '1');
  if (params.get('practice') === '0') sessionStorage.removeItem('rtbn-practice');
  const practice = sessionStorage.getItem('rtbn-practice') === '1';

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const now = () => new Date().toISOString();
  const token = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 32); };

  function friendly(err) {
    const m = (err && (err.message || err.error_description || err.msg)) || String(err);
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No internet connection. Check your wifi and try again.';
    if (/relation .* does not exist|schema cache|Could not find the table/i.test(m)) return 'The nutrition tables are not set up yet. Josh needs to run the setup SQL once.';
    if (/row-level security|permission denied|not allowed/i.test(m)) return 'Your login is not allowed to change this. It needs the coach role.';
    if (/JWT|expired/i.test(m)) return 'Your login has expired. Please log in again.';
    return m;
  }
  function check(res) { if (res.error) { const e = new Error(friendly(res.error)); e.raw = res.error; throw e; } return res.data; }

  // ---------- Supabase ----------
  function supabaseStore() {
    const sb = root.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { storageKey: 'rtb-nutrition-coach' } });
    return {
      mode: 'live', sb,
      async user() { const { data } = await sb.auth.getSession(); return data.session ? data.session.user : null; },
      async signIn(email, password) { check(await sb.auth.signInWithPassword({ email, password })); },
      async signOut() { await sb.auth.signOut(); },
      async resetPassword(email) { check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
      async updatePassword(pw) { check(await sb.auth.updateUser({ password: pw })); },
      onAuth(cb) { sb.auth.onAuthStateChange((ev, s) => cb(ev, s)); },
      async profile(uid) { return check(await sb.from('profiles').select('full_name, role').eq('id', uid).maybeSingle()); },
      async list(t) {
        let all = [], from = 0;
        for (;;) {
          const rows = check(await sb.from(T[t]).select('*').is('deleted_at', null).order('created_at', { ascending: false }).range(from, from + 999));
          all = all.concat(rows); if (rows.length < 1000) break; from += 1000;
        }
        return all;
      },
      async insert(t, row) { return check(await sb.from(T[t]).insert(row).select().single()); },
      async insertMany(t, rows) { if (!rows.length) return []; return check(await sb.from(T[t]).insert(rows).select()); },
      async update(t, id, patch) { return check(await sb.from(T[t]).update(patch).eq('id', id).select().single()); },
      async remove(t, id) { return this.update(t, id, { deleted_at: now() }); },
      async restore(t, id) { return this.update(t, id, { deleted_at: null }); },
      async existingKeys(t) { const rows = check(await sb.from(T[t]).select('id, source_key').not('source_key', 'is', null)); return new Map(rows.map(r => [r.source_key, r.id])); },
      async uploadPhoto(blob, name) {
        const path = `recipes/${Date.now()}-${uuid().slice(0, 8)}-${(name || 'photo').replace(/[^a-z0-9.]+/gi, '-').toLowerCase()}`;
        check(await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false }));
        return sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
      },
      async uploadFile(file) {
        const path = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${uuid().slice(0, 8)}-${file.name.replace(/[^a-z0-9.]+/gi, '-').toLowerCase()}`;
        check(await sb.storage.from(FILE_BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false }));
        return path;
      },
      async fileUrl(path) { return check(await sb.storage.from(FILE_BUCKET).createSignedUrl(path, 3600)).signedUrl; },
      async sharedPlan(tok) { return check(await sb.rpc('nutrition_shared_plan', { p_token: tok })); },
      newToken: token,
    };
  }

  // ---------- practice mode (this browser only) ----------
  function localStore() {
    const KEY = 'rtbn-practice-db';
    let db; try { db = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { db = {}; }
    Object.keys(T).forEach(t => { db[t] = db[t] || []; });
    db.blobs = db.blobs || {};
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { throw new Error('This browser is full. Practice mode can only hold a few photos.'); } };
    const clone = o => JSON.parse(JSON.stringify(o));
    const toData = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
    const delay = () => new Promise(r => setTimeout(r, 60));
    return {
      mode: 'practice',
      async user() { return { id: '00000000-0000-0000-0000-000000000000', email: 'practice@rtbgym.com.au' }; },
      async signIn() {}, async signOut() { sessionStorage.removeItem('rtbn-practice'); }, async resetPassword() {}, async updatePassword() {}, onAuth() {},
      async profile() { return { full_name: 'Practice mode', role: 'coach' }; },
      async list(t) { await delay(); return clone(db[t].filter(r => !r.deleted_at)).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')); },
      async insert(t, row) { await delay(); const r = Object.assign({ id: uuid(), created_at: now(), updated_at: now(), deleted_at: null }, clone(row)); db[t].push(r); save(); return clone(r); },
      async insertMany(t, rows) { const out = []; let i = 0; for (const row of rows) { const r = Object.assign({ id: uuid(), created_at: new Date(Date.now() - (i++)).toISOString(), updated_at: now(), deleted_at: null }, clone(row)); db[t].push(r); out.push(clone(r)); } save(); return out; },
      async update(t, id, patch) { await delay(); const r = db[t].find(x => x.id === id); if (!r) throw new Error('Not found'); Object.assign(r, clone(patch), { updated_at: now() }); save(); return clone(r); },
      async remove(t, id) { return this.update(t, id, { deleted_at: now() }); },
      async restore(t, id) { return this.update(t, id, { deleted_at: null }); },
      async existingKeys(t) { return new Map(db[t].filter(r => r.source_key).map(r => [r.source_key, r.id])); },
      async uploadPhoto(blob) { const id = 'blob-' + uuid(); db.blobs[id] = await toData(blob); save(); return db.blobs[id]; },
      async uploadFile(file) { const id = 'file-' + uuid(); db.blobs[id] = await toData(file); save(); return id; },
      async fileUrl(path) { return db.blobs[path]; },
      async sharedPlan(tok) {
        const p = db.plans.find(x => x.share_token === tok && x.shared_at && !x.deleted_at); if (!p) return null;
        const c = db.clients.find(x => x.id === p.client_id);
        const ids = new Set(); (p.days || []).forEach(d => (d.meals || []).forEach(s => s.recipe_id && ids.add(s.recipe_id)));
        return { plan: clone(p), first_name: c ? c.full_name.split(' ')[0] : '', recipes: clone(db.recipes.filter(r => ids.has(r.id))) };
      },
      newToken: token,
      reset() { localStorage.removeItem(KEY); },
    };
  }

  root.Store = practice ? localStore() : supabaseStore();
  root.Store.friendly = friendly;
})(window);
