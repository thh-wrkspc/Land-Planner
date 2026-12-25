// Colony 3D viewer: low-poly isometric "white model" site model.
// Layout space (metres, y-up math) -> THREE: x = x, z = -y, y = up.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PAL, AMEN_KIND, STATUS_COL } from './palette.js';
import { looksLike, onLawn } from '../engine/siting.js';
import { procMaterial } from './shaders.js';
import { createPad } from './gamepad.js';
import { makeShared, makeBatcher } from './batch.js';
import { buildMass, padHeight, inKeepout } from './masses.js';
import * as GM from './geom.js';
import { wholeGarden } from '../engine/gardens.js';
const polyAreaOf = p => Math.abs((p.outer || []).reduce((a, q, i, r) => a + (r[(i + 1) % r.length][0] - q[0]) * (r[(i + 1) % r.length][1] + q[1]), 0)) / 2 - (p.holes || []).reduce((t, h) => t + Math.abs(h.reduce((a, q, i, r) => a + (r[(i + 1) % r.length][0] - q[0]) * (r[(i + 1) % r.length][1] + q[1]), 0)) / 2, 0);
import { planOutside, planSurroundings, gatesOf, SURR, planFar, farReach } from './outside.js';
import { poleOfInaccessibility, priorityOf, tierOf, makePlacer } from './labels.js';
import { makeTreeGrid, crownR, planPlotTrees, planAvenue } from './trees.js';

const { bbox, centroid, inPoly, distToPoly, makeRng, hashStr } = GM;

const H = { asphalt: 0.06, foot: 0.18, plot: 0.26, green: 0.12, buffer: 0.1, ground: 0.0 };
const TREE_CAP = 2000; // all trees together (plot + avenue + park), for performance
const SURR_FOG = true;
// colony houses: warm pastel walls + terracotta / slate roofs so the colony pops against the white surroundings
const WALLS = ['#f6e2c4', '#f3d2b0', '#f1ead6', '#f7d9bd', '#e9dcc6', '#f4e8b8'].map(c => new THREE.Color(c));
const ROOFS = ['#c4633f', '#b8543a', '#d07a4e', '#a64f38', '#8a97a6', '#c9703f'].map(c => new THREE.Color(c));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => (t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const FACING = { N: [0, 1], NE: [.7, .7], E: [1, 0], SE: [.7, -.7], S: [0, -1], SW: [-.7, -.7], W: [-1, 0], NW: [-.7, .7] };

export function createViewer(container, opts = {}) {
  opts = { houses: true, plotTrees: true, labels: true, theme: 'day', mode: '3d', northArrow: true, shadowSize: 4096, fov: 22, insets: null, ...opts };
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  container.style.overflow = 'hidden';

  // ------------------------------------------------------------ renderer / scene
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; renderer.info.autoReset = false;
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none' });
  container.appendChild(canvas);

  const overlay = document.createElement('canvas');
  Object.assign(overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  container.appendChild(overlay);
  let octx = overlay.getContext('2d');

  let northEl = null, northRad = 0; // northRad: compass bearing of the drawing's up direction, so the needle points to true north and not just "up"
  if (opts.northArrow) {
    northEl = document.createElement('button'); northEl.type = 'button'; northEl.title = 'Turn the view so north is up'; northEl.setAttribute('aria-label', northEl.title); northEl.addEventListener('click', northUp);
    const pos = typeof opts.northArrow === 'string' ? opts.northArrow : 'bottom-right';
    Object.assign(northEl.style, { position: 'absolute', width: '44px', height: '44px', padding: '0', border: '0', background: 'none', borderRadius: '50%', cursor: 'pointer', [pos.includes('top') ? 'top' : 'bottom']: '16px', [pos.includes('left') ? 'left' : 'right']: '16px' });
    northEl.innerHTML = '<svg viewBox="-22 -22 44 44" width="44" height="44" style="transform-origin:50% 50%"><circle r="20" fill="rgba(255,255,255,.82)" stroke="#9a9a95" stroke-width="1"/><path d="M0-15 L5 4 L0 0 L-5 4Z" fill="#c92a2a"/><path d="M0 15 L5-4 L0 0 L-5-4Z" fill="#555"/><text y="-7.5" x="0" font-size="0" fill="#222"></text></svg><div style="position:absolute;left:0;right:0;top:-12px;text-align:center;font:700 11px system-ui;color:#c92a2a;pointer-events:none">N</div>';
    container.appendChild(northEl);
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov, 1, 1, 5000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.12; controls.screenSpacePanning = false;
  controls.maxPolarAngle = 1.45; controls.zoomSpeed = 0.9; controls.rotateSpeed = 0.7; controls.panSpeed = 0.9;

  const sun = new THREE.DirectionalLight('#fff3e0', 2.5);
  sun.castShadow = true; sun.shadow.mapSize.set(opts.shadowSize, opts.shadowSize);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.25;
  const hemi = new THREE.HemisphereLight('#ffffff', '#d9d6cd', 1.55);
  scene.add(sun, sun.target, hemi);

  // ------------------------------------------------------------ shared geometry / materials
  const G = makeShared();
  const sharedGeos = new Set(Object.values(G));
  const themed = []; // [material, paletteKey]
  const tint = (m, key) => (themed.push([m, key]), m);
  const lam = (key, o = {}) => tint(new THREE.MeshLambertMaterial({ color: '#fff', ...o }), key);
  const basic = (key, o = {}) => tint(new THREE.MeshBasicMaterial({ color: '#fff', ...o }), key);
  const M = {
    board: lam('board'), bldg: tint(procMaterial('plaster', { local: true }), 'bldg'), roof: lam('roof'), wall: tint(procMaterial('plaster', { local: true }), 'wall'), curb: lam('curb'), trunk: lam('trunk'),
    crown: tint(new THREE.MeshLambertMaterial({ color: '#fff', flatShading: true }), 'crown'),
    pine: tint(new THREE.MeshLambertMaterial({ color: '#fff', flatShading: true }), 'crown'),
    roofC: tint(procMaterial('rooftile', { local: true }), 'wall'), surrBldg: lam('surrBldg'), surrLot: lam('surrLot'), surrPark: lam('surrPark'), surrPond: lam('surrPond'), surrTrunk: lam('surrTrunk'),
    surrTree: tint(new THREE.MeshLambertMaterial({ color: '#fff', flatShading: true }), 'surrTree'),
    gate: lam('gate'), water: lam('water'), temple: lam('temple'), gold: lam('gold'), courtSurf: lam('courtSurf'), courtBlue: new THREE.MeshLambertMaterial({ color: 0x2e6fb5 }), line: lam('line'),
    lamp: lam('lamp'), sand: lam('sand'), tank: lam('tank'), tankLeg: lam('tankLeg'), foot: lam('foot'), toy: new THREE.MeshLambertMaterial({ color: '#ffffff' }),
    glass: basic('glass'), glassH: basic('glass'), lampHead: basic('lampHead'), boundary: basic('boundary'),
    paving: procMaterial('paving'), asphalt: procMaterial('road'), townRoad: new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), footpath: procMaterial('paving'), soil: procMaterial('soil'),
    plot: procMaterial('plotpad', { vertexColors: true }),
    unassigned: procMaterial('hatch', { basic: true }), // warning hatch for land that belongs to nothing (see buildUnassigned)
    green: procMaterial('grass'), buffer: procMaterial('soil'), leftover: procMaterial('soil'),
    amenity: procMaterial('concrete'), sport: procMaterial('concrete'), comm: procMaterial('concrete'), util: procMaterial('concrete'),
    glow: new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.12 }),
    hoverLine: new THREE.MeshBasicMaterial({ color: '#fff', depthTest: false, transparent: true, opacity: 0.95 }),
    selLine: new THREE.MeshBasicMaterial({ color: '#e8590c', depthTest: false, transparent: true, opacity: 1 }),
    hlLine: new THREE.MeshBasicMaterial({ color: '#1c7ed6', depthTest: false, transparent: true, opacity: 1 }),
    locLine: new THREE.MeshBasicMaterial({ color: '#d6336c', depthTest: false, transparent: true, opacity: 1 }),
  };
  M.curb.side = THREE.DoubleSide;
  // Flat layers (soil < roads < greens / pads < footpath < plots < kerb lines) get a depth offset by rank, so the 4-8 cm steps between them do not flicker on far views.
  // The depth buffer is the plain one (no logarithmic depth); near / far follow the camera (fitPlanes).
  const po = (m, f, u) => { m.polygonOffset = true; m.polygonOffsetFactor = f; m.polygonOffsetUnits = u; };
  po(M.soil, 2, 2); po(M.asphalt, -1, -1); po(M.townRoad, -1, -1); po(M.green, -1, -2); po(M.buffer, -1, -2); po(M.leftover, -1, -2); po(M.amenity, -1, -2); po(M.sport, -1, -2); po(M.comm, -1, -2); po(M.util, -1, -2);
  po(M.unassigned, -4, -6); po(M.footpath, -2, -3); po(M.plot, -2, -3); po(M.curb, -3, -5); po(M.boundary, -3, -4); po(M.line, -3, -5);
  const kindMat = { green: M.green, buffer: M.buffer, leftover: M.leftover, amenity: M.amenity, sport: M.sport, comm: M.comm, util: M.util };
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  M.glow.map = glowTex;
  const glowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  // ------------------------------------------------------------ state
  let theme = opts.theme === 'night' ? 'night' : 'day';
  let mode = opts.mode === 'plan' ? 'plan' : '3d';
  let localSun = opts.localSun !== false; // the sun stands where it really stands over the site at the local time of the viewer's clock (north = +y of the plan)
  let showLabels = !!opts.labels, showHouses = !!opts.houses, showSurr = opts.surroundings ?? !opts.paper;
  let layout = null;
  let world = new THREE.Group(); scene.add(world);
  let housesGroup = null, nightGroup = null, treesGroup = null, surrGroup = null;
  let fog = null;
  let info = null;              // bounds + fit info
  let plotState = null;         // {plots, mesh, ranges, colorAttr, houseMeshes}
  let pickables = [], labelDefs = [];
  let hoverOwner = null, selOwner = null, hlPlotId = null;
  let hoverMesh = null, selMesh = null, hlMesh = null;
  let hoverCb = null, clickCb = null, northCb = null, cameraCb = null;
  let dirty = true, shadowDirty = true, anim = null, raf = 0, disposed = false, pendingPtr = null, insets = opts.insets || null;
  let curRng = makeRng(1), lastKey = '', fitPending = false;
  let unassignedFn = null; // optional provider layout -> polygons of unassigned land (set by the UI); default: computed here
  let areaText = (m2) => Math.round(m2) + ' m\u00b2'; // text of the area under a plot number
  let selGray = true; // the rest turns grey while something is selected
  let tintFn = null; // own colour per plot (price, facing, size): tintFn(plot) -> CSS colour or null
  let statusFn = null, statusFilter = null; // plot status colouring (set by the UI): statusFn(plot) -> 'available' | 'booked' | 'sold' | 'hold'
  const rnd = () => curRng();

  // ------------------------------------------------------------ board (persistent)

  // ------------------------------------------------------------ helpers
  const T = (x, y, h = 0) => new THREE.Vector3(x, h, -y);
  function disposeGroup(g) {
    g.traverse(o => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry && !sharedGeos.has(o.geometry) && o.geometry !== glowGeo) o.geometry.dispose();
    });
    scene.remove(g);
  }
  function addMerged(group, geos, owners, mat, { cast = false, pick = true } = {}) {
    if (!geos.length) return null;
    const counts = geos.map(g => g.attributes.position.count / 3);
    const geo = mergeGeometries(geos, false); geos.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = cast; mesh.receiveShadow = true; group.add(mesh);
    if (pick) {
      const cum = []; let s = 0; counts.forEach(c => { s += c; cum.push(s); });
      mesh.userData.pick = { cum, owners }; pickables.push(mesh);
    } else mesh.raycast = () => {};
    return mesh;
  }

  // ------------------------------------------------------------ build
  function clearLayout() {
    if (hoverMesh) { disposeMesh(hoverMesh); hoverMesh = null; }
    if (selMesh) { disposeMesh(selMesh); selMesh = null; }
    if (hlMesh) { disposeMesh(hlMesh); hlMesh = null; }
    hoverOwner = null; selOwner = null; hlPlotId = null;
    if (focusGroup) { disposeGroup(focusGroup); scene.remove(focusGroup); focusGroup = null; }
    clearHeat();
    grayU.value = 0;
    disposeGroup(world); world = new THREE.Group(); scene.add(world);
    clearLocate();
    pickables = []; labelDefs = []; plotState = null; housesGroup = nightGroup = treesGroup = surrGroup = null; plotFrames.length = 0; roadNet = []; lampXY.length = 0;
  }
  function disposeMesh(m) { m.geometry.dispose(); scene.remove(m); }

  function build(L) {
    clearLayout();
    layout = L;
    curRng = makeRng(hashStr(String(L.id || 'layout')));
    const site = L.site, outer = site.outer, holes = site.holes || [];
    const sitePoly = { outer, holes };
    const [x0, y0, x1, y1] = bbox(outer);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2;
    info = { x0, y0, x1, y1, cx, cy, R, w: x1 - x0, h: y1 - y0 };

    // pale ground that the whole model (and the surroundings) sits on; blends into the background / fog at the horizon
    {
      const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
      const gm = new THREE.Mesh(g, opts.paper ? new THREE.ShadowMaterial({ opacity: 0.16 }) : M.board); gm.scale.set(R * 24 + 4000, 1, R * 24 + 4000); gm.position.set(cx, -0.1, -cy);
      gm.receiveShadow = true; gm.raycast = () => {}; world.add(gm);
    }

    // site ground
    {
      const m = new THREE.Mesh(GM.flatGeo(sitePoly, H.ground), M.soil); m.receiveShadow = true; world.add(m); m.raycast = () => {};
      // the boundary line is not drawn across a gate opening (it would read as a stripe across the entrance road)
      const gts = gatesOf(site), segs = [];
      for (const ring of [outer, ...holes]) for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length], dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy); if (l < 0.01) continue;
        const ux = dx / l, uy = dy / l, gaps = gateOpenings(L, a, c, [ux, uy], l, gts);
        gaps.sort((p, q) => p[0] - q[0]);
        let cur = 0; const ivs = [];
        for (const [g0, g1] of gaps) { if (g0 > cur) ivs.push([cur, Math.min(l, g0)]); cur = Math.max(cur, g1); }
        if (cur < l) ivs.push([cur, l]);
        for (const [s0, s1] of ivs) if (s1 - s0 > 0.05) segs.push([[a[0] + ux * s0, a[1] + uy * s0], [a[0] + ux * s1, a[1] + uy * s1]]);
      }
      const lineGeo = GM.ribbonGeo(segs, 1.0, 0.07);
      const lm = new THREE.Mesh(lineGeo, M.boundary); lm.raycast = () => {}; world.add(lm);
    }

    buildRoads(L, sitePoly);
    let outside = null;
    try { outside = planOutside(L, { town: !opts.paper || showSurr }); buildOutside(L, outside); } catch (e) { console.warn('outside roads', e); outside = null; }
    info.sb = null;
    if (!opts.paper || showSurr) try { buildSurroundings(L, outside); } catch (e) { console.warn('surroundings', e); }
    setHaze(); if (surrGroup) patchHaze(world);
    const keepouts = [];
    buildAmenitiesGreens(L, keepouts);
    buildPlots(L);
    buildUnassigned(L, sitePoly);
    buildBoundaryAndGate(L);
    buildTrees(L, keepouts);

    // labels (amenities + entry)
    for (const a of L.amenities || []) {
      if (a.partOf) continue; // named by the garden it is part of
      const pl = poleOfInaccessibility(a.polygon), an = pl[2] > 0 ? pl : (a.anchor || centroid(a.polygon.outer)); // visual centre of the polygon
      labelDefs.push({ type: 'amen', x: an[0], y: an[1], h: 11, text: a.name || a.kind, kind: a.kind });
    }
    labelDefs.push(...(info.unLabels || [])); // unassigned-land warnings come after the amenity names in the collision pass
    // every gate gets a label (first in the list so the collision pass keeps them); outside-road tags after that
    const front = [];
    for (const g of gatesOf(site)) front.push({ type: 'amen', x: g.xy[0], y: g.xy[1], h: 9.5, text: g.label, kind: 'gate' });
    if (outside) for (const lb of outside.labels) front.push({ type: 'amen', x: lb.x, y: lb.y, h: 2.5, text: lb.text, kind: 'road-out' });
    labelDefs.unshift(...front);

    fitShadow();
    applyThemeState();
    // camera: keep pose if the same site, else fit
    const key = [x0, y0, x1, y1].map(v => v.toFixed(1)).join(',');
    if (lastKey !== key) { lastKey = key; goView(mode === 'plan' ? 'top' : 'iso', true); }
    fitPending = !canvas.clientWidth;
    applyHouseVisibility();
    shadowDirty = true; dirty = true;
  }

  function buildRoads(L, sitePoly) {
    const geosA = [], ownA = [], geosF = [], ownF = [];
    const lampsPts = [];
    // The footpath runs along the OUTER edge of the merged road network only. (Each road piece used to carry its own footpath all the way
    // round, so where a street met the main road a strip of footpath lay across the mouth of the street and looked like a blocked road.)
    // Road pieces that only touch (or leave a hair-line seam of a few mm) are first closed into one shape; otherwise the seam counts as an
    // 'edge' of the network and gets a footpath strip across the street mouth / junction.
    const rawNet = GM.unionPolys((L.roads || []).map(r => r.polygon));
    const closed = rawNet.flatMap(p => GM.offsetPoly(p, 0.08));
    const netAll = closed.length ? GM.unionPolys(closed).flatMap(p => GM.offsetPoly(p, -0.08)) : rawNet;
    // A footpath belongs to a real street. A 'road' piece that is a wide, many-cornered paved area (a plaza or service yard from a drawing) gets no footpath ribbon
    // round it and round every hole in it: those ribbons looked like loose brick blocks inside parks and across roads.
    const wideArea = r => r.polygon.outer.length > 60 || (r.length > 0 && polyAreaOf(r.polygon) / r.length > 22);
    const fnet = GM.unionPolys((L.roads || []).filter(r => !wideArea(r)).map(r => r.polygon)).flatMap(p => GM.offsetPoly(p, 0.08));
    const footNet = fnet.length ? GM.unionPolys(fnet).flatMap(p => GM.offsetPoly(p, -0.08)) : [];
    const innerNet = footNet.flatMap(p => GM.offsetPoly(p, -1.4));
    let footRing = innerNet.length ? GM.diffPolys(footNet, innerNet) : [];
    // no footpath across the mouth of a gate: the ribbon follows the outer edge of the road network, so it also ran over the end of the gate road
    const mouths = gatesOf(L.site).map(g => { const [x, y] = g.xy, [nx, ny] = g.normal, hw = Math.max(1, (g.width || 9) / 2 - 1.4), tx = -ny * hw, ty = nx * hw;
      return { outer: GM.ccw([[x - nx * 6 + tx, y - ny * 6 + ty], [x + nx * 6 + tx, y + ny * 6 + ty], [x + nx * 6 - tx, y + ny * 6 - ty], [x - nx * 6 - tx, y - ny * 6 - ty]]), holes: [] }; });
    if (footRing.length && mouths.length) footRing = GM.diffPolys(footRing, mouths);
    let painted = [];
    for (const r of L.roads || []) {
      const owner = { kind: 'road', item: r };
      const noFoot = wideArea(r);
      // Road pieces overlap at junctions. Drawing each coplanar polygon makes
      // the surface flicker and lets a later footpath cover an earlier lane.
      const surface = painted.length ? GM.diffPolys([r.polygon], painted) : [r.polygon];
      if (!surface.length) continue;
      painted.push(...surface);
      let asph = innerNet.length && !noFoot ? GM.diffPolys(surface, footRing) : surface, foot = innerNet.length && !noFoot ? GM.diffPolys(surface, asph) : [];
      if (!asph.length) { asph = surface; foot = []; }
      // a footpath is a 1.4 m ribbon: any piece of it wider than 2 m is road surface that the ring calculation caught by mistake (a road mouth, a junction) and is drawn as carriageway
      { const fat = foot.filter(p => GM.offsetPoly(p, -1.0).length > 0); if (fat.length) { asph = asph.concat(fat); foot = foot.filter(p => !fat.includes(p)); } }
      for (const p of asph) { geosA.push(GM.flatGeo(p, H.asphalt)); ownA.push(owner); }
      for (const p of foot) { geosF.push(GM.slabGeo(p, H.foot)); ownF.push(owner); }
    }
    // Lamps stand on the footpath, along the OUTER edge of the whole road network. The roads are first merged into one shape: the
    // lines where one road piece meets another (main/street joins, junctions) run across the carriageway and must not carry lamps.
    const net = netAll; roadNet = netAll; lampXY.length = 0;
    for (const poly of net) {
      for (const ring of [poly.outer, ...(poly.holes || [])]) {
        let carry = 14;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
          if (l < 1) continue;
          const ux = dx / l, uy = dy / l;
          let s = carry;
          for (; s < l - 4; s += 30) {
            const px = a[0] + ux * s, py = a[1] + uy * s;
            let nx = -uy, ny = ux; const off = 0.8;
            if (!inPoly([px + nx * 0.4, py + ny * 0.4], poly)) { nx = -nx; ny = -ny; }
            lampsPts.push([px + nx * off, py + ny * off, nx, ny]);
          }
          carry = s - l;
        }
      }
    }
    addMerged(world, geosA, ownA, M.asphalt);
    addMerged(world, geosF, ownF, M.footpath, { cast: false });

    // dedupe + build lamps
    const seen = new Set(), lb = makeBatcher(), glow = [];
    const gts0 = gatesOf(L.site);
    // a gate's approach (4 m outside to 26 m inside, a little wider than the road) carries no lamp post: the pillars carry the lamps there, and a pole beside the lane reads as an obstacle
    const inGateApproach = (x, y) => gts0.some(g => { const dx = x - g.xy[0], dy = y - g.xy[1], al = dx * g.normal[0] + dy * g.normal[1], la = dx * -g.normal[1] + dy * g.normal[0]; return al > -4 && al < 26 && Math.abs(la) < g.width / 2 + 4.5; });
    for (const [x, y, nx, ny] of lampsPts) {
      if (inGateApproach(x, y)) continue;
      const k = Math.round(x / 9) + ',' + Math.round(y / 9); if (seen.has(k)) continue; seen.add(k); lampXY.push([x, y]);
      lb.box(G.box, M.lamp, x, y, 0, 0.14, 5.4, 0.14);
      lb.box(G.box, M.lamp, x - nx * 0.7, y - ny * 0.7, 5.3, 0.14 + Math.abs(nx) * 1.4, 0.1, 0.14 + Math.abs(ny) * 1.4);
      lb.put(G.box, M.lampHead, x - nx * 1.3, y - ny * 1.3, 5.2, 0.5, 0.16, 0.5);
      glow.push([x - nx * 1.3, y - ny * 1.3]);
    }
    treesGroup = new THREE.Group(); world.add(treesGroup);
    lb.build(world, { pickable: false });
    nightGroup = new THREE.Group(); world.add(nightGroup);
    if (glow.length) {
      const im = new THREE.InstancedMesh(glowGeo, M.glow, glow.length); const o = new THREE.Object3D();
      glow.forEach(([x, y], i) => { o.position.set(x, 0.3, -y); o.scale.set(3.2, 1, 3.2); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
      im.raycast = () => {}; im.renderOrder = 3; nightGroup.add(im);
    }
  }

  function buildAmenitiesGreens(L, keepouts) {
    const byMat = new Map(); // matKey -> {geos, owners}
    const push = (key, geo, owner) => { let e = byMat.get(key); if (!e) byMat.set(key, e = { geos: [], owners: [] }); e.geos.push(geo); e.owners.push(owner); };
    const mb = makeBatcher(), pickList = [], wholes = new Map(); // the parts of a joined garden share one owner, so it is pointed at and selected as one
    const itemOf = (a) => { const id = a.partOf || (a.whole ? a.id : null); if (!id) return a; if (!wholes.has(id)) wholes.set(id, wholeGarden(L, a)); return wholes.get(id); };
    for (const a of L.amenities || []) {
      const key = (a.kind === 'temple' && (a.area || 0) >= 300) ? 'green' : onLawn(a) || a.kind === 'rotary' ? 'green' : (AMEN_KIND[looksLike(a)] || 'amenity'); // a temple garden stands on lawn, not on a bare beige pad
      const owner = { kind: 'amenity', item: itemOf(a) };
      push(key, GM.slabGeo(a.polygon, padHeight(looksLike(a))), owner);
      buildMass(a.kind, a, { b: mb, G, M, rnd, keepouts });
      if (a.kind === 'utility' || a.kind === 'substation') { // the STP / OHT compound is fenced (electrical hazard): a 2.4 m wall on its own boundary with a post at every corner
        const ring = a.polygon.outer;
        for (let i = 0; i < ring.length; i++) {
          const p0 = ring[i], p1 = ring[(i + 1) % ring.length], dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy); if (l < 0.3) continue;
          const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2, an = Math.atan2(dy, dx);
          mb.box(G.box, M.gate, mx, my, 0, l, 2.0, 0.14, an);
          mb.box(G.box, M.curb, p0[0], p0[1], 0, 0.35, 2.5, 0.35, 0);
        }
      }
    }
    for (const g of L.greens || []) {
      // 'buffer' = the boundary margin (a legal setback, no green ring is drawn: too thin, under 1.5 m wide) and leftover strips between plots: those that are at least
      // 1.5 m wide are drawn as a muted verge, so land that belongs to the layout never shows as bare / black ground
      if (g.kind === 'buffer') { if (!(poleOfInaccessibility(g.polygon, 0.15)[2] >= 0.75)) continue; push('buffer', GM.slabGeo(g.polygon, H.buffer), { kind: 'green', item: g }); continue; }
      push(g.kind === 'leftover' ? 'leftover' : 'green', GM.slabGeo(g.polygon, H.green), { kind: 'green', item: g });
    }
    for (const [key, e] of byMat) addMerged(world, e.geos, e.owners, kindMat[key], { cast: false });
    mb.build(world, { pickList });
    pickables.push(...pickList);
  }

  // Extra house detail, all instanced boxes (cheap): door, porch canopy, plinth, balcony, front boundary wall with gate pillars, and on flat roofs a stair-head room and a water tank.
  const MODERN = ['#f4f2ec', '#e3e1dc', '#cfcdc8', '#efe6d6', '#d8d4cc', '#fbfaf7'].map(c => new THREE.Color(c)), WOOD = new THREE.Color('#a77b52'), DOOR = ['#6b4a34', '#4f6a5a', '#7a3b30', '#3f4f66'].map(c => new THREE.Color(c)), TRIM = new THREE.Color('#ece6da'), WALLCAP = new THREE.Color('#d9d2c3');
  function houseDetail(c) {
    const { hb, G, M, p, idx, own, U, N, beta, um, nm, W, D, y0, hgt, floors, r, n1, pw, ring, u0, u1 } = c;
    const at = (du, dn) => [U[0] * du + N[0] * dn, U[1] * du + N[1] * dn], hh = hashStr('d' + (p.id || idx));
    const front = nm + D / 2;
    { const [x, y] = at(um, front + 0.05); hb.box(G.box, M.toy, x, y, y0, Math.min(1.1, W * 0.2), 2.1, 0.1, beta, DOOR[hh % DOOR.length], null); } // door
    { const [x, y] = at(um, front + 0.6); hb.box(G.box, M.curb, x, y, y0 + 2.35, Math.min(2.4, W * 0.4), 0.14, 1.25, beta, TRIM, null); } // porch canopy
    { const [x, y] = at(um, nm); hb.box(G.box, M.curb, x, y, y0, W + 0.12, 0.35, D + 0.12, beta, WALLCAP, null); } // plinth
    if (floors >= 2 && W > 5 && hh % 3 !== 0 && !c.arch) { const bw = W * 0.46; const [x, y] = at(um + (hh % 2 ? 1 : -1) * W * 0.12, front + 0.55); hb.box(G.box, M.curb, x, y, y0 + 3.1, bw, 0.14, 1.1, beta, TRIM, null); const [rx, ry] = at(um + (hh % 2 ? 1 : -1) * W * 0.12, front + 1.05); hb.box(G.box, M.glassH, rx, ry, y0 + 3.24, bw, 0.9, 0.05, beta, white1, null); } // balcony + glass railing
    if (r > 0.5) { // flat roof
      if (W > 4.5 && D > 5) { const [x, y] = at(um + W * 0.25, nm - D * 0.25); hb.box(G.box, M.bldg, x, y, y0 + hgt, 2.2, 2.4, 2.2, beta, null, null); hb.box(G.box, M.curb, x, y, y0 + hgt + 2.4, 2.6, 0.12, 2.6, beta, TRIM, null); } // stair-head room
      { const [x, y] = at(um - W * 0.25, nm - D * 0.2); hb.put(G.cyl12, M.tank, x, y, y0 + hgt + 0.3 + 0.55, 1.1, 1.1, 1.1, beta, null, null); for (const [a, b] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) { const [lx, ly] = at(um - W * 0.25 + a, nm - D * 0.2 + b); hb.box(G.box, M.tankLeg, lx, ly, y0 + hgt, 0.08, 0.3, 0.08, beta, null, null); } } // overhead water tank
    }
    if (ring.length === 4 && pw > 5.5) { // front boundary wall with a gate
      const wn = n1 - 0.2, gap = 2.8, seg = (pw - gap) / 2 - 0.1, gu = um;
      for (const s of [-1, 1]) { const [x, y] = at(gu + s * (gap / 2 + seg / 2 + 0.2), wn); if (seg > 0.4) hb.box(G.box, M.curb, x, y, y0, seg, 1.15, 0.2, beta, WALLCAP, null); }
      for (const s of [-1, 1]) { const [x, y] = at(gu + s * (gap / 2 + 0.1), wn); hb.box(G.box, M.curb, x, y, y0, 0.36, 1.6, 0.36, beta, TRIM, null); hb.box(G.box, M.curb, x, y, y0 + 1.6, 0.46, 0.1, 0.46, beta, WALLCAP, null); }
      { const [x, y] = at(gu, wn); hb.box(G.box, M.toy, x, y, y0 + 0.1, gap - 0.3, 1.1, 0.05, beta, DOOR[(hh >>> 3) % DOOR.length], null); }
    }
  }
  const white1 = new THREE.Color(1, 1, 1);
  function buildPlots(L) {
    const plots = L.plots || [];
    if (!plots.length) return;
    const geos = [], owners = [], rings = [];
    for (const p of plots) {
      const poly = { outer: GM.ccw(p.outer) };
      geos.push(GM.slabGeo(poly, H.plot)); owners.push({ kind: 'plot', item: p });
      const ins = GM.offsetPoly(poly, -0.16);
      rings.push(ins.length ? ins[0].outer : p.outer);
    }
    const counts = geos.map(g => g.attributes.position.count);
    const mesh = addMerged(world, geos, owners, M.plot, { cast: false });
    const n = mesh.geometry.attributes.position.count;
    const colorAttr = new THREE.BufferAttribute(new Float32Array(n * 3), 3); mesh.geometry.setAttribute('color', colorAttr);
    const ranges = []; let s = 0; for (const c of counts) { ranges.push([s, c]); s += c; }
    plotState = { plots, mesh, ranges, colorAttr, index: new Map(plots.map((p, i) => [p.id, i])), houseOf: new Map() };
    const kerb = new THREE.Mesh(GM.ribbonGeo(rings, 0.26, H.plot + 0.012), M.curb); kerb.receiveShadow = true; kerb.raycast = () => {}; world.add(kerb);
    recolorPlots();

    // houses
    housesGroup = new THREE.Group(); world.add(housesGroup);
    const hb = makeBatcher(); const white = new THREE.Color(1, 1, 1);
    plots.forEach((p, idx) => {
      const own = owners[idx];
      const ring = p.outer, c = centroid(ring);
      let N;
      if (p.frontEdge) {
        const f0 = p.frontEdge[0], f1 = p.frontEdge[1], ex = f1[0] - f0[0], ey = f1[1] - f0[1], el = Math.hypot(ex, ey) || 1;
        N = [-ey / el, ex / el]; const m = [(f0[0] + f1[0]) / 2 - c[0], (f0[1] + f1[1]) / 2 - c[1]];
        if (N[0] * m[0] + N[1] * m[1] < 0) N = [-N[0], -N[1]];
      } else { const f = FACING[p.facing] || [0, -1]; const l = Math.hypot(f[0], f[1]); N = [f[0] / l, f[1] / l]; }
      const beta = Math.atan2(N[0], -N[1]), U = [Math.cos(beta), Math.sin(beta)];
      let u0 = 1e9, u1 = -1e9, n0 = 1e9, n1 = -1e9;
      for (const q of ring) { const du = q[0] * U[0] + q[1] * U[1], dn = q[0] * N[0] + q[1] * N[1]; u0 = Math.min(u0, du); u1 = Math.max(u1, du); n0 = Math.min(n0, dn); n1 = Math.max(n1, dn); }
      const pw = u1 - u0, pd = n1 - n0;
      const fr = { p, U, N, u0, u1, n0, n1, pw, pd, sf: 3, ring, house: null }; plotFrames.push(fr);
      const sf = clamp(pd * 0.2, 2.2, 4.5), ss = clamp(pw * 0.12, 0.9, 1.8), sr = clamp(pd * 0.1, 1.2, 2.6); fr.sf = sf;
      let W = pw - 2 * ss, D = Math.min(pd - sf - sr, 13);
      const area = p.area || pw * pd;
      if (W < 3 || D < 3 || area < 40) return;
      // a house always stands fully inside its plot: for plots trimmed to the boundary (not rectangles) the box is shrunk and shifted until all its corners
      // and edge mid-points are inside the plot outline
      const um0 = (u0 + u1) / 2; let nm0 = n1 - sf - D / 2, uShift = 0, okFit = false;
      const polyIn = { outer: ring }, at = (du, dn) => [U[0] * du + N[0] * dn, U[1] * du + N[1] * dn];
      const boxIn = (cu, cn, w, d) => { for (const fu of [-0.5, 0, 0.5]) for (const fn of [-0.5, 0, 0.5]) if (!inPoly(at(cu + fu * w, cn + fn * d), polyIn)) return false; return true; };
      for (let k = 0; k < 14 && !okFit; k++) {
        for (const sh of [0, -1, 1, -2, 2, -3, 3]) { if (boxIn(um0 + sh, nm0, W, D)) { uShift = sh; okFit = true; break; } }
        if (!okFit) { W *= 0.9; D *= 0.92; nm0 = n1 - sf - D / 2; if (W < 3 || D < 3) return; }
      }
      if (!okFit) return;
      const r = ((hashStr(p.id || String(idx)) % 1000) / 1000);
      const floors = area < 90 ? 1 : (r < 0.72 ? 2 : 3);
      const hgt = floors * 3.1 + 0.25;
      const um = um0 + uShift, nm = nm0; fr.house = { um, nm, W, D };
      const px = U[0] * um + N[0] * nm, py = U[1] * um + N[1] * nm;
      const hc = hashStr('c' + (p.id || idx)), col = WALLS[hc % WALLS.length], rcol = ROOFS[(hc >>> 4) % ROOFS.length];
      const y0 = H.plot, atp = (du, dn) => [px + U[0] * du + N[0] * dn, py + U[1] * du + N[1] * dn];
      // house families: traditional (tiled / pitched), modern cube (stacked boxes, cantilever, timber panel), terrace house (set-back upper floor with pergola)
      const ar = (hc >>> 8) % 10, arch = (area < 90 || W < 5) ? 0 : ar < 4 ? 0 : ar < 8 ? 1 : 2;
      const winOff = []; // front-facade offset for the windows of each floor (m beyond the ground-floor wall)
      if (arch === 0) {
        hb.box(G.box, M.bldg, px, py, y0, W, hgt, D, beta, col, own);
        if (r > 0.5) hb.box(G.box, M.roofC, px, py, y0 + hgt, W + 0.5, 0.3, D + 0.5, beta, rcol, own);
        else hb.put(G.prism, M.roofC, px, py, y0 + hgt + 0.9, W + 0.5, 1.8, D + 0.5, beta, rcol, own);
        for (let f = 0; f < floors; f++) winOff.push(0);
      } else if (arch === 1) { // modern cube
        const mc = MODERN[hc % MODERN.length], mc2 = MODERN[(hc >>> 3) % MODERN.length], side = (hc >>> 2) & 1 ? 1 : -1;
        hb.box(G.box, M.bldg, px, py, y0, W, 3.1, D, beta, mc, own);
        if (floors >= 2) {
          const uw = W * 0.8, [ux, uy] = atp(side * W * 0.1, 0.45), uh = (floors - 1) * 3.1 + 0.25;
          hb.box(G.box, M.bldg, ux, uy, y0 + 3.1, uw, uh, D + 0.9, beta, mc2, own);
          { const [tx2, ty2] = atp(side * W * 0.1 - side * uw * 0.28, D / 2 + 0.95); hb.box(G.box, M.toy, tx2, ty2, y0 + 3.1, uw * 0.26, uh - 0.3, 0.06, beta, WOOD, null); } // timber panel on the cantilevered front
          { const [tx2, ty2] = atp(side * W * 0.1, 0.45); hb.box(G.box, M.curb, tx2, ty2, y0 + 3.1 + uh, uw + 0.5, 0.16, D + 1.4, beta, TRIM, null); }
          for (let f = 0; f < floors; f++) winOff.push(f === 0 ? 0 : 0.9);
        } else { const [tx2, ty2] = atp(side * W * 0.3, D / 2 + 0.05); hb.box(G.box, M.toy, tx2, ty2, y0, W * 0.24, 3.0, 0.06, beta, WOOD, null); winOff.push(0); }
        hb.box(G.box, M.curb, px, py, y0 + 3.1 - (floors >= 2 ? 0 : 0) + (floors >= 2 ? 0 : 0), W + 0.4, 0.14, D + 0.4, beta, TRIM, null);
      } else { // terrace house: ground floor full, upper floor set back with a terrace and a timber pergola
        hb.box(G.box, M.bldg, px, py, y0, W, 3.1, D, beta, MODERN[hc % MODERN.length], own);
        if (floors >= 2) {
          const ud = D * 0.58, [ux, uy] = atp(0, -D / 2 + ud / 2), uh = (floors - 1) * 3.1 + 0.25;
          hb.box(G.box, M.bldg, ux, uy, y0 + 3.1, W, uh, ud, beta, MODERN[(hc >>> 3) % MODERN.length], own);
          { const [tx2, ty2] = atp(0, -D / 2 + ud + (D - ud) / 2); hb.box(G.box, M.curb, tx2, ty2, y0 + 3.1, W + 0.12, 0.14, D - ud + 0.12, beta, TRIM, null); } // terrace slab
          { const [tx2, ty2] = atp(0, D / 2); hb.box(G.box, M.curb, tx2, ty2, y0 + 3.24, W, 0.9, 0.1, beta, TRIM, null); }
          for (const sd of [-1, 1]) { const [tx2, ty2] = atp(sd * (W / 2 - 0.05), -D / 2 + ud + (D - ud) / 2); hb.box(G.box, M.curb, tx2, ty2, y0 + 3.24, 0.1, 0.9, D - ud, beta, TRIM, null); }
          for (let k = 0; k < 5; k++) { const [tx2, ty2] = atp(0, -D / 2 + ud + (D - ud) * (k + 0.5) / 5); hb.box(G.box, M.toy, tx2, ty2, y0 + 3.1 + 2.5, W * 0.9, 0.07, 0.12, beta, WOOD, null); }
          for (const sd of [-1, 1]) { const [tx2, ty2] = atp(sd * (W / 2 - 0.2), D / 2 - 0.2); hb.box(G.box, M.toy, tx2, ty2, y0 + 3.1, 0.1, 2.5, 0.1, beta, WOOD, null); }
          { const [tx2, ty2] = atp(0, -D / 2 + ud / 2); hb.box(G.box, M.curb, tx2, ty2, y0 + 3.1 + uh, W + 0.4, 0.14, ud + 0.4, beta, TRIM, null); }
          winOff.push(0); for (let f = 1; f < floors; f++) winOff.push(-(D - ud));
        } else { winOff.push(0); }
        hb.box(G.box, M.curb, px, py, y0 + 3.1 - 0.0, 0.01, 0.01, 0.01, beta, TRIM, null);
      }
      // windows on the front facade
      for (let f = 0; f < floors; f++) for (const s of [-1, 1]) {
        const wx = px + U[0] * s * W * 0.27 + N[0] * (D / 2 + 0.03 + winOff[f]), wy = py + U[1] * s * W * 0.27 + N[1] * (D / 2 + 0.03 + winOff[f]);
        hb.box(G.box, M.glassH, wx, wy, y0 + 0.9 + f * 3.1, Math.min(arch === 1 ? 2.0 : 1.5, W * (arch === 1 ? 0.3 : 0.22)), arch === 1 ? 1.7 : 1.2, 0.08, beta, white, null);
      }
      houseDetail({ hb, G, M, p, idx, own, U, N, beta, um, nm, W, D, y0, hgt, floors, r: arch ? 0.9 : r, arch, u0, u1, n1, pw, ring, sf, ss, px, py });
    });
    const meshes = hb.build(housesGroup, { pickList: pickables });
    plotState.houseMeshes = meshes;
    plotState.winMesh = meshes.find(m => m.material === M.glassH);
    plotState.bodyMesh = meshes.find(m => m.material === M.bldg);
  }
  // Land inside the site boundary that is not a plot, road, amenity or green (the boundary margin 'buffer' green counts as owned) is drawn in a warning hatch,
  // so a layout defect is seen on the model and never shows as bare ground or a dark hole. Pieces under 0.5 m2 (survey slack) are ignored.
  function buildUnassigned(L, sitePoly) {
    info.unassigned = { m2: 0, pieces: 0 };
    let pieces = [];
    try {
      if (unassignedFn) pieces = (unassignedFn(L) || []).filter(p => GM.polyArea(p) > 0.5); // the UI computes it once (engine geometry) so the model and the approval panel show the same land
      else {
      const owned = [];
      for (const p of L.plots || []) owned.push({ outer: GM.ccw(p.outer), holes: [] });
      for (const k of [L.roads, L.amenities, L.greens]) for (const it of k || []) if (it.polygon) owned.push(it.polygon);
      pieces = GM.diffPolys([sitePoly], GM.unionPolys(owned)).filter(p => GM.polyArea(p) > 0.5);
      }
    } catch (e) { console.warn('unassigned land', e); return; }
    if (!pieces.length) return;
    addMerged(world, pieces.map(p => GM.flatGeo(p, H.foot + 0.03)), [], M.unassigned, { cast: false, pick: false }); // drawn above the outside footpath (0.18 m), which can overlap the site edge, so the warning is never covered
    const areas = pieces.map(p => GM.polyArea(p));
    info.unassigned = { m2: areas.reduce((s, a) => s + a, 0), pieces: pieces.length };
    info.unLabels = [];
    pieces.map((p, i) => ({ p, a: areas[i] })).filter(e => e.a >= 30).sort((a, b) => b.a - a.a).slice(0, 8).forEach(({ p, a }) => {
      const pl = poleOfInaccessibility(p); info.unLabels.push({ type: 'amen', x: pl[0], y: pl[1], h: 1.2, text: 'Unassigned ' + Math.round(a) + ' m\u00b2', kind: 'warn' });
    });
  }
  const plotFrames = [], lampXY = []; let roadNet = []; // per-plot frames (for plot trees), lamp posts and the merged road network (for avenue trees)

  // ------------------------------------------------------------ outside road + surroundings
  function buildOutside(L, out) {
    const geosA = [], geosF = [];
    for (const p of out.asph) geosA.push(GM.flatGeo(p, H.asphalt));
    for (const p of out.foot) geosF.push(GM.slabGeo(p, H.foot));
    addMerged(world, geosA, [], M.townRoad, { cast: false, pick: false });   // paler than the colony's own roads: the town is only the setting
    addMerged(world, geosF, [], M.footpath, { cast: false, pick: false });
    const lb = makeBatcher();
    for (const d of out.dashes) lb.box(G.box, M.line, d.x, d.y, H.asphalt + 0.01, 3.6, 0.04, 0.24, d.ang);
    // apron edge lines: thin white strips along both sides of each gate apron
    for (const a of out.aprons) {
      const g = a.gate, tx = -g.out[1], ty = g.out[0], half = Math.max(g.width, 6) / 2 - 0.5, ang = Math.atan2(g.out[1], g.out[0]);
      const len = Math.max(1, a.len - 1.2);
      for (const s of [-1, 1]) lb.box(G.box, M.line, g.xy[0] + g.out[0] * (len / 2 + 0.2) + tx * s * half, g.xy[1] + g.out[1] * (len / 2 + 0.2) + ty * s * half, H.asphalt + 0.01, len, 0.04, 0.2, ang);
    }
    lb.build(world, { pickable: false, shadows: false });
  }

  function buildSurroundings(L, out) {
    surrGroup = new THREE.Group(); world.add(surrGroup); surrGroup.visible = showSurr;
    const plan = planSurroundings(L.site, out);
    info.sb = [info.cx - 1.8 * info.R, info.cy - 1.8 * info.R, info.cx + 1.8 * info.R, info.cy + 1.8 * info.R];   // shadows are drawn this far; the haze has begun before that
    const sb = makeBatcher(), tb = makeBatcher();
    const GREENS = ['#ffffff'].map(c => new THREE.Color(c)); // the dummy context trees outside the site are plain white massing, not coloured
    for (const l of plan.lots) sb.box(G.box, l.park ? M.surrPark : M.surrLot, l.x, l.y, 0, l.hu * 2, SURR.lotY, l.hv * 2, l.ang);
    for (const p of plan.ponds) sb.box(G.box, M.surrPond, p.x, p.y, SURR.lotY, p.hu * 2, 0.06, p.hv * 2, p.ang);
    for (const b of plan.blocks) sb.box(G.box, M.surrBldg, b.x, b.y, b.y0, b.w, Math.max(4, b.h * 0.6), b.d, b.ang, new THREE.Color(b.col[0], b.col[1], b.col[2]));
    for (const t of plan.trees) {
      tb.put(G.trunk, M.surrTrunk, t.x, t.y, t.y0 + t.s * 0.55, 1.1, t.s * 1.1, 1.1);
      tb.put(G.crown1, M.surrTree, t.x, t.y, t.y0 + t.s * 1.45, t.s, t.s * 0.92, t.s, t.pick * 6, GREENS[Math.floor(t.pick * GREENS.length) % GREENS.length]);
    }
    sb.build(surrGroup, { pickable: false }); tb.build(surrGroup, { pickable: false, shadows: false }); // context trees cast no shadow, context blocks are lower, so the outside shadow stays light
    const far = planFar(L.site), fb = makeBatcher();
    for (const s of far.ways) fb.box(G.box, M.townRoad, s.x, s.y, 0, s.len, H.asphalt, 6.5, s.ang);
    for (const b of far.blocks) fb.box(G.box, M.surrBldg, b.x, b.y, 0, b.w, b.h * 0.6, b.d, b.ang, new THREE.Color(b.s, b.s, b.s));
    fb.build(surrGroup, { pickable: false, shadows: false });
    surrGroup.traverse(o => { if (o.isMesh) o.raycast = () => {}; });
  }
  /** The land around grows paler with its distance from the colony until it is the paper itself, so the picture has no edge. One small addition to every material that reaches that far. */
  const hazeU = { at: { value: new THREE.Vector4(0, 0, 1e6, 2e6) }, tone: { value: new THREE.Color() } };
  function setHaze() {
    const P = PAL[theme], c = new THREE.Color(opts.paper?.[theme] || P.bg); c.getRGB(hazeU.tone.value, THREE.SRGBColorSpace);
    if (info) hazeU.at.value.set(info.cx, -info.cy, info.R, 0.72 * farReach(info.R));
  }
  function patchHaze(root) {
    root.traverse(o => { for (const m of [].concat(o.material || [])) {
      if (!m || m.userData?.hazed || m.isShaderMaterial || m.isSpriteMaterial || m.isLineBasicMaterial || m.isPointsMaterial) continue;
      const prev = m.onBeforeCompile, pk = m.customProgramCacheKey.bind(m), veil = m.isShadowMaterial;
      m.onBeforeCompile = (sh, r) => {
        prev?.call(m, sh, r); sh.uniforms.uHazeAt = hazeU.at; sh.uniforms.uHazeTone = hazeU.tone;
        sh.vertexShader = 'varying vec2 vHaze;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 hz = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nhz = instanceMatrix * hz;\n#endif\nvHaze = (modelMatrix * hz).xz; }');
        sh.fragmentShader = 'varying vec2 vHaze; uniform vec4 uHazeAt; uniform vec3 uHazeTone;\n' + sh.fragmentShader.replace(/}\s*$/, `float hazeD = distance(vHaze, uHazeAt.xy); float hazeF = 0.46 * smoothstep(uHazeAt.z, uHazeAt.z * 1.8, hazeD) + 0.54 * smoothstep(uHazeAt.z * 1.5, uHazeAt.w, hazeD); ${veil ? 'gl_FragColor.a *= 1.0 - hazeF;' : 'gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeTone, hazeF);'}\n}`);
      };
      m.customProgramCacheKey = () => pk() + '|haze'; m.userData = { ...m.userData, hazed: true }; m.needsUpdate = true;
    } });
  }

  /** The opening a gate really makes in a boundary edge a->c (unit u, length l): the declared gate width, widened to wherever the road itself reaches the boundary (a road meeting a slanted
   *  boundary is cut wider than its width), plus a margin for the pillars. Only searched near the gate, so a ring road that runs along the boundary does not remove the whole wall. */
  function gateOpenings(L, a, c, u, l, gts) {
    const gaps = [], roads = (L.roads || []).map(r => r.polygon);
    for (const g of gts) {
      const t = (g.xy[0] - a[0]) * u[0] + (g.xy[1] - a[1]) * u[1]; if (!(GM.distToSeg(g.xy, a, c) < 2 && t > -5 && t < l + 5)) continue;
      let g0 = t - g.width / 2 - 1.2, g1 = t + g.width / 2 + 1.2;
      for (let q = t - (g.width / 2 + 9); q <= t + (g.width / 2 + 9); q += 0.5) {
        const px = a[0] + u[0] * q, py = a[1] + u[1] * q;
        if ([[-u[1], u[0]], [u[1], -u[0]]].some(([nx, ny]) => roads.some(p => GM.inPoly([px + nx * 0.9, py + ny * 0.9], p)))) { g0 = Math.min(g0, q - 1.8); g1 = Math.max(g1, q + 1.8); }
      }
      gaps.push([g0, g1]);
    }
    return gaps;
  }

  function buildBoundaryAndGate(L) {
    const site = L.site, b = makeBatcher();
    const gates = gatesOf(site);
    const rings = [site.outer, ...(site.holes || [])];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length], dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy);
        if (l < .5) continue;
        const ux = dx / l, uy = dy / l, ang = Math.atan2(uy, ux);
        const gaps = gateOpenings(L, a, c, [ux, uy], l, gates);
        gaps.sort((p, q) => p[0] - q[0]);
        let ivs = [], cur = 0;
        for (const [g0, g1] of gaps) { if (g0 > cur) ivs.push([cur, Math.min(l, g0)]); cur = Math.max(cur, g1); }
        if (cur < l) ivs.push([cur, l]);
        ivs = ivs.filter(v => v[1] - v[0] > 0.4);
        for (const [s0, s1] of ivs) {
          const n = Math.max(1, Math.round((s1 - s0) / 9)), seg = (s1 - s0) / n;
          for (let k = 0; k < n; k++) {
            const m = s0 + seg * (k + 0.5);
            b.box(G.box, M.wall, a[0] + ux * m, a[1] + uy * m, 0, seg, 1.7, 0.28, ang);
          }
          for (let k = 0; k <= n; k++) { const m = s0 + seg * k; b.box(G.box, M.wall, a[0] + ux * m, a[1] + uy * m, 0, 0.5, 2.1, 0.5, ang); }
        }
      }
    }
    // the main entrance: two domed gate towers with a name board between them, a pedestrian arch and curved wing wall on each side,
    // a paved threshold, flag masts and a palm avenue leading in. Anything that would stand on a plot is left out.
    const onRoad = (x, y) => (L.roads || []).some(r => GM.inPoly([x, y], r.polygon));
    /** The line the entrance road really takes behind a gate: from the gate, its middle every 2 m, up to the first junction. The gate stands square to the
     *  boundary, but the road may leave it at an angle: whatever stands along the road (island, booth, palms) follows this line, not the gate. */
    const roadLine = (gx, gy, nx, ny, wd, max) => {
      const reach = wd * 0.5 + 3, side = (p, d, s) => { let r = 0; while (r < reach && onRoad(p[0] - d[1] * s * (r + 0.25), p[1] + d[0] * s * (r + 0.25))) r += 0.25; return r; };
      const mids = []; let d = [nx, ny], p = [gx + nx * 3, gy + ny * 3];
      for (let k = 0; k * 2 < max; k++) {
        if (!onRoad(p[0], p[1])) break;
        const l = side(p, d, 1), r = side(p, d, -1); if (l >= reach || r >= reach || l + r > wd * 1.3) { if (mids.length || k > 11) break; p = [p[0] + d[0] * 2, p[1] + d[1] * 2]; continue; } // a junction ends the line; the mouth of the gate may be wider
        const m = [p[0] - d[1] * (l - r) / 2, p[1] + d[0] * (l - r) / 2]; mids.push(m);
        if (mids.length > 2) { const q = mids[Math.max(0, mids.length - 5)], h = Math.hypot(m[0] - q[0], m[1] - q[1]) || 1; d = [(m[0] - q[0]) / h, (m[1] - q[1]) / h]; }
        p = [m[0] + d[0] * 2, m[1] + d[1] * 2];
      }
      if (mids.length < 4) { // a wide forecourt behind the gate: straight in, as long as a full lane stays free on both sides
        let n = 0; while (n < max && [-1, 0, 1].every(o => onRoad(gx + nx * (n + 5) - ny * o * wd / 2, gy + ny * (n + 5) + nx * o * wd / 2))) n += 1;
        return n < 12 ? null : { len: n - 2, at: (s) => ({ x: gx + nx * (s + 3), y: gy + ny * (s + 3), d: [nx, ny] }), side };
      }
      // straight road: one straight line through all the middles; a curved one keeps its curve (each point is the mean of its neighbours)
      const a = mids[0], z = mids[mids.length - 1], h = Math.hypot(z[0] - a[0], z[1] - a[1]), e = [(z[0] - a[0]) / h, (z[1] - a[1]) / h], bent = Math.max(...mids.map(m => Math.abs((m[0] - a[0]) * -e[1] + (m[1] - a[1]) * e[0])));
      const pts = bent < 0.6 ? mids.map((m, i) => { const t = h * i / (mids.length - 1); return [a[0] + e[0] * t, a[1] + e[1] * t]; }) : mids.map((m, i) => { const w = mids.slice(Math.max(0, i - 2), i + 3); return [w.reduce((s, q) => s + q[0], 0) / w.length, w.reduce((s, q) => s + q[1], 0) / w.length]; });
      const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return { len: cum[cum.length - 1], at: (s) => { let i = 0; while (i < pts.length - 2 && cum[i + 1] < s) i++; const q = pts[i], r = pts[i + 1], l = cum[i + 1] - cum[i] || 1, x = (r[0] - q[0]) / l, y = (r[1] - q[1]) / l, t = s - cum[i]; return { x: q[0] + x * t, y: q[1] + y * t, d: [x, y] }; }, side };
    };
    const openLand = (x, y) => !onRoad(x, y) && GM.inPoly([x, y], { outer: site.outer, holes: site.holes || [] }) && !(L.plots || []).some(q => GM.inPoly([x, y], { outer: q.outer, holes: [] })) && !(L.amenities || []).some(a => a.kind !== 'plaza' && GM.inPoly([x, y], a.polygon));
    const grandGate = (L, gx, gy, nx, ny, wd, accent, line) => {
      const tx = -ny, ty = nx, ang = Math.atan2(ty, tx), cream = new THREE.Color('#fff7e6'), palm = new THREE.Color('#6f9e4f');
      const at = (lat, dep) => [gx + tx * lat + nx * dep, gy + ty * lat + ny * dep];
      const free = (lat, dep) => { const p = at(lat, dep); return !(L.plots || []).some(q => GM.inPoly(p, { outer: q.outer, holes: [] })); };
      const box = (mat, lat, dep, y0, sx, sh, sz, color) => { const [x, y] = at(lat, dep); b.box(G.box, mat, x, y, y0, sx, sh, sz, ang, color); };
      const put = (geo, mat, lat, dep, yc, sx, sy, sz, color, r = ang) => { const [x, y] = at(lat, dep); b.put(geo, mat, x, y, yc, sx, sy, sz, r, color); };
      const T = wd / 2 + 2.2;
      for (const s of [-1, 1]) { // towers with a chhatri on top
        box(M.curb, s * T, 0, 0, 4.6, 0.9, 4.6); box(M.gate, s * T, 0, 0.9, 3.4, 11, 3.4);
        for (const y of [3.2, 9.2]) box(M.toy, s * T, 0, y, 3.56, 0.35, 3.56, accent);
        box(M.roof, s * T, 0, 11.9, 4.3, 0.6, 4.3);
        for (const i of [-1.2, 1.2]) for (const j of [-1.2, 1.2]) box(M.gate, s * T + i, j, 12.5, 0.35, 2.2, 0.35);
        box(M.roof, s * T, 0, 14.7, 3.3, 0.3, 3.3); put(G.sphere, M.toy, s * T, 0, 15.2, 1.35, 1.25, 1.35, accent); put(G.cone4, M.gold, s * T, 0, 17, 0.25, 1.2, 0.25);
        put(G.sphere, M.lampHead, s * T, -1.95, 6.4, 0.45, 0.45, 0.45);
      }
      box(M.gate, 0, 0, 8.2, wd + 1.4, 2.4, 2.4); box(M.toy, 0, 0, 8.65, wd - 0.8, 1.5, 2.6, cream); box(M.toy, 0, 0, 10.6, wd + 1.4, 0.35, 2.8, accent);
      for (const s of [-1, 1]) { box(M.gate, s * (wd / 2 + 0.05), 0, 6.6, 0.9, 1.6, 2.2); box(M.gate, s * (wd / 2 - 0.75), 0, 7.4, 0.8, 0.8, 2.2); } // corbels: the opening reads as an arch
      box(M.gate, 0, 0, 10.95, wd * 0.5, 1.8, 1.8); box(M.roof, 0, 0, 12.75, wd * 0.5 + 1, 0.4, 2.4);
      put(G.sphere, M.toy, 0, 0, 13.1, 1.5, 1.2, 1.0, accent); put(G.cone4, M.gold, 0, 0, 14.8, 0.25, 1.1, 0.25);
      for (const s of [-1, 1]) {
        if (free(s * (T + 4.8), 0)) { // pedestrian arch, then a wing wall that curves out to meet the road
          box(M.gate, s * (T + 4.8), 0, 0, 1.8, 6.4, 1.8); box(M.roof, s * (T + 4.8), 0, 6.4, 2.3, 0.45, 2.3); put(G.sphere, M.lampHead, s * (T + 4.8), 0, 7.2, 0.4, 0.4, 0.4);
          box(M.gate, s * (T + 2.8), 0, 4.2, 2.4, 1.1, 1.2); box(M.toy, s * (T + 2.8), 0, 5.3, 2.4, 0.3, 1.35, accent);
          for (let k = 0; k < 4; k++) { const lat = s * (T + 6.9 + k * 2.4), dep = -0.18 * k * k; if (!free(lat, dep)) break;
            box(M.gate, lat, dep, 0, 2.5, 3.4 - k * 0.45, 0.8); box(M.roof, lat, dep, 3.4 - k * 0.45, 2.6, 0.22, 1.05);
            const bed = dep + 1.6; if (!free(lat, bed) || (L.roads || []).some(r => GM.inPoly(at(lat, bed), r.polygon))) continue; // planters stand behind the wall, inside the colony: never on the public road
            box(M.curb, lat, bed, 0, 2.2, 0.55, 1); put(G.sphere, M.crown, lat, bed, 0.85, 0.6, 0.5, 0.55, palm); }
        }
        if (line) for (let d = 5; d <= Math.min(line.len, 42); d += 6) { // palms stand beside the entrance road, on its verge or on the gate court: never on a road, a plot or a garden
          const q = line.at(d), w = line.side([q.x, q.y], q.d, s) + 1.3, x = q.x - q.d[1] * s * w, y = q.y + q.d[0] * s * w; if (!openLand(x, y)) continue;
          b.box(G.box, M.trunk, x, y, 0, 0.35, 5.4, 0.35, 0); b.put(G.sphere, M.crown, x, y, 5.7, 1.9, 0.6, 1.9, 0, palm); b.put(G.sphere, M.crown, x, y, 6.3, 0.9, 0.55, 0.9, 0, palm); }
        if (openLand(...at(s * (T + 3), 6))) { box(M.roof, s * (T + 3), 6, 0, 0.16, 10, 0.16); box(M.toy, s * (T + 3) + s * 0.95, 6, 8.9, 1.8, 1, 0.08, accent); }
      }
      for (const d of [-2.6, 0, 2.6]) box(M.toy, 0, d, 0.07, wd, 0.03, 1.5, cream); // paved threshold across the gate road
    };
    // gate markers: twin pillars + lintel + coloured band + guard cabin + boom, one per entrance (primary = orange, others = blue)
    for (const g of gates) {
      const [gx, gy] = g.xy, [nx, ny] = g.normal, tx = -ny, ty = nx, wd = g.width, ang = Math.atan2(ty, tx);
      const half = wd / 2 + 1.1, accent = new THREE.Color(g.primary ? '#e8590c' : '#1c7ed6');
      const prim = !!g.primary && wd >= 8.5; // the MAIN gate of a township: see grandGate
      const line = roadLine(gx, gy, nx, ny, wd, prim ? 48 : 40);
      if (prim) grandGate(L, gx, gy, nx, ny, wd, accent, line);
      else {
        for (const s of [-1, 1]) {
          const px = gx + tx * s * half, py = gy + ty * s * half;
          b.box(G.box, M.gate, px, py, 0, 1.9, 6.4, 1.9, ang); b.box(G.box, M.roof, px, py, 6.4, 2.5, 0.4, 2.5, ang);
          b.put(G.sphere, M.lampHead, px, py, 7.1, 0.4, 0.4, 0.4);
        }
        b.box(G.box, M.gate, gx, gy, 5.6, wd + 2.6, 0.9, 1.2, ang);
        b.box(G.box, M.toy, gx, gy, 6.5, wd + 2.6, 0.55, 1.3, ang, accent);
      }
      // guard cabin + boom: the cabin stands on the kerb side of the gate road (never on a plot), the boom bar reaches from it across the lane
      const cs = wd / 2 + 1.9, cxg = gx + tx * cs + nx * 4.5, cyg = gy + ty * cs + ny * 4.5; // beside the pillar, outside the carriageway and its footpath
      if (prim) { // one booth on the median island (guard sees both lanes), a boom over each lane
        const bx = gx + nx * 5.2, by = gy + ny * 5.2, lane = (wd - 2.4) / 2;
        b.box(G.box, M.bldg, bx, by, 0, 2.0, 3.0, 2.4, ang); b.box(G.box, M.glass, bx, by, 1.2, 2.06, 1.3, 2.46, ang); b.box(G.box, M.roof, bx, by, 3.0, 4.8, 0.25, 3.6, ang); b.box(G.box, M.toy, bx, by, 3.25, 4.8, 0.15, 3.6, ang, accent);
        for (const sgn of [-1, 1]) b.box(G.box, M.toy, bx + tx * sgn * (1.2 + (lane - 0.8) / 2), by + ty * sgn * (1.2 + (lane - 0.8) / 2), 1.0, lane - 0.8, 0.12, 0.12, ang, accent);
      } else {
        b.box(G.box, M.bldg, cxg, cyg, 0, 2.0, 2.6, 2.0, ang);
        b.box(G.box, M.roof, cxg, cyg, 2.6, 2.5, 0.22, 2.5, ang);
        { const bl = wd / 2 - 1.2; b.box(G.box, M.toy, gx + tx * (cs - 1.0 - bl / 2) + nx * 4.5, gy + ty * (cs - 1.0 - bl / 2) + ny * 4.5, 1.0, bl, 0.12, 0.12, ang, accent); } // the boom reaches from the cabin over the entering lane only
      }
      // entrance road: two lanes (in / out) split by a planted, kerbed island with a few trees, as on every township gate. It lies along the middle of the road and ends before the first junction
      const s0 = prim ? 0 : 6, mLen = line ? Math.min(prim ? 34 : 26, line.len - s0 - 2, (g.len == null ? 60 : g.len) - 14) : 0;
      if (wd >= 8.5 && mLen >= 8) {
        const leaf = new THREE.Color('#8fb26a'), n = Math.ceil(mLen / 2), l = mLen / n;
        for (let k = 0; k < n; k++) { const q = line.at(s0 + l * (k + 0.5)), a = Math.atan2(q.d[1], q.d[0]); b.box(G.box, M.curb, q.x, q.y, 0, l + 0.1, 0.22, 2.4, a); b.box(G.box, M.crown, q.x, q.y, 0.22, l + (k && k < n - 1 ? 0.1 : -0.25), 0.12, 1.9, a, leaf); }
        for (let k = 0; k < Math.floor((mLen - (prim ? 6 : 0)) / 7); k++) { const q = line.at(s0 + (prim ? 9 : 3.5) + k * 7), a = Math.atan2(q.d[1], q.d[0]); b.box(G.box, M.trunk, q.x, q.y, 0.3, 0.3, 2.2, 0.3, a); b.put(G.sphere, M.crown, q.x, q.y, 3.6, 1.7, 1.7, 1.7, 0, leaf); }
      }
    }
    b.build(world, { pickable: false });
  }

  function buildTrees(L, keepouts) {
    const tb = makeBatcher(), cb = makeBatcher();
    const GREENS = ['#ffffff', '#e4f1d4', '#d2e6bc', '#f2f2c8', '#c9dfb0', '#eef6df'].map(c => new THREE.Color(c));
    const PINES = ['#9fb69a', '#8aa88a', '#b3c7a6'].map(c => new THREE.Color(c));
    // One overlap grid for every class of tree, filled in priority order: plot trees (Rule 67), avenue trees, then parks / greens.
    const grid = makeTreeGrid(8), cnt = { plot: 0, avenue: 0, park: 0 };
    const treeAt = (x, y, base, s, buf, cls, pine = null) => {
      if (pine == null) pine = buf ? rnd() < 0.5 : rnd() < 0.15;
      if (!grid.tryAdd(x, y, crownR(s, pine))) return false; // two crowns never overlap
      tb.box(G.trunk, M.trunk, x, y, base, 1, s * 1.1, 1);
      if (pine) {
        const c = PINES[Math.floor(rnd() * PINES.length)];
        cb.put(G.cone8, M.pine, x, y, base + s * 1.2, s * 0.8, s * 1.6, s * 0.8, 0, c);
        cb.put(G.cone8, M.pine, x, y, base + s * 1.9, s * 0.56, s * 1.3, s * 0.56, 0, c);
      } else {
        const n = 1 + Math.floor(rnd() * 2.2);
        for (let i = 0; i < n; i++) {
          const a = rnd() * 6.28, d = (i ? 0.5 : 0) * s, r = s * (i ? 0.62 + rnd() * 0.2 : 1);
          cb.put(G.crown, M.crown, x + Math.cos(a) * d, y + Math.sin(a) * d, base + s * 1.45 + i * s * 0.1, r, r * 0.92, r, rnd() * 3, GREENS[Math.floor(rnd() * GREENS.length)]);
        }
      }
      cnt[cls]++; return true;
    };
    // 1. plot trees: 1 per 100 m2 of plot, in the front strip beside the gate (at most 60 % of the cap)
    if (opts.plotTrees) for (const t of planPlotTrees(plotFrames, rnd)) { if (cnt.plot >= TREE_CAP * 0.6) break; treeAt(t.x, t.y, H.plot, t.s, false, 'plot', false); }
    plotFrames.length = 0;
    // 2. avenue trees: one side of the road, one per ~7 m, none in junction mouths / in front of gates / on lamp posts (at most 30 % of the cap)
    {
      const plotGates = []; for (const p of L.plots || []) if (p.frontEdge) plotGates.push([(p.frontEdge[0][0] + p.frontEdge[1][0]) / 2, (p.frontEdge[0][1] + p.frontEdge[1][1]) / 2]);
      let av = []; try { av = planAvenue(roadNet, { lamps: lampXY, plotGates, siteGates: gatesOf(L.site), spacing: 7, rnd }); } catch (e) { console.warn('avenue trees', e); }
      const room = Math.max(0, Math.floor(TREE_CAP * 0.9) - cnt.plot), keep = av.length > room * 0.9 ? Math.max(1, Math.floor(TREE_CAP * 0.3)) : av.length, stride = av.length / Math.max(1, Math.min(av.length, keep));
      for (let i = 0; i < av.length; i += stride) { const t = av[Math.floor(i)]; treeAt(t.x, t.y, H.foot, t.s, false, 'avenue', false); }
    }
    // 3. parks and greens
    const areas = []; // {poly, every, minD, avoid}
    for (const a of L.amenities || []) if (a.kind === 'park') areas.push({ poly: a.polygon, every: 52, minD: 1.5, keep: true });
    for (const g of (L.greens || []).filter(g => g.kind !== 'buffer' && g.kind !== 'leftover')) areas.push({ poly: g.polygon, every: g.kind === 'strip' ? 38 : 70, minD: 1.6, keep: false, buffer: false });
    let est = 0; for (const a of areas) est += GM.polyArea(a.poly) / a.every;
    const budget = Math.max(150, TREE_CAP - cnt.plot - cnt.avenue);
    const fct = est > budget ? est / budget : 1;
    for (const a of areas) {
      const every = a.every * fct, cell = Math.sqrt(every);
      const [bx0, by0, bx1, by1] = bbox(a.poly.outer);
      const tall = a.buffer ? 2.6 : 2.2;
      for (let gx = bx0 + cell / 2; gx < bx1; gx += cell) for (let gy = by0 + cell / 2; gy < by1; gy += cell) {
        const p = [gx + (rnd() - 0.5) * cell * 0.8, gy + (rnd() - 0.5) * cell * 0.8];
        if (!inPoly(p, a.poly) || distToPoly(p, a.poly) < a.minD) continue;
        if (a.keep && inKeepout(p, keepouts)) continue;
        if (cnt.plot + cnt.avenue + cnt.park >= TREE_CAP) continue;
        treeAt(p[0], p[1], H.green, tall + rnd() * 2.0, a.buffer, 'park');
      }
    }
    info.trees = { ...cnt, total: cnt.plot + cnt.avenue + cnt.park };
    tb.build(treesGroup, { pickable: false }); cb.build(treesGroup, { pickable: false });
  }

  // ------------------------------------------------------------ plot colouring / highlight
  const _c = new THREE.Color(), _h = new THREE.Color();
  function plotBaseColor(p, out) {
    const k = PAL[theme].kind;
    out.set(p.corner ? k.resC : p.onPark ? k.resP : k.res);
    const v = (hashStr(p.typeId || 'A') % 5 - 2) * 0.012; out.offsetHSL(0, 0, v);
    return out;
  }
  function paintPlot(i) {
    const ps = plotState; if (!ps) return;
    const p = ps.plots[i], P = PAL[theme];
    plotBaseColor(p, _c);
    if (tintFn) { const c = tintFn(p); if (c) _c.set(c); }
    if (statusFn) { // status = a second colour channel on top of the base: available keeps its colour, booked / sold / hold are tinted; a filter greys out the rest
      const st = statusFn(p) || 'available';
      if (st !== 'available' && STATUS_COL[st]) _c.lerp(_h.set(STATUS_COL[st]), 0.8);
      if (statusFilter && !statusFilter.has(st)) _c.lerp(_h.set(theme === 'night' ? '#23262b' : '#e6e5e1'), 0.8);
    }
    if (hlPlotId === p.id) _c.lerp(_h.set(P.hl), 0.5);
    if (hoverOwner && hoverOwner.kind === 'plot' && hoverOwner.item === p) _c.lerp(_h.set(P.hover), 0.38);
    if (selOwner && selOwner.kind === 'plot' && selOwner.item === p) _c.lerp(_h.set(P.accent), 0.62);
    const [s, c] = ps.ranges[i], arr = ps.colorAttr.array;
    for (let k = 0; k < c; k++) { arr[(s + k) * 3] = _c.r; arr[(s + k) * 3 + 1] = _c.g; arr[(s + k) * 3 + 2] = _c.b; }
  }
  function recolorPlots(only) {
    if (!plotState) return;
    if (only) { for (const i of only) if (i != null && i >= 0) paintPlot(i); } else for (let i = 0; i < plotState.plots.length; i++) paintPlot(i);
    plotState.colorAttr.needsUpdate = true; dirty = true;
  }
  const idxOf = o => (o && o.kind === 'plot' && plotState ? plotState.index.get(o.item.id) : null);

  /** A road is selected together with every road joined to it: the connected piece of the merged road network it lies on. */
  function joinedRoads(item) {
    const own = item.polygon; if (!own || !roadNet?.length) return own;
    let best = own, most = 0;
    for (const part of roadNet) { const big = GM.offsetPoly(part, 0.3)[0]; const n = big ? own.outer.filter(p => inPoly(p, big)).length : 0; if (n > most) { most = n; best = part; } }
    return best;
  }
  const shapeOf = (o) => (o.kind === 'road' ? joinedRoads(o.item) : o.item.polygon);
  function ringsOf(o) {
    if (!o) return [];
    if (o.kind === 'plot') return [o.item.outer];
    const poly = shapeOf(o); return poly ? [poly.outer, ...(poly.holes || [])] : [];
  }
  function outlineHeight(o) { return o.kind === 'plot' ? H.plot + 0.05 : o.kind === 'amenity' ? padHeight(looksLike(o.item)) + 0.06 : o.kind === 'road' ? H.foot + 0.06 : H.green + 0.06; }
  function camDist() { return camera.position.distanceTo(controls.target); }
  function setOutline(slot, o, mat) {
    let m = slot === 'hover' ? hoverMesh : slot === 'sel' ? selMesh : hlMesh;
    if (m) { m.geometry.dispose(); scene.remove(m); m = null; }
    if (o) {
      const w = clamp(camDist() * 0.0022, 0.3, 1.5) * (slot === "sel" ? 1.35 : 1);
      m = new THREE.Mesh(GM.ribbonGeo(ringsOf(o), w, outlineHeight(o) + (slot === 'sel' ? 0.02 : 0)), mat);
      m.renderOrder = 20 + (slot === 'sel' ? 1 : 0); m.raycast = () => {}; scene.add(m);
    }
    if (slot === 'hover') hoverMesh = m; else if (slot === 'sel') selMesh = m; else hlMesh = m;
    dirty = true;
  }

  // ------------------------------------------------------------ theme / lights
  function fitShadow() {
    if (!info) return;
    const P = PAL[theme];
    let az = theme === 'day' ? 0.5 : -0.9, el = theme === 'day' ? 0.72 : 0.8;
    let dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    if (localSun && theme === 'day') {
      // solar position: latitude 23.2 N (central India), today's date, solar time = the clock; outside 8:00-17:30 the nearest usable hour is taken so shadows stay readable
      const now = new Date(), n = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5), phi = 23.2 * Math.PI / 180;
      const dec = -23.44 * Math.PI / 180 * Math.cos(2 * Math.PI / 365 * (n + 10));
      const hr = Math.min(17.5, Math.max(8, now.getHours() + now.getMinutes() / 60)), H = (hr - 12) * 15 * Math.PI / 180;
      let se = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H); se = Math.max(0.2, se); const e2 = Math.asin(se);
      let ca = (Math.sin(dec) - se * Math.sin(phi)) / (Math.cos(e2) * Math.cos(phi)); ca = Math.max(-1, Math.min(1, ca));
      const azN = H > 0 ? 2 * Math.PI - Math.acos(ca) : Math.acos(ca); // from north, clockwise (east = +x, north = +y of the plan = -z in the scene)
      const azP = azN - northRad; // the same bearing seen from the plan's +y, which lies at northRad from true north
      dir = new THREE.Vector3(Math.sin(azP) * Math.cos(e2), Math.sin(e2), -Math.cos(azP) * Math.cos(e2));
    }
    const c = T(info.cx, info.cy, 0), r = (showSurr && info.sb ? info.R * 1.7 : info.R * 1.2) + 30;
    sun.position.copy(c).addScaledVector(dir, r * 3); sun.target.position.copy(c);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    const cam = sun.shadow.camera;
    cam.position.copy(sun.position); cam.lookAt(c); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    let l = 1e9, rr = -1e9, b = 1e9, t = -1e9, n = 1e9, f = -1e9; const v = new THREE.Vector3();
    const sb = showSurr && info.sb ? info.sb : [info.x0 - 4, info.y0 - 4, info.x1 + 4, info.y1 + 4], hMax = showSurr && info.sb ? 34 : 22;
    for (const x of [sb[0], sb[2]]) for (const y of [sb[1], sb[3]]) for (const h of [-1, hMax]) {
      v.set(x, h, -y).applyMatrix4(cam.matrixWorldInverse);
      l = Math.min(l, v.x); rr = Math.max(rr, v.x); b = Math.min(b, v.y); t = Math.max(t, v.y); n = Math.min(n, -v.z); f = Math.max(f, -v.z);
    }
    Object.assign(cam, { left: l, right: rr, bottom: b, top: t, near: Math.max(1, n - 10), far: f + 10 }); cam.updateProjectionMatrix();
    sun.color.set(P.sun); sun.intensity = P.sunI;
    shadowDirty = true;
  }
  function applyThemeState() {
    const P = PAL[theme];
    scene.background = new THREE.Color(opts.paper?.[theme] || P.bg); setHaze();
    if (SURR_FOG && !opts.paper) { if (!fog) { fog = new THREE.Fog(P.bg, 1e5, 2e5); scene.fog = fog; } fog.color.set(P.bg); }
    for (const [m, key] of themed) m.color.set(P[key]);
    for (const k in kindMat) kindMat[k].color.set(P.kind[k === 'buffer' ? 'buffer' : k]);
    M.asphalt.color.set(P.kind.road); M.townRoad.color.set(theme === 'night' ? '#2b2e33' : '#c3c1bd'); M.footpath.color.set(P.foot); M.paving.color.set(P.foot); M.soil.color.set(P.soil);
    M.plot.color.set('#ffffff'); M.toy.color.set(theme === 'night' ? '#b8b8b8' : '#ffffff');
    M.selLine.color.set(P.accent); M.hoverLine.color.set(P.hover); M.hlLine.color.set(P.hl);
    M.glow.color.set(P.lampHead);
    hemi.color.set(P.sky); hemi.groundColor.set(P.skyGround); hemi.intensity = P.hemiI;
    sun.color.set(P.sun); sun.intensity = P.sunI;
    if (nightGroup) nightGroup.visible = theme === 'night';
    // windows: lit / dark at night
    const wm = plotState && plotState.winMesh;
    if (wm) {
      const c = new THREE.Color();
      for (let i = 0; i < wm.count; i++) {
        const lit = (Math.imul(i + 7, 2654435761) >>> 0) % 100 < 52;
        if (theme === 'night') c.set(lit ? '#ffffff' : '#262c35'); else c.setRGB(0.94 + (i % 5) * 0.015, 0.94 + (i % 4) * 0.015, 1);
        wm.setColorAt(i, c);
      }
      wm.instanceColor.needsUpdate = true;
    }
    recolorPlots();
    if (hoverOwner) setOutline('hover', hoverOwner, M.hoverLine);
    dirty = true;
  }
  function applyHouseVisibility() { if (housesGroup) housesGroup.visible = showHouses; shadowDirty = true; dirty = true; }

  // ------------------------------------------------------------ camera
  function freeSize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 600, i = insets || {};
    return { w, h, fw: Math.max(100, w - (i.left || 0) - (i.right || 0)), fh: Math.max(100, h - (i.top || 0) - (i.bottom || 0)) };
  }
  function applyViewOffset() {
    const { w, h } = freeSize(), i = insets || {};
    if (insets) camera.setViewOffset(w, h, ((i.right || 0) - (i.left || 0)) / 2, ((i.bottom || 0) - (i.top || 0)) / 2, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  function fitRadius() {
    const { h, fw, fh } = freeSize(), t0 = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const t = Math.min(t0 * fh / h, t0 * fw / h);
    return (info.R * (showSurr ? 1.08 : 1.04)) / Math.sin(Math.atan(t));
  }
  function poseFor(name) {
    const c = T(info.cx, info.cy, 0), r = fitRadius();
    if (name === 'top') return { t: c, az: 0, pol: 0.0001, r: r * 0.93 };
    if (name === 'entry' && layout.site.entry && layout.site.entry.xy) {
      const e = layout.site.entry, [nx, ny] = e.normal || [0, 1];
      const tgt = T(e.xy[0] + nx * 32, e.xy[1] + ny * 32, 3);
      const eye = T(e.xy[0] - nx * 58, e.xy[1] - ny * 58, 15);
      const off = eye.clone().sub(tgt), sp = new THREE.Spherical().setFromVector3(off);
      return { t: tgt, az: sp.theta, pol: sp.phi, r: sp.radius };
    }
    return { t: c, az: -0.62, pol: 0.97, r };
  }
  // the eye-level gate view uses a wide lens (human eye: about 70 deg vertical); every other view and locate use the normal narrow lens
  function setFov(f) { if (camera.fov !== f) { camera.fov = f; camera.updateProjectionMatrix(); } }
  function goView(name, instant) {
    if (!info) return;
    setFov(opts.fov);
    const dest = poseFor(name === 'entry' && !(layout.site.entry && layout.site.entry.xy) ? 'iso' : name);
    const off = camera.position.clone().sub(controls.target), sp = new THREE.Spherical().setFromVector3(off);
    anim = { from: { t: controls.target.clone(), az: sp.theta, pol: sp.phi, r: sp.radius }, to: dest, t0: performance.now(), dur: instant ? 0 : 950, name };
    controls.minDistance = 12; controls.maxDistance = fitRadius() * (showSurr ? 1.9 : 3.2); controls.maxPolarAngle = 1.45; // (gateView lowers the minimum distance and lifts the polar limit; every other view puts them back)
    if (instant) stepAnim(performance.now() + 1);
    dirty = true;
  }
  /** Turns the view until true north points up; the place looked at, the zoom and the tilt stay as they are. */
  function northUp() {
    if (!info) return;
    const t = controls.target.clone(), sp = new THREE.Spherical().setFromVector3(camera.position.clone().sub(t)), from = { t, az: controls.getAzimuthalAngle(), pol: sp.phi, r: sp.radius };
    anim = { from, to: { ...from, az: northRad }, t0: performance.now(), dur: 600, name: sp.phi > 1.5 ? 'gate' : 'north' }; dirty = true;
  }
  // Eye-level view of one gate: the camera stands 8 m OUTSIDE the gate at 1.6 m height and looks straight in along the gate's axis. g.normal points into the site.
  // The orbit target is 6 m inside the gate (14 m from the eye), so a drag turns the head about that point; the polar limit is lifted to the horizon for this view.
  // 'arrive' stands 36 m outside and 10 m up, looking slightly down: the whole gate and the first street are in the picture instead of its pillars.
  function gateView(i, how) {
    if (!info || !layout) return false;
    const gs = gatesOf(layout.site); if (!gs.length) return false;
    const g = gs[i == null ? Math.max(0, gs.findIndex(x => x.primary)) : clamp(i | 0, 0, gs.length - 1)], [nx, ny] = g.normal;
    if (mode === 'plan') { mode = '3d'; lockForMode(); }
    const far = how === 'arrive', out = far ? 36 : 8, into = far ? 10 : 6;
    const eye = T(g.xy[0] - nx * out, g.xy[1] - ny * out, far ? 10 : 1.6), tgt = T(g.xy[0] + nx * into, g.xy[1] + ny * into, far ? 5 : 1.6);
    const sp = new THREE.Spherical().setFromVector3(eye.clone().sub(tgt));
    const cur = camera.position.clone().sub(controls.target), cs = new THREE.Spherical().setFromVector3(cur);
    const maxD = fitRadius() * 3.2; setFov(far ? 48 : 70); controls.maxPolarAngle = Math.PI / 2; controls.minDistance = 4; controls.maxDistance = maxD;
    anim = { from: { t: controls.target.clone(), az: cs.theta, pol: cs.phi, r: cs.radius }, to: { t: tgt, az: sp.theta, pol: sp.phi, r: sp.radius }, t0: performance.now(), dur: 1100, name: 'gate' };
    dirty = true; return true;
  }
  function stepAnim(now) {
    const a = anim; if (!a) return;
    const k = a.dur ? ease(Math.min(1, (now - a.t0) / a.dur)) : 1;
    let da = a.to.az - a.from.az; da = Math.atan2(Math.sin(da), Math.cos(da));
    const t = a.from.t.clone().lerp(a.to.t, k), az = a.from.az + da * k, pol = a.from.pol + (a.to.pol - a.from.pol) * k;
    const r = Math.exp(Math.log(a.from.r) + (Math.log(a.to.r) - Math.log(a.from.r)) * k);
    const s = new THREE.Spherical(r, clamp(pol, 0.0001, a.name === 'gate' ? Math.PI / 2 : 1.5), az);
    controls.target.copy(t); camera.position.setFromSpherical(s).add(t); camera.lookAt(t);
    if (k >= 1) { anim = null; controls.update(); }
    dirty = true;
  }
  function lockForMode() {
    const plan = mode === 'plan';
    controls.enableRotate = !plan;
    controls.mouseButtons = { LEFT: plan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: plan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }

  // ------------------------------------------------------------ picking
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function ownerOfHit(h) {
    const ud = h.object.userData;
    if (h.instanceId != null) return (ud.owners && ud.owners[h.instanceId]) || null;
    if (ud.pick) { const cum = ud.pick.cum, f = h.faceIndex; let lo = 0, hi = cum.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > f) hi = mid; else lo = mid + 1; } return ud.pick.owners[lo]; }
    return null;
  }
  function pickAt(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables.filter(m => m.visible && (m.parent ? m.parent.visible : true)), false);
    for (const h of hits) { const o = ownerOfHit(h); if (o) return o; }
    return null;
  }
  const payload = (o, ev) => {
    const r = canvas.getBoundingClientRect();
    const p = { kind: o.kind, item: o.item, screenX: ev.clientX - r.left, screenY: ev.clientY - r.top, clientX: ev.clientX, clientY: ev.clientY };
    if (o.kind === 'plot') p.plot = o.item;
    return p;
  };
  function processHover(ev) {
    const o = pickAt(ev.clientX, ev.clientY);
    const changed = !(o === hoverOwner || (o && hoverOwner && o.item === hoverOwner.item));
    if (changed) {
      const prev = idxOf(hoverOwner); hoverOwner = o;
      setOutline('hover', o && !(selOwner && (o.item === selOwner.item || (o.kind === 'road' && selOwner.kind === 'road' && shapeOf(o) === shapeOf(selOwner)))) ? o : null, M.hoverLine);   // no hover line over the roads already selected
      recolorPlots([prev, idxOf(o)]);
      canvas.style.cursor = o ? 'pointer' : '';
    }
    if (hoverCb) { if (o) hoverCb(payload(o, ev)); else if (changed) hoverCb(null); }
  }
  let downPos = null;
  canvas.addEventListener('pointermove', e => { if (e.buttons) return; pendingPtr = e; });
  canvas.addEventListener('pointerleave', () => {
    pendingPtr = null;
    if (hoverOwner) { const prev = idxOf(hoverOwner); hoverOwner = null; setOutline('hover', null); recolorPlots([prev]); canvas.style.cursor = ''; if (hoverCb) hoverCb(null); }
  });
  canvas.addEventListener('pointerdown', e => { downPos = [e.clientX, e.clientY, e.button]; });
  canvas.addEventListener('pointerup', e => {
    if (!downPos || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]); downPos = null;
    if (moved > 5) return;
    const o = pickAt(e.clientX, e.clientY);
    selectOwner(o);
    if (clickCb) clickCb(o ? payload(o, e) : null);
  });
  // Selection look: the selected item (plot / garden / amenity / road) keeps its full colour and outline; everything else - plots, roads, greens, buildings,
  // trees and the surrounding city - turns to white / grey shades. Done with one shader tweak on every material (uniform uGray), so nothing is hidden or rebuilt.
  let focusGroup = null, heatGroup = null; const grayU = { value: 0 };
  function clearHeat() {
    if (!heatGroup) return;
    heatGroup.traverse(o => o.material?.map?.dispose()); disposeGroup(heatGroup); scene.remove(heatGroup); heatGroup = null;
  }
  function patchGray(root) {
    root.traverse(o => {
      const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of ms) {
        if (!m || m.userData?.grayPatched || m.userData?.noGray || m.isShaderMaterial || m.isSpriteMaterial || m.isLineBasicMaterial || m.isPointsMaterial) continue;
        const prev = m.onBeforeCompile, pk = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : null;
        m.onBeforeCompile = (sh, r) => {
          if (prev) prev.call(m, sh, r);
          sh.uniforms.uGray = grayU;
          sh.fragmentShader = 'uniform float uGray;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
            'gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114)) * 0.5 + 0.46), uGray);\n#include <dithering_fragment>');
        };
        m.customProgramCacheKey = () => (pk ? pk() : '') + '|gray';
        m.userData = { ...(m.userData || {}), grayPatched: true }; m.needsUpdate = true;
      }
    });
  }
  function applyFocus() {
    if (focusGroup) { disposeGroup(focusGroup); scene.remove(focusGroup); focusGroup = null; }
    const o = selOwner, on = !!o && !!layout;
    if (on) patchGray(scene);
    grayU.value = (on && selGray) || heatGroup ? 1 : 0; dirty = true;
    if (!on) return;
    focusGroup = new THREE.Group(); scene.add(focusGroup);
    const P = PAL[theme], mat = (c) => { const m = new THREE.MeshLambertMaterial({ color: c, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -6 }); m.userData = { noGray: true }; return m; };
    const put = (geo, c) => { const m = new THREE.Mesh(geo, mat(c)); m.raycast = () => {}; m.receiveShadow = true; focusGroup.add(m); return m; };
    if (o.kind === 'plot') {
      const ps = plotState, i = ps ? ps.plots.indexOf(o.item) : -1, c = new THREE.Color(P.kind.res);
      if (i >= 0) { plotBaseColor(o.item, c); c.lerp(new THREE.Color(P.accent), 0.55); }
      put(GM.slabGeo({ outer: GM.ccw(o.item.outer), holes: [] }, H.plot + 0.04), c);
    } else if (o.kind === 'road') {
      put(GM.flatGeo(shapeOf(o), H.foot + 0.04), P.kind.road);
    } else if (o.kind === 'amenity') {
      const key = onLawn(o.item) ? 'green' : AMEN_KIND[looksLike(o.item)] || 'amenity';
      put(GM.slabGeo(o.item.polygon, padHeight(looksLike(o.item)) + 0.04), P.kind[key] || P.kind.amenity);
      const mb2 = makeBatcher(); for (const a of o.item.parts || [o.item]) buildMass(a.kind, a, { b: mb2, G, M, rnd, keepouts: [] }); mb2.build(focusGroup, { pickable: false });
      focusGroup.traverse(m => { if (m.isMesh && !m.userData.own) { m.raycast = () => {}; m.material = (Array.isArray(m.material) ? m.material : [m.material]).map(x => { const cl = x.clone(); cl.userData = { noGray: true }; return cl; }); if (m.material.length === 1) m.material = m.material[0]; } });
    } else if (o.item.polygon) {
      put(GM.slabGeo(o.item.polygon, H.green + 0.04), P.kind.green);
    }
    // A translucent column of light over the selected item: it stays visible from any angle and through houses / trees, and on a big road it shows its whole extent.
    const poly2 = o.kind === 'plot' ? { outer: GM.ccw(o.item.outer), holes: [] } : shapeOf(o);
    if (poly2) {
      const bm = new THREE.MeshBasicMaterial({ color: P.accent, transparent: true, opacity: o.kind === 'road' ? 0.16 : 0.28, depthWrite: false }); bm.userData = { noGray: true };
      const beam = new THREE.Mesh(GM.slabGeo(poly2, o.kind === 'road' ? 2 : 9), bm); beam.raycast = () => {}; beam.renderOrder = 5; focusGroup.add(beam);
    }
  }
  function selectOwner(o) {
    clearLocate();
    const prev = idxOf(selOwner); selOwner = o;
    applyFocus();
    setOutline('sel', o, M.selLine);
    if (hoverOwner && o && hoverOwner.item === o.item) setOutline('hover', null);
    recolorPlots([prev, idxOf(o)]);
  }

  // ------------------------------------------------------------ locate: fly to a group of items and outline them (approval checklist "locate")
  let locMesh = null, locTimer = 0;
  function clearLocate() { clearTimeout(locTimer); if (locMesh) { disposeMesh(locMesh); locMesh = null; dirty = true; } }
  function ringsOfRef(r) {
    if (r.xy) { const [x, y] = r.xy, rad = r.r || 6, ring = []; for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2; ring.push([x + Math.cos(a) * rad, y + Math.sin(a) * rad]); } return [ring]; }
    const it = r.item || r;
    if (r.kind === 'plot') return it.outer ? [it.outer] : [];
    return it.polygon ? [it.polygon.outer, ...(it.polygon.holes || [])] : [];
  }
  /** near: closest camera distance in metres; mark: draw the pink outline */
  function locate(refs, { near = 48, mark = true } = {}) {
    clearLocate(); setFov(opts.fov); controls.maxPolarAngle = 1.45; controls.minDistance = 12;
    const rings = (refs || []).flatMap(ringsOfRef).filter(r => r && r.length >= 3);
    if (!rings.length || !info) return false;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const rad = Math.max(16, Math.hypot(x1 - x0, y1 - y0) / 2), c = T((x0 + x1) / 2, (y0 + y1) / 2, 0);
    const off = camera.position.clone().sub(controls.target), sp = new THREE.Spherical().setFromVector3(off);
    const to = { t: c, az: sp.theta, pol: clamp(sp.phi, 0.45, 1.05), r: clamp(rad * 3.1, near, Math.max(near, fitRadius())) };
    anim = { from: { t: controls.target.clone(), az: sp.theta, pol: sp.phi, r: sp.radius }, to, t0: performance.now(), dur: 900, name: 'locate' };
    dirty = true; if (!mark) return true;
    const w = clamp(Math.max(to.r, camDist()) * 0.003, 0.5, 2.4);
    locMesh = new THREE.Mesh(GM.ribbonGeo(rings, w, H.plot + 0.1), M.locLine); locMesh.renderOrder = 22; locMesh.raycast = () => {}; scene.add(locMesh);
    locTimer = setTimeout(clearLocate, 12000); dirty = true; return true;
  }

  // ------------------------------------------------------------ labels overlay
  const _v = new THREE.Vector3();
  function drawLabels(shot) {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = renderer.getPixelRatio();
    if (!shot && (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr))) { overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr); }
    if (shot) octx.setTransform(shot.k, 0, 0, shot.k, -shot.x * shot.k, -shot.y * shot.k); else { octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, w, h); }
    if (!showLabels || !layout || !info) return;
    const night = theme === 'night';
    octx.textAlign = 'center'; octx.textBaseline = 'middle'; octx.lineJoin = 'round';
    const proj = (x, y, hh) => { _v.set(x, hh, -y).project(camera); if (_v.z > 1) return null; const sx = (_v.x + 1) / 2 * w, sy = (1 - _v.y) / 2 * h; return (sx < -40 || sy < -20 || sx > w + 40 || sy > h + 20) ? null : [sx, sy]; };
    // Tiers: priority classes are placed in this order and never moved - gate / entry (0), amenity names (1), the selected / hovered plot (2), outside-road
    // tags (3), plot numbers (4). A label is drawn only if it overlaps nothing placed before it. Distance LOD: far = classes 0-2 only, mid = plot numbers of the
    // active block only, near = every plot number that fits. A plot number also needs the plot to be at least 1.2 x as wide on screen as the text.
    const placer = makePlacer(4), dist = mode === 'plan' ? camera.position.y : camDist(), tier = tierOf(dist, info.R);
    const pill = (d) => {
      octx.font = '600 11px system-ui, sans-serif';
      const s = proj(d.x, d.y, d.h); if (!s) return;
      const tw = octx.measureText(d.text).width + 16, th = 20, r = [s[0] - tw / 2, s[1] - th / 2, s[0] + tw / 2, s[1] + th / 2];
      if (!placer.fits(r)) return;
      placer.add(r);
      octx.fillStyle = night ? 'rgba(18,22,28,.88)' : 'rgba(255,255,255,.92)'; octx.strokeStyle = night ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.14)'; octx.lineWidth = 1;
      octx.beginPath(); octx.roundRect(r[0], r[1], tw, th, 10); octx.fill(); octx.stroke();
      octx.fillStyle = night ? '#f1ead9' : '#222'; octx.fillText(d.text, s[0], s[1] + 0.5);
    };
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), floor = mode === 'plan' ? 15 : 20;
    const actItem = (selOwner && selOwner.kind === 'plot' ? selOwner.item : null), hovItem = (hoverOwner && hoverOwner.kind === 'plot' ? hoverOwner.item : null);
    const activeBlock = (actItem || hovItem || {}).block;
    const plotLabel = (p, px, s, force) => {
      const fs = clamp(px * 0.36, 9, 15), txt = String(p.id).replace(/^P-0*/, ''), big = px > 70 && p.area;
      octx.font = `${force ? 700 : 600} ${fs}px system-ui, sans-serif`;
      const tw = octx.measureText(txt).width + 4;
      if (!force && px < tw * 1.2) return;
      const r = [s[0] - tw / 2, s[1] - fs * 0.6, s[0] + tw / 2, s[1] + (big ? fs * 1.7 : fs * 0.6)];
      if (!force && !placer.fits(r)) return;
      placer.add(r);
      octx.lineWidth = 3; octx.strokeStyle = night ? 'rgba(8,10,14,.85)' : 'rgba(255,255,255,.9)'; octx.fillStyle = night ? '#f1ead9' : '#2a2a28';
      octx.strokeText(txt, s[0], s[1]); octx.fillText(txt, s[0], s[1]);
      if (big) { octx.font = `500 ${Math.max(8, fs - 3)}px system-ui, sans-serif`; const t2 = areaText(p.area); octx.strokeText(t2, s[0], s[1] + fs); octx.fillText(t2, s[0], s[1] + fs); }
    };
    const polePt = (p) => (p._pole || (p._pole = poleOfInaccessibility({ outer: p.outer }, 0.3)));
    const pxOf = (p, pt) => { const dx = pt[0] - camera.position.x, dy = H.plot - camera.position.y, dz = -pt[1] - camera.position.z, dd = mode === 'plan' ? camera.position.y : Math.hypot(dx, dy, dz); return { px: Math.min(p.w || 9, p.d || 15) * (h / 2) / (tanH * dd), dd }; };
    const defs = labelDefs.map(d => ({ d, pri: priorityOf(d.kind) }));
    // class 0 and 1: gates, then amenity names
    for (const { d } of defs) if (d.kind === 'gate') pill(d);
    const eye = mode !== 'plan' && camera.position.y < 6; // eye level (gate view): amenity names only within 60 m, the rest would hang in the sky
    for (const { d } of defs) if (d.kind !== 'gate' && d.kind !== 'road-out' && !(eye && Math.hypot(d.x - camera.position.x, d.y + camera.position.z) > 60)) pill(d);
    // class 2: the selected / hovered plot, always shown
    const forced = [actItem, hovItem].filter((p, i, a) => p && a.indexOf(p) === i);
    if (plotState) for (const p of forced) { const pt = polePt(p), s = proj(pt[0], pt[1], H.plot + 0.2); if (s) plotLabel(p, Math.max(pxOf(p, pt).px, 24), s, true); }
    // class 3: outside-road tags (not in the overview)
    if (tier !== 'far') for (const { d } of defs) if (d.kind === 'road-out') pill(d);
    // class 4: plot numbers, nearest first
    if (plotState && tier !== 'far' && !eye) { // (no plot numbers at eye level: they would hang in the air along the horizon)
      const cands = [];
      for (const p of plotState.plots) {
        if (forced.includes(p) || (tier === 'mid' && (activeBlock == null || p.block !== activeBlock))) continue;
        if (!p._c) p._c = centroid(p.outer);
        const { px, dd } = pxOf(p, p._c); if (px < floor) continue;
        cands.push({ p, px, dd });
      }
      cands.sort((a, b) => a.dd - b.dd);
      for (const { p, px } of cands) { const pt = polePt(p), s = proj(pt[0], pt[1], H.plot + 0.2); if (s) plotLabel(p, px, s, false); }
    }
  }

  /** what lies far from the colony is out of focus, as in a photograph: two soft layers over the picture, open around the colony */
  const soft = !opts.soft ? [] : [[1.4, 1, 1.35], [3.5, 1.4, 2.4]].map(([px, a, b]) => { const d = document.createElement('div'); Object.assign(d.style, { position: 'absolute', inset: '0', pointerEvents: 'none', backdropFilter: `blur(${px}px)`, webkitBackdropFilter: `blur(${px}px)` }); container.insertBefore(d, overlay); return { d, a, b, was: '' }; });
  function softenFar() {
    if (!soft.length) return; const w = container.clientWidth, h = container.clientHeight, far = info && showSurr && mode !== 'plan';
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, whole = far;
    if (far) for (let i = 0; i < 12 && whole; i++) { const t = (i * Math.PI) / 6; _v.set(info.cx + Math.cos(t) * info.R, 0, -info.cy + Math.sin(t) * info.R).applyMatrix4(camera.matrixWorldInverse); if (_v.z > -camera.near) { whole = false; break; } _v.applyMatrix4(camera.projectionMatrix); const x = (_v.x + 1) * w / 2, y = (1 - _v.y) * h / 2; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (const s of soft) {
      const rx = (x1 - x0) / 2, ry = (y1 - y0) / 2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sees = whole && [[0, 0], [w, 0], [0, h], [w, h]].some(([x, y]) => Math.hypot((x - cx) / rx, (y - cy) / ry) > s.a);      // nothing far in the picture: no layer to pay for
      const m = sees ? `radial-gradient(ellipse ${rx.toFixed(0)}px ${ry.toFixed(0)}px at ${cx.toFixed(0)}px ${cy.toFixed(0)}px,transparent ${s.a * 100}%,#000 ${s.b * 100}%)` : ''; if (m === s.was) continue;
      s.was = m; s.d.style.display = m ? '' : 'none'; if (m) { s.d.style.maskImage = m; s.d.style.webkitMaskImage = m; }
    }
  }

  // ------------------------------------------------------------ resize / loop
  function resize() {
    const w = container.clientWidth || 800, h = container.clientHeight || 600;
    renderer.setSize(w, h, false); camera.aspect = w / h; applyViewOffset(); dirty = true;
    if (fitPending && canvas.clientWidth && info) { fitPending = false; goView(mode === 'plan' ? 'top' : 'iso', true); }
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null; if (ro) ro.observe(container);
  // Adaptive clip planes (plain depth buffer, no logarithmic depth): everything in the model is lower than ~36 m, so nothing can be nearer to the camera than
  // its height above the ground minus that; near follows that distance (never less than distance / 60), far follows the distance and the site size.
  let lastNear = 0, lastFar = 0;
  const fitPlanes = () => {
    const d = camDist(), diag = info ? info.R * 2 : 0;
    const near = clamp(Math.max(d / 60, (camera.position.y - 36) * 0.8), 1, d * 0.6), far = Math.max(600, d * 8 + diag * 2);
    if (Math.abs(near - lastNear) > lastNear * 0.05 || Math.abs(far - lastFar) > lastFar * 0.05) { lastNear = camera.near = near; lastFar = camera.far = far; camera.updateProjectionMatrix(); }
  };
  controls.addEventListener('change', () => { dirty = true; if (info) { const m = info.R * 0.6; controls.target.x = clamp(controls.target.x, info.x0 - m, info.x1 + m); controls.target.z = clamp(controls.target.z, -info.y1 - m, -info.y0 + m); } });

  function render() {
    fitPlanes(); renderer.info.reset();
    if (fog && info) { const d = camDist(); fog.near = d + info.R * 1.6; fog.far = d + info.R * 5.2; }
    if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }
    renderer.render(scene, camera);
    drawLabels(); softenFar();
    const az = controls.getAzimuthalAngle();
    if (northEl) northEl.style.transform = `rotate(${az - northRad}rad)`; // needle and the letter N turn together
    if (northCb) northCb(az); if (cameraCb) cameraCb({ azimuth: az, polar: controls.getPolarAngle(), distance: camDist(), mode });
  }
  let padCb = null; // game controller: the camera moves inside gamepad.js, the buttons are handled by the page (onPad)
  const pad = createPad({ controls, camera, action: (n) => (padCb ? padCb(n) : null), notify: (m) => padCb && padCb('say:' + m) });
  function frame(now) {
    if (disposed) return; raf = requestAnimationFrame(frame);
    if (pendingPtr) { const e = pendingPtr; pendingPtr = null; if (!anim) processHover(e); }
    if (anim) stepAnim(now); else { if (pad.update(now)) dirty = true; if (controls.update()) dirty = true; }
    if (dirty) { dirty = false; if (canvas.clientWidth) render(); }
  }

  // ------------------------------------------------------------ init
  lockForMode(); resize();
  camera.position.set(200, 200, 200); controls.update();
  applyThemeState();
  raf = requestAnimationFrame(frame);

  // ------------------------------------------------------------ API
  return {
    clickCentre() { const r = canvas.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = !!pickAt(x, y), o = { clientX: x, clientY: y, button: 0, buttons: 1, bubbles: true, pointerId: 1 }; canvas.dispatchEvent(new PointerEvent('pointerdown', o)); canvas.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); return hit; },
    onPad(cb) { padCb = typeof cb === 'function' ? cb : null; },
    setLayout(l) { if (l) { northRad = (l.site?.northDeg || 0) * Math.PI / 180; build(l); } },
    setNorth(deg) { northRad = (+deg || 0) * Math.PI / 180; if (info) fitShadow(); shadowDirty = true; dirty = true; },
    setTheme(t) { theme = t === 'night' ? 'night' : 'day'; fitShadow(); applyThemeState(); },
    setMode(m) { mode = m === 'plan' ? 'plan' : '3d'; lockForMode(); goView(mode === 'plan' ? 'top' : 'iso'); },
    setLabels(b) { showLabels = !!b; dirty = true; },
    setAreaText(fn) { areaText = fn; dirty = true; },
    setSelectGray(b) { selGray = !!b; },
    setPlotTint(fn) { tintFn = typeof fn === 'function' ? fn : null; recolorPlots(); },
    setPlotStatus(fn) { statusFn = typeof fn === 'function' ? fn : null; recolorPlots(); },
    setStatusFilter(set) { statusFilter = set && set.size ? set : null; recolorPlots(); },
    locateItems(refs, how) { return locate(refs, how); }, clearLocate,
    setHouses(b) { showHouses = !!b; applyHouseVisibility(); },
    setLocalSun(b) { localSun = !!b; fitShadow(); shadowDirty = true; dirty = true; },
    /** Road usage heat map: { canvas, box } is a smooth field laid flat over the site; { items: [{ polygon, color }] } colours the road pieces flat.
     * null removes it. The rest of the model turns grey while it is on, so the colours read. */
    setRoadHeat(hm) {
      clearHeat();
      if (hm) {
        heatGroup = new THREE.Group(); scene.add(heatGroup);
        const add = (geo, opts) => {
          const m = new THREE.MeshBasicMaterial({ toneMapped: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -8, ...opts }); m.userData = { noGray: true };
          const mesh = new THREE.Mesh(geo, m); mesh.raycast = () => {}; mesh.renderOrder = 3; heatGroup.add(mesh); return mesh;
        };
        if (hm.canvas) {
          const tex = new THREE.CanvasTexture(hm.canvas); tex.colorSpace = THREE.SRGBColorSpace;
          const { minx, maxx, miny, maxy } = hm.box, geo = new THREE.PlaneGeometry(maxx - minx, maxy - miny);
          geo.rotateX(-Math.PI / 2); geo.translate((minx + maxx) / 2, H.plot + 0.1, -(miny + maxy) / 2);
          add(geo, { map: tex, transparent: true, depthWrite: false });
        } else for (const it of hm.items || []) add(GM.flatGeo(it.polygon, H.foot + 0.03), { color: it.color });
        patchGray(scene);
      }
      grayU.value = heatGroup || (selGray && selOwner && layout) ? 1 : 0;
      dirty = true;
    },
    setSurroundings(b) { showSurr = !!b; if (surrGroup) surrGroup.visible = showSurr; fitShadow(); dirty = true; },
    setView(name, instant) { if (name === 'top') { mode = 'plan'; } else if (mode === 'plan') { mode = '3d'; } lockForMode(); goView(name, instant); },
    setUnassignedProvider(fn) { unassignedFn = typeof fn === 'function' ? fn : null; },
    gates() { return layout ? gatesOf(layout.site).map((g, i) => ({ index: i, label: g.label, primary: g.primary, xy: g.xy, normal: g.normal })) : []; },
    gateView(i, how) { return gateView(i, how); },
    setInsets(i) { insets = i; applyViewOffset(); dirty = true; },
    highlightPlot(id) {
      const prev = hlPlotId != null && plotState ? plotState.index.get(hlPlotId) : null; hlPlotId = id == null ? null : id;
      const i = id != null && plotState ? plotState.index.get(id) : null;
      setOutline('hl', i != null ? { kind: 'plot', item: plotState.plots[i] } : null, M.hlLine);
      recolorPlots([prev, i]);
    },
    selectPlot(id) { const i = id != null && plotState ? plotState.index.get(id) : null; selectOwner(i != null ? { kind: 'plot', item: plotState.plots[i] } : null); },
    onPlotHover(cb) { hoverCb = cb; }, onPlotClick(cb) { clickCb = cb; },
    onHover(cb) { hoverCb = cb; }, onClick(cb) { clickCb = cb; },
    /** where a spot of the plan is on the screen now, in pixels of the page; null when it is behind the camera */
    screenOf(x, y, h = 0) { const r = canvas.getBoundingClientRect(); _v.set(x, h, -y).project(camera); return _v.z > 1 ? null : [r.left + (_v.x + 1) / 2 * r.width, r.top + (1 - _v.y) / 2 * r.height]; },
    onNorth(cb) { northCb = cb; }, onCameraChange(cb) { cameraCb = cb; },
    resize,
    screenshot() {
      render();
      const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; const x = c.getContext('2d');
      x.drawImage(canvas, 0, 0); x.drawImage(overlay, 0, 0, c.width, c.height); return c.toDataURL('image/png');
    },
    /** the view of now as a large picture (long side in pixels), without the empty paper around the colony; it does not depend on the size of the screen. Returns a canvas */
    picture(long = 4096, whole = false) {
      render();
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = renderer.getPixelRatio(), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
      // what is drawn at all: everything that is not the paper colour of the corners
      let box = [0, 0, w, h]; c.width = w; c.height = h; x.drawImage(canvas, 0, 0, w, h); if (showLabels) x.drawImage(overlay, 0, 0, w, h);
      const d = x.getImageData(0, 0, w, h).data, at = (px, py) => (py * w + px) * 4, same = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]) < 10;
      if (!whole && [at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)].every((i) => same(i, 0))) {
        let x0 = w, y0 = h, x1 = 0, y1 = 0; for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (!same(at(px, py), 0)) { if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
        const m = Math.max(x1 - x0, y1 - y0) * 0.04; if (x1 > x0) box = [Math.max(0, x0 - m), Math.max(0, y0 - m), Math.min(w, x1 + m), Math.min(h, y1 + m)];
      }
      const bw = box[2] - box[0], bh = box[3] - box[1], k = Math.min(long, renderer.capabilities.maxTextureSize) / Math.max(bw, bh), v = camera.view?.enabled ? camera.view : { offsetX: 0, offsetY: 0 }, size = sun.shadow.mapSize.x;
      const shade = (n) => { if (sun.shadow.mapSize.x === n) return; sun.shadow.mapSize.set(n, n); sun.shadow.map?.dispose(); sun.shadow.map = null; shadowDirty = true; };
      const [ox, oy] = [v.offsetX, v.offsetY], live = octx;
      try {
        shade(Math.min(8192, renderer.capabilities.maxTextureSize)); renderer.setPixelRatio(1); renderer.setSize(Math.round(bw * k), Math.round(bh * k), false);
        camera.setViewOffset(w, h, ox + box[0], oy + box[1], bw, bh); render();
        c.width = canvas.width; c.height = canvas.height; x.drawImage(canvas, 0, 0);
        applyViewOffset(); octx = x; drawLabels({ k, x: box[0], y: box[1] });
      } finally { octx = live; shade(size); renderer.setPixelRatio(dpr); resize(); render(); }
      return c;
    },
    stats() { return { ...renderer.info.render, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, plots: plotState ? plotState.plots.length : 0, pickables: pickables.length, trees: info && info.trees ? info.trees.total : 0, unassigned: info && info.unassigned ? info.unassigned : { m2: 0, pieces: 0 }, near: camera.near, far: camera.far }; },
    get domElement() { return canvas; },
    three: { scene, camera, renderer, controls, sun, hemi },
    dispose() {
      disposed = true; cancelAnimationFrame(raf); if (ro) ro.disconnect();
      clearLayout(); controls.dispose();
      Object.values(G).forEach(g => g.dispose()); glowGeo.dispose(); glowTex.dispose();
      Object.values(M).forEach(m => m.dispose && m.dispose());
      renderer.dispose(); renderer.forceContextLoss();
      canvas.remove(); overlay.remove(); if (northEl) northEl.remove();
    },
  };
}
