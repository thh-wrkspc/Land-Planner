import { ringArea, ensureCCW } from './util.js';
import site from '../../samples/sample_site.json';
// Built-in sample land, invented (metres, counter-clockwise, y up). Edge i = outer[i] -> outer[i+1].
export const SAMPLES = [
  (() => {
    const mx = Math.min(...site.outer.map((p) => p[0])), my = Math.min(...site.outer.map((p) => p[1])), move = (r) => r.map(([x, y]) => [x - mx, y - my]);
    return { id: 'SAMPLE', name: 'Sample site', outer: ensureCCW(move(site.outer)), entry: null, roadSideEdges: site.roadSideEdges, context: { roads: site.roads.map((r) => ({ ...r, path: move(r.path) })) } };
  })(),
].map((s) => ({ ...s, area: ringArea(s.outer) }));
