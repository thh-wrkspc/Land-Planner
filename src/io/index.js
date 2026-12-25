// Public API of the IO layer (plain Node + browser; no fs / DOM).
//
//   import { parseDXF, pickBoundary, listCandidates, extractRoughData, writeDXF,
//            writeCSV, writeSVG, writeGeoJSON, summaryText } from './io/index.js';
//
// NOTE: ./dwg.js (LibreDWG WASM reader, owned by the lead) is intentionally NOT re-exported here so that
// this index stays loadable in plain Node without the optional '@mlightcad/libredwg-web' dependency.
export { parseDXF, decodeDXF, tessellateBulges, UNIT_TABLE, resolveUnits, guessUnits, cleanMText, cleanText } from './dxf.js';
export { pickBoundary, listCandidates, layerTier } from './boundary.js';
export { extractRoughData, isRoadLayer } from './hints.js';
export { writeDXF, DXF_LAYERS } from './dxfwrite.js';
export { writeCSV, writeSVG, writeGeoJSON, toGeoJSON, summaryText, CSV_COLUMNS, PALETTE } from './exporters.js';
