/* RTB Nutrition: maths shared by the dashboard and the member page. No DOM in here. */
(function (root) {
  'use strict';

  const ACTIVITY = [
    { key: 'sedentary', label: 'Mostly sitting', help: 'Desk job, under 5,000 steps a day', mult: 1.2 },
    { key: 'light', label: 'Lightly active', help: '5,000 to 8,000 steps a day', mult: 1.3 },
    { key: 'moderate', label: 'Active', help: '8,000 to 12,000 steps, or on their feet at work', mult: 1.4 },
    { key: 'very', label: 'Very active', help: 'Physical job or 12,000+ steps a day', mult: 1.55 },
  ];
  const PER_TRAINING_DAY = 0.03; // each weekly session adds about 3% of BMR on average across the week
  const GOALS = [
    { key: 'fat_loss', label: 'Lose fat', adjust: -20 },
    { key: 'maintain', label: 'Maintain', adjust: 0 },
    { key: 'muscle', label: 'Build muscle', adjust: 10 },
  ];
  const KCAL = { protein: 4, carbs: 4, fat: 9 };

  const num = v => (v === '' || v === null || v === undefined || isNaN(+v)) ? null : +v;
  const r10 = v => Math.round(v / 10) * 10;

  /** Mifflin St Jeor */
  function bmr(a) {
    const w = num(a.weight), h = num(a.height), age = num(a.age);
    if (!w || !h || !age) return null;
    return Math.round(10 * w + 6.25 * h - 5 * age + (a.sex === 'male' ? 5 : -161));
  }

  /**
   * Work out every number for a consult. `a` = answers, `o` = Liz's overrides (any can be blank).
   * Returns {bmr, mult, maintenance, adjust, target, proteinPerKg, protein, fatPct, fat, carbs, macroKcal, warnings, calc:{...}}
   */
  function numbers(a, o) {
    o = o || {};
    const out = { warnings: [], calc: {} };
    out.bmr = bmr(a);
    const act = ACTIVITY.find(x => x.key === a.activity) || ACTIVITY[0];
    const days = Math.max(0, Math.min(7, num(a.training_days) || 0));
    out.mult = +(act.mult + days * PER_TRAINING_DAY).toFixed(3);
    out.calc.maintenance = out.bmr ? r10(out.bmr * out.mult) : null;
    out.maintenance = num(o.maintenance) ?? out.calc.maintenance;

    const goal = GOALS.find(g => g.key === a.goal) || GOALS[0];
    out.adjust = num(o.adjust) ?? goal.adjust;
    out.calc.target = out.maintenance ? r10(out.maintenance * (1 + out.adjust / 100)) : null;
    out.target = num(o.target) ?? out.calc.target;

    const w = num(a.weight);
    out.proteinPerKg = num(o.proteinPerKg) ?? 2;
    out.calc.protein = w ? Math.round(w * out.proteinPerKg) : null;
    out.protein = num(o.protein) ?? out.calc.protein;

    out.fatPct = num(o.fatPct) ?? 25;
    out.calc.fat = out.target ? Math.round(out.target * out.fatPct / 100 / KCAL.fat) : null;
    out.fat = num(o.fat) ?? out.calc.fat;

    out.calc.carbs = (out.target && out.protein != null && out.fat != null)
      ? Math.max(0, Math.round((out.target - out.protein * 4 - out.fat * 9) / 4)) : null;
    out.carbs = num(o.carbs) ?? out.calc.carbs;

    out.macroKcal = (out.protein != null && out.fat != null && out.carbs != null)
      ? Math.round(out.protein * 4 + out.carbs * 4 + out.fat * 9) : null;

    if (w && out.protein != null && out.protein / w < 1.6) out.warnings.push(`Protein is under Liz's minimum of 1.6 g per kg (${Math.round(w * 1.6)} g for ${w} kg).`);
    if (w && out.fat != null && out.fat / w < 0.6) out.warnings.push(`Fat is under 0.6 g per kg (${Math.round(w * 0.6)} g). That is very low for hormones.`);
    if (out.target && out.bmr && out.target < out.bmr) out.warnings.push(`Target calories are below their BMR (${out.bmr}). Check this is what you want.`);
    if (out.target && out.macroKcal && Math.abs(out.macroKcal - out.target) > 50) out.warnings.push(`Protein, carbs and fat add up to ${out.macroKcal} kcal, not ${out.target}. Adjust one of them.`);
    return out;
  }

  // ---------- recipes and plans ----------
  const MACROS = ['kcal', 'protein', 'carbs', 'fat'];

  function slotMacros(recipe, servings) {
    const s = servings == null ? 1 : +servings;
    const m = {};
    MACROS.forEach(k => { m[k] = recipe && recipe[k] != null ? recipe[k] * s : null; });
    m.missing = !recipe || MACROS.some(k => recipe[k] == null);
    return m;
  }

  function dayTotals(day, recipeById) {
    const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, missing: false, count: 0 };
    (day.meals || []).forEach(s => {
      if (!s.recipe_id) return;
      const r = recipeById(s.recipe_id);
      if (!r) return;
      const m = slotMacros(r, s.servings);
      MACROS.forEach(k => { t[k] += m[k] || 0; });
      t.count++;
      if (m.missing) t.missing = true;
    });
    return t;
  }

  /** 'on' | 'under' | 'over' | 'none'. Calories within 5% (min 50 kcal), grams within 10% (min 5 g). */
  function status(value, target, key) {
    if (!target) return 'none';
    const tol = key === 'kcal' ? Math.max(50, target * 0.05) : Math.max(5, target * 0.1);
    if (value < target - tol) return 'under';
    if (value > target + tol) return 'over';
    return 'on';
  }

  /**
   * Find portion sizes (servings per meal) so the day hits the targets.
   * Projected gradient descent on weighted relative error. Locked meals keep their portion.
   * Portions stay between 0.5 and 2 and are rounded to 0.05.
   */
  function scaleDay(day, recipeById, targets, opts) {
    opts = Object.assign({ min: 0.5, max: 2, step: 0.05 }, opts || {});
    const W = { kcal: 30, protein: 8, carbs: 1, fat: 1 }; // calories first, then protein
    let keys = MACROS.filter(k => num(targets[k]));
    if (!keys.length) return { ok: false, reason: 'Set the daily targets first.' };
    const slots = (day.meals || []).filter(s => s.recipe_id && recipeById(s.recipe_id));
    const free = slots.filter(s => !s.locked);
    if (!free.length) return { ok: false, reason: 'Add some meals first (or unlock a portion).' };
    const M = s => { const r = recipeById(s.recipe_id); const o = {}; MACROS.forEach(k => { o[k] = r[k] == null ? null : +r[k]; }); return o; };
    const mac = new Map(slots.map(s => [s, M(s)]));
    // a macro that some meal is missing can't be balanced honestly, so leave it out
    keys = keys.filter(k => slots.every(s => mac.get(s)[k] != null));
    if (!keys.length) return { ok: false, reason: 'These meals are missing calories. Fill them in on the recipes first.' };
    let x = free.map(s => +s.servings || 1);
    const fixed = {}; keys.forEach(k => { fixed[k] = 0; });
    slots.filter(s => s.locked).forEach(s => keys.forEach(k => { fixed[k] += (mac.get(s)[k] || 0) * (+s.servings || 1); }));
    const loss = xs => {
      let L = 0;
      keys.forEach(k => {
        let v = fixed[k];
        free.forEach((s, i) => { v += (mac.get(s)[k] || 0) * xs[i]; });
        const e = (v - targets[k]) / targets[k];
        L += W[k] * e * e;
      });
      return L;
    };
    let lr = 0.05;
    for (let it = 0; it < 3000; it++) {
      const g = x.map(() => 0);
      keys.forEach(k => {
        let v = fixed[k];
        free.forEach((s, i) => { v += (mac.get(s)[k] || 0) * x[i]; });
        const e = (v - targets[k]) / targets[k];
        free.forEach((s, i) => { g[i] += 2 * W[k] * e * (mac.get(s)[k] || 0) / targets[k]; });
      });
      const nx = x.map((xi, i) => Math.min(opts.max, Math.max(opts.min, xi - lr * g[i])));
      if (loss(nx) <= loss(x)) { x = nx; lr *= 1.05; } else { lr *= 0.5; }
      if (lr < 1e-7) break;
    }
    x = x.map(v => Math.round(v / opts.step) * opts.step);
    free.forEach((s, i) => { s.servings = +x[i].toFixed(2); });
    return { ok: true, totals: dayTotals(day, recipeById) };
  }

  // ---------- amounts ----------
  const FRACTIONS = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
  function niceQty(q, unit) {
    if (q == null || isNaN(q)) return '';
    if (unit === 'g' || unit === 'ml') {
      const v = q < 20 ? Math.round(q) : Math.round(q / 5) * 5;
      return String(Math.max(v, q > 0 ? 1 : 0));
    }
    const v = Math.round(q * 4) / 4;
    const whole = Math.floor(v), frac = +(v - whole).toFixed(2);
    if (v === 0) return q > 0 ? '¼' : '0';
    return (whole ? String(whole) : '') + (FRACTIONS[frac] || (frac ? frac.toString().slice(1) : ''));
  }
  const UNIT_LABEL = { each: '', g: 'g', ml: 'ml', kg: 'kg' };
  function amountText(ing, factor) {
    if (ing.qty == null || ing.qty === '') return ing.note ? '' : '';
    const q = +ing.qty * (factor == null ? 1 : factor);
    const n = niceQty(q, ing.unit);
    const u = ing.unit || '';
    if (u === 'g' || u === 'ml' || u === 'kg') return n + u;
    if (!u || u === 'each') return n;
    const plural = q > 1 && !/s$/.test(u) && !['tsp', 'tbsp'].includes(u) ? u + 's' : u;
    return n + ' ' + plural;
  }

  /** portion factor for a slot: how many times the recipe's ingredient list to use */
  const factorFor = (recipe, servings) => (+servings || 1) / (+recipe.serves || 1);

  // ---------- shopping list ----------
  const AISLES = [
    ['Meat, chicken and fish', /chicken|beef|steak|mince|lamb|pork|bacon|ham\b|turkey|salmon|tuna|prawn|fish|brisket|fillet|rump|scotch|sashimi|kangaroo|veal|sausage|chorizo|shank/i],
    ['Dairy and eggs', /milk|yoghurt|yogurt|yopro|cheese|mozzarella|parmesan|feta|brie|butter|cream|egg|cottage|haloumi/i],
    ['Fruit and veg', /banana|apple|berr|strawberr|blueberr|raspberr|orange|mango|grape|avocado|avo\b|broccol|spinach|lettuce|iceberg|tomato|cucumber|capsicum|carrot|zucchini|mushroom|onion|garlic|bean sprouts|green beans|potato|pumpkin|corn|celery|cabbage|bok choy|kale|herb|basil|parsley|coriander|thyme|rosemary|lime|lemon|chilli|ginger|brussels|asparagus|pea\b|peas|rocket|salad|beetroot|sweet potato|fruit|veg/i],
    ['Bread, wraps and grains', /bread|sourdough|wrap|tortilla|muffin|bagel|pita|rice|pasta|spaghetti|noodle|oats|quinoa|couscous|cereal|granola|weet|crumpet|thins|rice cake|pizza base|lasagne/i],
    ['Fridge and freezer', /frozen|ice cream|paddle pop|hummus|dip|mousse|tofu/i],
  ];
  function aisleFor(name) {
    for (const [a, re] of AISLES) if (re.test(name)) return a;
    return 'Pantry and other';
  }
  const normName = s => (s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  /**
   * Shopping list for one week of a plan. Each day in the week repeats so the week covers 7 days.
   * Returns [{aisle, items:[{name, text, qty, unit}]}]
   */
  function shoppingList(plan, recipeById, week) {
    const dpw = Math.max(1, +plan.days_per_week || 1);
    const repeat = 7 / dpw;
    const map = new Map();
    (plan.days || []).filter(d => +d.week === +week).forEach(d => (d.meals || []).forEach(s => {
      const r = s.recipe_id && recipeById(s.recipe_id);
      if (!r) return;
      const f = factorFor(r, s.servings) * repeat;
      (r.ingredients || []).forEach(ing => {
        if (!ing.name) return;
        const unit = ing.qty == null || ing.qty === '' ? '' : (ing.unit || 'each');
        const k = normName(ing.name) + '|' + unit;
        const cur = map.get(k) || { name: ing.name, unit, qty: 0, asNeeded: false };
        if (unit) cur.qty += +ing.qty * f; else cur.asNeeded = true;
        map.set(k, cur);
      });
    }));
    const groups = {};
    [...map.values()].forEach(it => {
      it.text = it.unit ? amountText({ qty: it.qty, unit: it.unit }, 1) : 'as needed';
      const a = aisleFor(it.name);
      (groups[a] = groups[a] || []).push(it);
    });
    const order = AISLES.map(a => a[0]).concat('Pantry and other');
    return order.filter(a => groups[a]).map(a => ({ aisle: a, items: groups[a].sort((x, y) => x.name.localeCompare(y.name)) }));
  }

  // ---------- foods ----------
  /** grams for an ingredient, using the food's each weight when the unit is a count */
  const SPOON = { tsp: 5, tbsp: 15, cup: 250 };
  function ingredientGrams(ing, food) {
    const q = num(ing.qty);
    if (q == null) return null;
    const u = ing.unit || 'each';
    if (u === 'g' || u === 'ml') return q;
    if (u === 'kg') return q * 1000;
    if (num(ing.grams)) return q * ing.grams;
    if (SPOON[u]) return q * SPOON[u];
    if (food && num(food.each_grams)) return q * food.each_grams;
    return null;
  }
  function matchFood(name, foods) {
    const n = normName(name);
    if (!n) return null;
    let best = null, bestScore = 0;
    const words = n.split(' ').filter(w => w.length > 2);
    foods.forEach(f => {
      const fn = normName(f.name);
      if (fn === n) { best = f; bestScore = 999; return; }
      const fw = fn.split(' ').filter(w => w.length > 2);
      const hit = fw.filter(w => words.some(x => x === w || x.replace(/s$/, '') === w.replace(/s$/, ''))).length;
      const score = hit / Math.max(fw.length, 1) + hit * 0.01;
      if (hit && score > bestScore && score >= 0.5) { best = f; bestScore = score; }
    });
    return best;
  }
  /** Adds up a recipe from its ingredients. Returns {perServe:{kcal..}, unmatched:[names]} */
  function recipeFromIngredients(recipe, foods) {
    const tot = { kcal: 0, protein: 0, carbs: 0, fat: 0 }; const unmatched = [];
    (recipe.ingredients || []).forEach(ing => {
      if (!ing.name) return;
      const food = ing.food_id ? foods.find(f => f.id === ing.food_id) : matchFood(ing.name, foods);
      const g = ingredientGrams(ing, food);
      if (!food || g == null) { unmatched.push(ing.name); return; }
      MACROS.forEach(k => { tot[k] += (food[k] || 0) * g / 100; });
    });
    const s = +recipe.serves || 1;
    const per = {}; MACROS.forEach(k => { per[k] = Math.round(tot[k] / s * (k === 'kcal' ? 1 : 10)) / (k === 'kcal' ? 1 : 10); });
    return { perServe: per, unmatched };
  }

  // ---------- plans ----------
  const DEFAULT_MEALS = { 3: ['Breakfast', 'Lunch', 'Dinner'], 4: ['Breakfast', 'Lunch', 'Snack', 'Dinner'], 5: ['Breakfast', 'Snack', 'Lunch', 'Snack', 'Dinner'], 6: ['Breakfast', 'Snack', 'Lunch', 'Snack', 'Dinner', 'Dessert'], 7: ['Breakfast', 'Snack', 'Lunch', 'Snack', 'Dinner', 'Snack', 'Dessert'] };
  /** Make sure plan.days has every week/day and every day has meals_per_day slots. Keeps existing picks. */
  function normalisePlan(p) {
    p.weeks = Math.max(1, Math.min(16, +p.weeks || 1));
    p.days_per_week = Math.max(1, Math.min(7, +p.days_per_week || 1));
    p.meals_per_day = Math.max(1, Math.min(8, +p.meals_per_day || 5));
    let names = Array.isArray(p.meal_names) ? p.meal_names.slice() : [];
    const def = DEFAULT_MEALS[p.meals_per_day] || DEFAULT_MEALS[5];
    while (names.length < p.meals_per_day) names.push(def[names.length] || 'Snack');
    names = names.slice(0, p.meals_per_day);
    p.meal_names = names;
    const old = Array.isArray(p.days) ? p.days : [];
    const days = [];
    for (let w = 1; w <= p.weeks; w++) for (let d = 1; d <= p.days_per_week; d++) {
      const ex = old.find(x => +x.week === w && +x.day === d) || { week: w, day: d, label: '', meals: [] };
      // A day is a flat list. `extra` = another food in the meal above it. `own` = a meal added to this day only.
      const meals = []; let i = 0, keep = false;
      (ex.meals || []).forEach(m => {
        const e = { slot: '', recipe_id: m.recipe_id || null, servings: m.servings == null ? 1 : +m.servings, locked: !!m.locked };
        // `alts` = up to 2 swap options for the whole meal, each a list of foods. The member picks one in the portal.
        if (!m.extra && e.recipe_id && Array.isArray(m.alts)) {
          const alts = m.alts.map(a => ({ items: ((a && a.items) || []).filter(x => x && x.recipe_id).map(x => ({ recipe_id: x.recipe_id, servings: x.servings == null ? 1 : +x.servings })) })).filter(a => a.items.length).slice(0, 2);
          if (alts.length) e.alts = alts;
        }
        if (m.extra) { if (keep && e.recipe_id) { e.slot = meals[meals.length - 1].slot; e.extra = true; meals.push(e); } return; }
        if (m.own) { keep = true; e.slot = m.slot || 'Snack'; e.own = true; meals.push(e); return; }
        if (i < p.meals_per_day) { keep = true; e.slot = names[i++]; meals.push(e); } else keep = false;
      });
      while (i < p.meals_per_day) meals.push({ slot: names[i++], recipe_id: null, servings: 1, locked: false });
      days.push({ week: w, day: d, label: ex.label || '', meals });
    }
    p.days = days;
    p.targets = p.targets || {};
    return p;
  }

  // ---------- Liz's wave loading ----------
  // Week 1 sits at maintenance, calories drop by `drop` each week to week 8, week 9 goes back to
  // maintenance, then down again. Stored on the plan as targets.wave = {on, maintenance, drop, fat_pct, start}.
  function waveOf(p) { const w = p && p.targets && p.targets.wave; return w && w.on && num(w.maintenance) ? w : null; }
  function waveKcal(w, week) { return Math.max(0, Math.round(num(w.maintenance) - ((week - 1) % 8) * (num(w.drop) || 0))); }
  /** The daily targets for one week. Protein holds, fat stays the same share of calories, carbs take the rest. */
  function weekTargets(p, week) {
    const T = (p && p.targets) || {}; const w = waveOf(p);
    if (!w) return T;
    const kcal = waveKcal(w, week), protein = num(T.protein);
    const fat = Math.round(kcal * (num(w.fat_pct) ?? 25) / 100 / KCAL.fat);
    const carbs = protein == null ? null : Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    return { kcal, protein, carbs, fat };
  }

  const api = { waveOf, waveKcal, weekTargets, ACTIVITY, GOALS, PER_TRAINING_DAY, MACROS, bmr, numbers, slotMacros, dayTotals, status, scaleDay, niceQty, amountText, factorFor, shoppingList, aisleFor, ingredientGrams, matchFood, recipeFromIngredients, normalisePlan, DEFAULT_MEALS, normName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
