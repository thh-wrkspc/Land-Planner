// Brief defaults + normalisation. Units: metres.
import { plcRates } from './plc.js';
import { PROFILES } from './norms.js';
export const FT = 0.3048;
export const AMENITY_DEFAULT_PCT = { park: 10, clubhouse: 2.0, temple: 0.6, commercial: 2.0, sports: 1.5, kids: 0.8, utility: 0.9, community: 1.0, ews: 0 };
export const AMENITY_NAME = { park: 'Central park', clubhouse: 'Clubhouse', temple: 'Temple', commercial: 'Commercial', sports: 'Sports court', kids: 'Kids play area', utility: 'STP / utility', community: 'Community hall', ews: 'EWS housing' };
export const ftPlot = (wf, df, share, id) => ({ id, label: `${wf}x${df} ft`, w: +(wf * FT).toFixed(3), d: +(df * FT).toFixed(3), share });

export function defaultBrief() {
  return {
    site: null,
    entry: null,
    roadSideEdges: [],
    entryCount: 0, // 0 = auto
    entries: [],
    plotTypes: [ftPlot(30, 50, 60, 'A'), ftPlot(40, 60, 40, 'B')],
    targetPlots: null,
    amenities: [
      { id: 'park', kind: 'park', name: 'Central park', pct: 10, area: null, priority: 5 },
      { id: 'clubhouse', kind: 'clubhouse', name: 'Clubhouse', pct: 2, area: null, priority: 4 },
      { id: 'temple', kind: 'temple', name: 'Temple', pct: 0.6, area: null, priority: 2 },
      { id: 'commercial', kind: 'commercial', name: 'Commercial', pct: 2, area: null, priority: 3 },
      { id: 'utility', kind: 'utility', name: 'STP / utility', pct: 0.9, area: null, priority: 3 },
      { id: 'substation', kind: 'substation', name: 'Electrical substation', pct: 0.2, area: null, priority: 3 },
    ],
    roads: { main: 18, street: 12, lane: 9 },
    boundarySetback: 0.6,
    personsPerDwelling: 4.5, // ASSUMPTION (planning assumption; docs/rules.md): feeds population, water, sewage and the STP / substation sizing
    dwellingsPerPlot: 1, // ASSUMPTION: one dwelling per plot
    profile: 'SAFE',
    greenMinPct: 10,
    options: { variants: 10, preferEastFacing: true },
    northDeg: 0, // compass bearing of the drawing's +Y axis (0 = drawing up is true north); see docs/north.md
    northConfirmed: false,
  };
}

const within = (v, lo, hi, dflt) => (v !== null && v !== '' && Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : dflt);

export function normalizeBrief(input) {
  const d = defaultBrief();
  const b = { ...d, ...input, roads: { ...d.roads, ...(input.roads || {}) }, options: { ...d.options, ...(input.options || {}) } };
  b.northDeg = ((within(b.northDeg, -360, 720, 0) % 360) + 360) % 360; b.northConfirmed = !!b.northConfirmed;
  b.personsPerDwelling = within(b.personsPerDwelling, 0.5, 30, d.personsPerDwelling); b.dwellingsPerPlot = within(b.dwellingsPerPlot, 1, 20, d.dwellingsPerPlot);
  if (!b.site || !b.site.outer || b.site.outer.length < 3) throw new Error('Brief needs a site polygon');
  b.plotTypes = (b.plotTypes && b.plotTypes.length ? b.plotTypes : d.plotTypes).map((t, i) => ({
    id: t.id || String.fromCharCode(65 + i), label: t.label || `${t.w.toFixed(1)}x${t.d.toFixed(1)} m`,
    w: +t.w, d: +t.d, share: t.share > 0 ? +t.share : 100 / (b.plotTypes.length),
  }));
  const tot = b.plotTypes.reduce((s, t) => s + t.share, 0);
  b.plotTypes.forEach(t => { t.share = t.share / tot * 100; });
  b.amenities = (b.amenities || []).map(a => ({ priority: 3, ...a, name: a.name || AMENITY_NAME[a.kind] || a.kind }));
  // "norm" sizing for the services (a.auto): sized from the colony itself, not from a percentage typed by hand.
  //  - electrical substation: one site of 12 m x 12 m (MP Bhumi Vikas Rules 2012, Rule 49(1) Table 6; the table calls it indicative; how many sites a colony needs is the DISCOM's load study)
  //  - STP: flow = population x 135 lpcd x 80 % reaching the sewer (CPHEEO sewerage manual / NBC), land about 1.5 m2 per KLD (vendor rule of thumb 1 m2/KLD for MBBR / SBR / MBR, 100 KLD plants 180-280 m2)
  {
    const ring = b.site.outer; let A = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; A += p[0] * q[1] - q[0] * p[1]; } A = Math.abs(A) / 2;
    const avgPlot = b.plotTypes.reduce((t, x) => t + x.w * x.d * x.share / 100, 0) || 100, estPlots = b.targetPlots || Math.round(A * 0.5 / avgPlot);
    const ppd = b.personsPerDwelling, dpp = b.dwellingsPerPlot;
    const persons = estPlots * dpp * ppd, kld = persons * 135 * 0.8 / 1000; // persons per dwelling is a brief input (default 4.5, ASSUMPTION)
    b.services = { estPlots, persons: Math.round(persons), kld: Math.round(kld), personsPerDwelling: ppd, dwellingsPerPlot: dpp };
    b.amenities = b.amenities.map(a => {
      // ASSUMPTION: one children's play area per about 140 plots (every home within a short walk), each of the size asked for; a typed quantity above 1 is kept
      if (a.kind === 'kids' && !(+a.count > 1)) a = { ...a, count: Math.max(1, Math.min(4, Math.round(estPlots / 140))) };
      if (!a.auto) return a;
      // ASSUMPTION (no MP figure found): one 12 m x 12 m sub-station site (MP Bhumi Vikas Rules 2012, Rule 49(1) Table 6) per about 160 plots, because one 250-315 kVA transformer carries roughly that many homes
      if (a.kind === 'substation') return { ...a, pct: null, area: 144, w: 12, d: 12, count: Math.max(1, Math.ceil(estPlots / 160)) };
      // ASSUMPTION (vendor rule of thumb, not a standard): 2.5 m2 of land per KLD, which covers the tanks, blower / pump room, sludge bed and the fenced green belt around them; never under 300 m2
      if (a.kind === 'utility') return { ...a, pct: null, area: Math.round(Math.max(300, kld * 2.5)), w: undefined, d: undefined };
      // ASSUMPTION: the neighbourhood shops of the colony: one shop per 100 residents (MP Table 6 "convenience shop, 1 per 100 population"), 30 m2 each (3 m x 10 m), plus 60 % for the forecourt, footpath and customer parking; never under 400 m2
      if (a.kind === 'commercial') return { ...a, pct: null, area: Math.round(Math.max(400, persons / 100 * 30 * 1.6)), w: undefined, d: undefined };
      // ASSUMPTION (MP Table 6 gives no area for these; only school / health / shop / post / sub-station): sizes grow with the number of residents, never below a size that still works as a place.
      //  clubhouse 0.8 m2 per resident (hall, lawn, courts, parking), 600-3000 m2; community hall 0.35 m2 per resident, 400-1500 m2 (URDPFI community room is about 660 m2 per 5,000 people);
      //  temple with its forecourt 0.25 m2 per resident, 250-1200 m2; sports court(s) 0.5 m2 per resident, 800-2500 m2; each kids play area 350 m2 (URDPFI tot-lot 125 m2 is the least; 200-800 m2 is typical)
      const cl = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));
      if (a.kind === 'clubhouse') return { ...a, pct: null, area: cl(persons * 0.8, 600, 3000), w: undefined, d: undefined };
      if (a.kind === 'community') return { ...a, pct: null, area: cl(persons * 0.35, 400, 1500), w: undefined, d: undefined };
      if (a.kind === 'temple') return { ...a, pct: null, area: cl(persons * 0.25, 250, 1200), w: undefined, d: undefined };
      if (a.kind === 'sports') return { ...a, pct: null, area: cl(persons * 0.5, 800, 2500), w: undefined, d: undefined };
      if (a.kind === 'kids') return { ...a, pct: null, area: 350, w: undefined, d: undefined };
      return a;
    });
  }
  // quantity: "3 kids play areas" = three separate amenities, each of the requested size / percentage (the STP is always one; gardens are spread by the engine itself)
  b.amenities = b.amenities.flatMap(a => {
    const c = Math.max(1, Math.min(a.kind === 'custom' ? 12 : 8, Math.round(+a.count || 1)));
    if (c === 1 || a.kind === 'utility' || a.kind === 'park') return [{ ...a, count: 1 }];
    return Array.from({ length: c }, (_, i) => ({ ...a, count: 1, id: i ? `${a.id}-q${i + 1}` : a.id, name: `${a.name} ${i + 1}`, }));
  });
  if (!Object.hasOwn(PROFILES, b.profile)) b.profile = 'SAFE';
  const P = PROFILES[b.profile];
  if (P.fit) { // states whose minima are far from the usual plot sizes: a size under the legal minimum is raised (frontage first), and open space follows the state
    const up = (v) => Math.ceil(v * 100 - 1e-6) / 100;
    b.plotTypes = b.plotTypes.map((t) => {
      const w = Math.max(t.w, P.minFrontage), d = Math.max(t.d, up(P.minPlotArea / w));
      const cap = P.maxPlotArea && w * d > P.maxPlotArea ? up(P.maxPlotArea / w) - 0.01 : d;
      return w === t.w && cap === t.d ? t : { ...t, w, d: cap, label: `${w.toFixed(1)}x${cap.toFixed(1)} m (${b.profile} limit)` };
    });
    b.greenMinPct = Math.max(+b.greenMinPct || 0, P.openPct);
  }
  b.plc = plcRates(b);
  b.entryCount = Math.max(0, Math.min(10, b.entryCount | 0)); // 0 = the planner decides
  b.options.variants = Math.max(5, Math.min(10, b.options.variants | 0 || 10));
  return b;
}
