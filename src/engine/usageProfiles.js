// Usage heatmap: default behaviour of people in a colony (activities, hourly shapes, seasons, archetypes).
// Source of every number: docs/usage.md. ALL of it is class ASSUMPTION (drafted estimates, not verified data) unless an entry names an anchor.
// The engine never tests an amenity NAME: an amenity points to an archetype (A1..A9) and the archetype points to default activities. Replace these numbers with a booking /
// entry log of a real colony when you have one.
//
// Hour bands are written [from, to): [7, 9] means 07:00 to 09:00 = the two hours 7 and 8.

export const HOURS = 24;
export const DAY_TYPES = ['weekday', 'weekend'];
export const CLASS = { ASSUMPTION: 'ASSUMPTION', DERIVED: 'DERIVED', UNKNOWN: 'UNKNOWN' };

/** 24 hourly shares from bands [[from, to, share], ...]; `rest` is spread evenly over the other hours of `restHours`. Sums to exactly 1. */
export function shape(bands, rest = 0, restHours = [6, 22]) {
  const out = new Array(HOURS).fill(0), used = new Set();
  for (const [a, b, s] of bands) { const n = b - a; for (let h = a; h < b; h++) { out[h] += s / n; used.add(h); } }
  const free = []; for (let h = restHours[0]; h < restHours[1]; h++) if (!used.has(h)) free.push(h);
  if (rest > 0 && free.length) for (const h of free) out[h] += rest / free.length;
  const t = out.reduce((s, x) => s + x, 0);
  return out.map(x => x / t);
}

const A = (v, lo = v, hi = v) => ({ v, lo, hi });
const val_ = x => (x && typeof x === 'object' && 'v' in x ? x.v : x);

/** Behaviour types. `kinds` = planner amenity kinds that start in this archetype (the team may change an amenity's archetype). */
export const ARCHETYPES = {
  A1: { label: 'Daily errand', kinds: ['commercial'], activity: 'shop' },
  A2: { label: 'Open-air recreation', kinds: ['park', 'plaza'], activity: 'garden' },
  A3: { label: "Children's play", kinds: ['kids'], activity: 'kids' },
  A4: { label: 'Sport by court or ground', kinds: ['sports'], activity: 'badminton' },
  A5: { label: 'Indoor club or fitness', kinds: ['clubhouse'], activity: 'gym' },
  A6: { label: 'Event hall', kinds: ['community'], activity: 'hall' },
  A7: { label: 'Worship or ritual', kinds: ['temple'], activity: 'temple' },
  A8: { label: 'Service (no visitors)', kinds: ['utility', 'substation'], activity: null },
  A9: { label: 'Outside visitors', kinds: [], activity: 'visitors' },
};

/** Archetype of a planner amenity kind; null = "not modelled" (shown as such, never as zero). Custom amenities choose their archetype in the brief. */
export const archetypeOfKind = kind => { for (const [id, a] of Object.entries(ARCHETYPES)) if (a.kinds.includes(kind)) return id; return null; };

const SRC = 'docs/usage.md';

export const SEASONS = {
  flat: new Array(12).fill(1),
  pool: [0.3, 0.5, 1.2, 2.0, 2.3, 1.9, 0.6, 0.5, 0.7, 1.1, 0.6, 0.3],
  hall: [1.3, 1.5, 0.8, 1.0, 1.2, 0.6, 0.3, 0.3, 0.5, 1.0, 1.9, 1.6],
  temple: [0.9, 0.9, 1.1, 1.3, 0.9, 0.8, 0.9, 1.1, 0.9, 1.5, 1.2, 0.5],
};

/** Default activities. users = share of residents who use it (range for the sensitivity strip); visitsPerWeek per user; weekdayShare = share of the week's visits on the 5 weekdays.
 *  capacity: { perUnit, units } people at once per unit, or { areaPerUser } m2 of footprint per person. mode: shares of walk / vehicle. */
export const ACTIVITIES = {
  shop: { archetype: 'A1', label: 'Daily shop', users: A(1.0), visitsPerWeek: A(7, 5, 10), weekdayShare: 0.7, stayH: 0.25, mode: { walk: 0.8, veh: 0.2 }, decayM: 150, season: 'flat',
    hourly: { weekday: shape([[7, 9, 0.25], [17, 21, 0.6]], 0.15), weekend: shape([[7, 9, 0.25], [17, 21, 0.6]], 0.15) }, capacity: { areaPerUser: 4 }, source: 'Existing planner value: shop within 150 m (services.js)' },
  garden: { archetype: 'A2', label: 'Garden / evening walk', users: A(0.3, 0.15, 0.45), visitsPerWeek: A(3, 2, 5), weekdayShare: 0.6, stayH: 0.75, mode: { walk: 1 }, decayM: 250, season: 'flat',
    hourly: { weekday: shape([[5, 7, 0.2], [17, 20, 0.65]], 0.15), weekend: shape([[5, 8, 0.35], [16, 20, 0.55]], 0.1) }, capacity: { areaPerUser: 10 }, source: 'US park survey (PMC6411928): 45 % of users came 1-6 times a week; decay length is the planner value 250 m' },
  kids: { archetype: 'A3', label: 'Kids play area', users: A(0.18, 0.15, 0.22), visitsPerWeek: A(4, 2, 7), weekdayShare: 0.55, stayH: 1, mode: { walk: 1 }, decayM: 200, season: 'flat',
    hourly: { weekday: shape([[16, 19, 0.8]], 0.2), weekend: shape([[7, 9, 0.25], [16, 19, 0.55]], 0.2) }, capacity: { areaPerUser: 6 }, source: 'Playground study (PMC10055650): two thirds within a quarter to half mile visited weekly' },
  badminton: { archetype: 'A4', label: 'Badminton court', users: A(0.08, 0.04, 0.12), visitsPerWeek: A(3, 1, 4), weekdayShare: 0.6, stayH: 1, mode: { walk: 1 }, decayM: 300, season: 'flat',
    hourly: { weekday: shape([[6, 7, 0.3], [18, 19, 0.35], [19, 20, 0.35]]), weekend: shape([[6, 8, 1 / 3], [17, 19, 1 / 3]], 1 / 3, [6, 20]) }, capacity: { perUnit: 4, units: 1 }, source: 'SAI hall planning: 4 players per court' },
  basketball: { archetype: 'A4', label: 'Basketball / volleyball', users: A(0.05, 0.03, 0.08), visitsPerWeek: A(2, 1, 3), weekdayShare: 0.55, stayH: 1, mode: { walk: 1 }, decayM: 300, season: 'flat',
    hourly: { weekday: shape([[6, 8, 0.2], [17, 20, 0.7]], 0.1), weekend: shape([[6, 8, 0.2], [17, 20, 0.7]], 0.1) }, capacity: { perUnit: 10, units: 1 }, source: 'two teams of five (no published source)' },
  pool: { archetype: 'A5', label: 'Swimming pool', users: A(0.1, 0.05, 0.15), visitsPerWeek: A(2, 1, 3), weekdayShare: 0.45, stayH: 1, mode: { walk: 1 }, decayM: 400, season: 'pool',
    hourly: { weekday: shape([[6, 8, 0.3], [16, 20, 0.6]], 0.1), weekend: shape([[7, 12, 0.5], [16, 19, 0.4]], 0.1) }, capacity: { areaPerUser: 3 }, source: 'bather load 1 per 2.2 m2 shallow to 4 m2 deep (swimming.org)' },
  gym: { archetype: 'A5', label: 'Gym / indoor games', users: A(0.12, 0.06, 0.2), visitsPerWeek: A(3, 2, 5), weekdayShare: 0.7, stayH: 1, mode: { walk: 1 }, decayM: 400, season: 'flat',
    hourly: { weekday: shape([[6, 9, 0.4], [17, 21, 0.5]], 0.1), weekend: shape([[6, 9, 0.4], [17, 21, 0.5]], 0.1) }, capacity: { areaPerUser: 5 }, source: 'none' },
  hall: { archetype: 'A6', label: 'Banquet / community hall event', users: A(0.0), eventsPerYear: A(10, 4, 25), guestsPerEvent: A(100, 50, 250), weekdayShare: 0.2, stayH: 5, mode: { walk: 0.35, veh: 0.65 }, decayM: null, season: 'hall',
    outsideShare: 0.7, perVehicle: 3, hourly: { weekday: shape([[11, 14, 0.3], [18, 23, 0.7]]), weekend: shape([[11, 14, 0.3], [18, 23, 0.7]]) }, capacity: { areaPerUser: 1.0 }, source: '1 m2 per guest is a placeholder (NBC 2016 Part 3 table not read)' },
  temple: { archetype: 'A7', label: 'Temple', users: A(0.4, 0.2, 0.6), visitsPerWeek: A(4, 1, 7), weekdayShare: 0.65, stayH: 0.4, mode: { walk: 1 }, decayM: 400, season: 'temple',
    hourly: { weekday: shape([[5, 8, 0.45], [17, 20, 0.4]], 0.15), weekend: shape([[5, 8, 0.45], [17, 20, 0.4]], 0.15) }, capacity: { areaPerUser: 2 }, source: 'none (festival calendar should replace the monthly factor)' },
  visitors: { archetype: 'A9', label: 'Visitors and deliveries (outside people entering)', users: A(0), vehicleVisitsPerDwellingDay: A(0.5, 0.2, 1), weekdayShare: 0.7, stayH: 0.2, mode: { veh: 1 }, decayM: null, season: 'flat',
    hourly: { weekday: shape([[9, 20, 1]]), weekend: shape([[9, 20, 1]]) }, capacity: null, class: CLASS.UNKNOWN, source: 'no source: shown as a separate "outside trips" line' },
};

/** Trips that leave by a gate and come back (work, school, city). Gate trips are routed to the gates, not to an amenity. */
export const GATE_TRIPS = {
  share: A(0.5, 0.4, 0.65),                // share of residents who leave on a weekday
  weekendPerPerson: 0.15,                  // leaving trips per person on a weekend day
  mode: { twoWheeler: 0.5, car: 0.2, walk: 0.15, other: 0.15 }, // shaped on NHTS urban work trips (press report, not checked against the official tables)
  leave: shape([[6, 7, 0.1], [7, 8, 0.3], [8, 9, 0.35], [9, 10, 0.15], [10, 11, 0.1]]),
  back: shape([[16, 17, 0.05], [17, 18, 0.2], [18, 19, 0.3], [19, 20, 0.25], [20, 21, 0.15], [21, 22, 0.05]]),
  weekend: shape([[10, 13, 0.5], [17, 20, 0.5]]),
  source: SRC,
};

/** Thresholds for the zone class and the amenity flags (ASSUMPTION; Sport England comfort limits are UK figures used only as a start). */
export const THRESHOLDS = { highPeak: 1.5, highMean: 1.2, lowPeak: 0.5, busyPct: 70, underPct: 15, activeShare: 0.2 }; // activeShare: hours under 20 % of the day's busiest hour do not count for the peak index

/** Every default as a flat list { id, value, class, source } for the assumption panel and the honesty test. */
export function listAssumptions(acts = ACTIVITIES, seasons = SEASONS, gate = GATE_TRIPS) {
  const out = [];
  for (const [id, a] of Object.entries(acts)) out.push({ id: 'activity.' + id, value: a.label, class: a.class || CLASS.ASSUMPTION, source: a.source || SRC });
  for (const id of Object.keys(seasons)) out.push({ id: 'season.' + id, value: seasons[id], class: CLASS.ASSUMPTION, source: SRC });
  out.push({ id: 'gateTrips', value: val_(gate.share), class: CLASS.ASSUMPTION, source: gate.source || GATE_TRIPS.source });
  for (const [k, v] of Object.entries(THRESHOLDS)) out.push({ id: 'threshold.' + k, value: v, class: CLASS.ASSUMPTION, source: SRC });
  return out;
}

/** Checks that hold for every profile set (also used by test/usage-profiles.test.mjs). Returns a list of readable problems; empty = fine. */
export function validateProfiles(acts = ACTIVITIES, seasons = SEASONS) {
  const bad = [], near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
  for (const [id, a] of Object.entries(acts)) for (const dt of DAY_TYPES) {
    const h = a.hourly?.[dt]; if (!h || h.length !== HOURS) { bad.push(`${id}.${dt}: hourly needs ${HOURS} values`); continue; }
    if (!near(h.reduce((s, x) => s + x, 0), 1, 0.001)) bad.push(`${id}.${dt}: hourly shares sum to ${h.reduce((s, x) => s + x, 0).toFixed(4)}, not 1`);
    if (h.some(x => x < 0)) bad.push(`${id}.${dt}: negative hourly share`);
    if (!(seasons[a.season])) bad.push(`${id}: unknown season "${a.season}"`);
    if (!(a.weekdayShare >= 0 && a.weekdayShare <= 1)) bad.push(`${id}: weekdayShare must be 0..1`);
  }
  for (const [id, s] of Object.entries(seasons)) {
    if (s.length !== 12) bad.push(`season ${id}: needs 12 values`); else if (!near(s.reduce((t, x) => t + x, 0) / 12, 1, 0.001)) bad.push(`season ${id}: mean is ${(s.reduce((t, x) => t + x, 0) / 12).toFixed(3)}, not 1`);
  }
  for (const k of ['leave', 'back', 'weekend']) if (!near(GATE_TRIPS[k].reduce((s, x) => s + x, 0), 1, 0.001)) bad.push(`gateTrips.${k}: sum is not 1`);
  return bad;
}

/**
 * normalizeUsage(raw) -> { ok, usage: { activities, seasons, gateTrips, thresholds }, errors[] }
 * raw (from the brief, optional): { activities: { <id>: { users, visitsPerWeek, weekdayShare, stayH, hourly: { weekday: [24], weekend: [24] }, ... } }, seasons: { <id>: [12] },
 *   gateTrips: { share, weekendPerPerson }, thresholds: { ... } }. Anything missing keeps the default of this file. Every problem is returned as a readable message; nothing is silently fixed,
 * and a bad input returns ok:false with the defaults (so a typo never produces a quietly different heatmap).
 */
export function normalizeUsage(raw) {
  const errors = [], usage = { activities: structuredClone(ACTIVITIES), seasons: structuredClone(SEASONS), gateTrips: structuredClone(GATE_TRIPS), thresholds: { ...THRESHOLDS } };
  if (raw == null) return { ok: true, usage, errors };
  if (typeof raw !== 'object') return { ok: false, usage, errors: ['usage must be an object'] };
  const share = (v, path) => { if (typeof v !== 'number' || !(v >= 0 && v <= 1)) { errors.push(`${path} must be a number from 0 to 1 (got ${JSON.stringify(v)})`); return false; } return true; };
  const pos = (v, path) => { if (typeof v !== 'number' || !(v >= 0) || !Number.isFinite(v)) { errors.push(`${path} must be a number of 0 or more (got ${JSON.stringify(v)})`); return false; } return true; };
  for (const [id, patch] of Object.entries(raw.activities || {})) {
    const a = usage.activities[id];
    if (!a) { errors.push(`unknown activity "${id}" (known: ${Object.keys(ACTIVITIES).join(', ')})`); continue; }
    for (const [k, v] of Object.entries(patch || {})) {
      const path = `activities.${id}.${k}`;
      if (k === 'hourly') {
        for (const dt of DAY_TYPES) if (v && v[dt] !== undefined) {
          const h = v[dt];
          if (!Array.isArray(h) || h.length !== HOURS || h.some(x => typeof x !== 'number' || x < 0)) errors.push(`${path}.${dt} needs ${HOURS} numbers of 0 or more`);
          else if (Math.abs(h.reduce((s, x) => s + x, 0) - 1) > 0.001) errors.push(`${path}.${dt} sums to ${h.reduce((s, x) => s + x, 0).toFixed(3)}, it must sum to 1`);
          else a.hourly[dt] = h;
        }
      } else if (k === 'users' || k === 'weekdayShare' || k === 'visitsPerWeek') {
        const isR = v && typeof v === 'object', num = isR ? v.v : v, ok = k === 'visitsPerWeek' ? pos : share;
        if (!ok(num, path)) continue;
        if (k === 'weekdayShare') { a[k] = num; continue; }
        if (isR) { if (!ok(v.lo, path + '.lo') || !ok(v.hi, path + '.hi')) continue; if (!(v.lo <= num && num <= v.hi)) { errors.push(`${path} needs low <= value <= high (got ${v.lo}, ${num}, ${v.hi})`); continue; } a[k] = { v: num, lo: v.lo, hi: v.hi }; }
        else a[k] = { v: num, lo: Math.min(num, a[k].lo ?? num), hi: Math.max(num, a[k].hi ?? num) };
      }
      else if (k === 'source') { if (typeof v !== 'string' || v.length < 3) errors.push(`${path} must be a text`); else a.source = v; }
      else if (k === 'stayH' || k === 'decayM' || k === 'passes') { if (pos(v, path)) a[k] = v; }
      else if (k === 'season') { if (!usage.seasons[v]) errors.push(`${path}: unknown season "${v}"`); else a.season = v; }
      else errors.push(`${path}: "${k}" is not a field the brief may change`);
    }
  }
  for (const [id, s] of Object.entries(raw.seasons || {})) {
    if (!Array.isArray(s) || s.length !== 12 || s.some(x => typeof x !== 'number' || x < 0)) errors.push(`seasons.${id} needs 12 numbers of 0 or more`);
    else if (Math.abs(s.reduce((t, x) => t + x, 0) / 12 - 1) > 0.001) errors.push(`seasons.${id} has a mean of ${(s.reduce((t, x) => t + x, 0) / 12).toFixed(3)}, it must be 1`);
    else usage.seasons[id] = s;
  }
  if (raw.gateTrips) {
    const gs = raw.gateTrips.share;
    if (gs !== undefined) { const isR = gs && typeof gs === 'object', num = isR ? gs.v : gs;
      if (share(num, 'gateTrips.share')) { if (isR) { if (share(gs.lo, 'gateTrips.share.lo') && share(gs.hi, 'gateTrips.share.hi')) { if (gs.lo <= num && num <= gs.hi) usage.gateTrips.share = { v: num, lo: gs.lo, hi: gs.hi }; else errors.push('gateTrips.share needs low <= value <= high'); } } else usage.gateTrips.share = { v: num, lo: Math.min(num, usage.gateTrips.share.lo), hi: Math.max(num, usage.gateTrips.share.hi) }; } }
    for (const k of ['leave', 'back', 'weekend']) if (raw.gateTrips[k] !== undefined) {
      const h = raw.gateTrips[k];
      if (!Array.isArray(h) || h.length !== HOURS || h.some(x => typeof x !== 'number' || x < 0)) errors.push(`gateTrips.${k} needs ${HOURS} numbers of 0 or more`);
      else if (Math.abs(h.reduce((t, x) => t + x, 0) - 1) > 0.001) errors.push(`gateTrips.${k} sums to ${h.reduce((t, x) => t + x, 0).toFixed(3)}, it must sum to 1`);
      else usage.gateTrips[k] = h;
    }
    if (raw.gateTrips.source !== undefined) usage.gateTrips.source = String(raw.gateTrips.source);
    if (raw.gateTrips.weekendPerPerson !== undefined && pos(raw.gateTrips.weekendPerPerson, 'gateTrips.weekendPerPerson')) usage.gateTrips.weekendPerPerson = { v: raw.gateTrips.weekendPerPerson };
  }
  for (const [k, v] of Object.entries(raw.thresholds || {})) { if (!(k in THRESHOLDS)) errors.push(`thresholds.${k} is not a threshold (known: ${Object.keys(THRESHOLDS).join(', ')})`); else if (pos(v, 'thresholds.' + k)) usage.thresholds[k] = v; }
  return errors.length ? { ok: false, usage: { activities: structuredClone(ACTIVITIES), seasons: structuredClone(SEASONS), gateTrips: structuredClone(GATE_TRIPS), thresholds: { ...THRESHOLDS } }, errors } : { ok: true, usage, errors };
}
