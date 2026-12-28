/**
 * catalog-defaults.js — Default family catalog and helpers.
 *
 * Pure module (no Firebase, no DOM) so it runs in the browser and in the
 * Node rules tests. All money is stored as integer cents in Firestore so
 * security rules can check exact arithmetic.
 *
 * Firestore shape (families/{fid}.catalog):
 *   { screen: { <id>: { label, costCents, minutes, image_url, order } },
 *     food:   { <id>: { label, category, costCents, image_url, order } },
 *     rewards:{ <id>: { label, deltaCents, order } },
 *     time_consequences:  { <id>: { label, delta_minutes?|set_minutes?|lock?, image_url, order } },
 *     money_consequences: { <id>: { label, deltaCents, image_url, order } } }
 */

export const CATALOG_VERSION = 2;

const R = (id, label, gb) => ({ id, label, delta_gb: gb });

export const DEFAULT_REWARDS = [
  R('math_correct', 'Math: Correct problem', 0.25),
  R('math_3row', 'Math: 3 correct in a row', 0.50),
  R('math_hard', 'Math: Hard problem', 1.00),
  R('lit_read1', 'Reading: 1 page aloud', 0.25),
  R('lit_read5', 'Reading: 5 pages', 1.00),
  R('spell_word', 'Spelling: 1 word correct', 0.25),
  R('write_sentence', 'Writing: 1 sentence', 0.50),
  R('academy_lesson_complete', 'Academy: Lesson complete', 5.00),
  R('academy_video_watched', 'Academy: Video watched', 2.00),
  R('academy_writing_page', 'Academy: Full writing page', 10.00),
  R('academy_read20', 'Academy: Read 20 minutes', 5.00),
  R('academy_teach_back', 'Academy: Teach it back', 10.00),
  R('academy_math_challenge', 'Academy: Math challenge', 3.00),
  R('academy_sports_goal', 'Academy: Sports goal achieved', 15.00),
  R('academy_project_milestone', 'Academy: Project milestone', 20.00),
  R('academy_help_sibling', 'Academy: Helped sibling', 5.00),
  R('academy_bonus_challenge', 'Academy: Bonus challenge', 8.00),
  R('academy_perfect_week', 'Academy: Perfect week bonus', 25.00),
];

const S = (id, label, gb, minutes) => ({ id, label, cost_gb: gb, minutes, image_url: `/images/tablet_time/${id}.jpg` });

export const DEFAULT_SCREEN_PACKAGES = [
  S('tab10', 'Tablet 10 min', 0.50, 10),
  S('tab20', 'Tablet 20 min', 1.00, 20),
  S('tab30', 'Tablet 30 min', 1.50, 30),
  S('tab45', 'Tablet 45 min', 2.25, 45),
  S('tab60', 'Tablet 60 min', 3.00, 60),
  S('game15', 'Game 15 min', 0.75, 15),
  S('game30', 'Game 30 min', 1.50, 30),
  S('game45', 'Game 45 min', 2.25, 45),
  S('game60', 'Game 60 min', 3.00, 60),
];

const F = (id, category, label, gb) => ({ id, category, label, cost_gb: gb, image_url: `/images/food/${id}.jpg` });

export const DEFAULT_FOOD_MENU = [
  F('b_eggs', 'Breakfast', 'Eggs', 2.00),
  F('b_bacon', 'Breakfast', 'Bacon', 3.00),
  F('b_sausage', 'Breakfast', 'Sausage', 3.00),
  F('b_waffles', 'Breakfast', 'Waffles', 4.00),
  F('b_chobani_flip', 'Breakfast', 'Chobani Flip Yogurt', 2.50),
  F('l_poor_sandwich', 'Lunch', "Poor Man's Sandwich", 5.00),
  F('l_combo', 'Lunch', 'Nuggets + Fries', 6.00),
  F('l_coke', 'Lunch', 'Coke (Can)', 1.00),
  F('d_spaghetti', 'Dinner', 'Spaghetti', 7.00),
  F('d_tacos2', 'Dinner', 'Tacos (2)', 6.00),
  F('d_dessert', 'Dinner', 'Dessert', 2.50),
];

export const DEFAULT_TIME_CONSEQUENCES = [
  { id: 'minus5', label: 'Time -5 minutes', delta_minutes: -5, image_url: '/images/consequences/minus5.jpg' },
  { id: 'minus10', label: 'Time -10 minutes', delta_minutes: -10, image_url: '/images/consequences/minus10.jpg' },
  { id: 'end_session', label: 'End current session (minutes=0)', set_minutes: 0, image_url: '/images/consequences/end_session.jpg' },
  { id: 'lock_day', label: 'Lock screens for today', lock: true, image_url: '/images/consequences/lock_day.jpg' },
  { id: 'unlock', label: 'Unlock screens', lock: false, image_url: '/images/consequences/unlock.jpg' },
];

export const DEFAULT_MONEY_CONSEQUENCES = [
  { id: 'deduct25', label: '-$0.25', delta_gb: -0.25, image_url: '/images/consequences/deduct25.jpg' },
  { id: 'deduct50', label: '-$0.50', delta_gb: -0.50, image_url: '/images/consequences/deduct50.jpg' },
  { id: 'deduct100', label: '-$1.00', delta_gb: -1.00, image_url: '/images/consequences/deduct100.jpg' },
  { id: 'deduct200', label: '-$2.00', delta_gb: -2.00, image_url: '/images/consequences/deduct200.jpg' },
];

export function toCents(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function centsToGb(c) {
  return Math.round(Number(c) || 0) / 100;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/* Convert one legacy (cost_gb list) item into the stored map entry. */
function screenEntry(x, order) {
  return { label: String(x.label), costCents: toCents(x.cost_gb), minutes: Math.trunc(Number(x.minutes) || 0), image_url: String(x.image_url || ''), order };
}
function foodEntry(x, order) {
  return { label: String(x.label), category: String(x.category || ''), costCents: toCents(x.cost_gb), image_url: String(x.image_url || ''), order };
}
function rewardEntry(x, order) {
  return { label: String(x.label), deltaCents: toCents(x.delta_gb), order };
}
function timeEntry(x, order) {
  const e = { label: String(x.label), image_url: String(x.image_url || ''), order };
  if ('delta_minutes' in x) e.delta_minutes = Math.trunc(Number(x.delta_minutes) || 0);
  if ('set_minutes' in x) e.set_minutes = Math.trunc(Number(x.set_minutes) || 0);
  if ('lock' in x) e.lock = !!x.lock;
  return e;
}
function moneyEntry(x, order) {
  return { label: String(x.label), deltaCents: toCents(x.delta_gb), image_url: String(x.image_url || ''), order };
}

/* Legacy app.py behaviour: configured items first, then any defaults whose id is missing. */
function mergeLists(defaults, configured) {
  const list = Array.isArray(configured) ? configured.filter(i => i && typeof i === 'object' && SAFE_ID.test(String(i.id))) : [];
  const seen = new Set(list.map(i => String(i.id)));
  return [...list, ...defaults.filter(d => !seen.has(d.id))];
}

function toMap(list, entry) {
  const out = {};
  list.forEach((x, i) => { out[String(x.id)] = entry(x, i); });
  return out;
}

/**
 * Build the stored catalog map. `legacyConfig` is the old families/{fid}.config
 * (lists with cost_gb) and may be empty or missing.
 */
export function buildCatalog(legacyConfig = {}) {
  const c = legacyConfig || {};
  return {
    screen: toMap(mergeLists(DEFAULT_SCREEN_PACKAGES, c.screen), screenEntry),
    food: toMap(mergeLists(DEFAULT_FOOD_MENU, c.food), foodEntry),
    rewards: toMap(mergeLists(DEFAULT_REWARDS, c.rewards), rewardEntry),
    time_consequences: toMap(mergeLists(DEFAULT_TIME_CONSEQUENCES, c.time_consequences), timeEntry),
    money_consequences: toMap(mergeLists(DEFAULT_MONEY_CONSEQUENCES, c.money_consequences), moneyEntry),
  };
}

export function defaultCatalog() {
  return buildCatalog({});
}

function sortedEntries(map) {
  return Object.entries(map || {}).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0));
}

/** Convert the stored catalog map into the list shape the UI renders (cost_gb etc. for display). */
export function catalogToConfig(catalog) {
  const cat = catalog || defaultCatalog();
  return {
    screen: sortedEntries(cat.screen).map(([id, v]) => ({ id, label: v.label, cost_cents: v.costCents, cost_gb: centsToGb(v.costCents), minutes: v.minutes, image_url: v.image_url })),
    food: sortedEntries(cat.food).map(([id, v]) => ({ id, label: v.label, category: v.category, cost_cents: v.costCents, cost_gb: centsToGb(v.costCents), image_url: v.image_url })),
    rewards: sortedEntries(cat.rewards).map(([id, v]) => ({ id, label: v.label, delta_cents: v.deltaCents, delta_gb: centsToGb(v.deltaCents) })),
    time_consequences: sortedEntries(cat.time_consequences).map(([id, v]) => ({ id, ...v })),
    money_consequences: sortedEntries(cat.money_consequences).map(([id, v]) => ({ id, label: v.label, delta_cents: v.deltaCents, delta_gb: centsToGb(v.deltaCents), image_url: v.image_url })),
  };
}
