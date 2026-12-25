// Day / night palettes.
export const PAL = {
  day: {
    bg: '#e9e9e7', board: '#dbdbd8', ground: '#d9d6cd', soil: '#d6cdb9',
    surrBldg: '#f6f6f4', surrLot: '#f1f1ee', surrPark: '#ecece9', surrTree: '#ffffff', surrTrunk: '#ecebe7', surrPond: '#e2e4e5', wall: '#ffffff', fence: '#5b8e40', curb: '#f4f2ec', bldg: '#f3f0e8', roof: '#c8c2b6',
    crown: '#8fb26a', trunk: '#7a6650', gate: '#e8e4da', water: '#86b1c0', glass: '#8fa6b4', court: '#5f907b', lamp: '#d8d4ca', accent: '#e8590c', hover: '#ffffff',
    foot: '#cfcdc6', temple: '#f0e3cc', gold: '#d9b24a', courtSurf: '#4d7f6b', line: '#ffffff', sand: '#e2d3a6', tank: '#dcd8ce', tankLeg: '#b9b5ac', lampHead: '#fff2c9', boundary: '#4a5a4e', hl: '#1c7ed6', sun: '#fffbf5', sunI: 2.5, sky: '#ffffff', skyGround: '#dcdcd9', hemiI: 1.6,
    kind: { res: '#a98d6a', resC: '#bfa47e', resP: '#8c7050', road: '#8a8a86', green: '#7aac4e', buffer: '#b3b484', leftover: '#d9b596', amenity: '#dcc7a6', sport: '#5f907b', comm: '#c8a3c0', util: '#b3a7c9' },
  },
  night: {
    bg: '#090b0e', board: '#14171b', ground: '#2b3038', soil: '#3a3830',
    surrBldg: '#8a9298', surrLot: '#1d2127', surrPark: '#2a2e33', surrTree: '#9aa3a8', surrTrunk: '#6d6f71', surrPond: '#2b3238', wall: '#c9d2d0', fence: '#5a8f66', curb: '#9aa5aa', bldg: '#aeb7ba', roof: '#59626a',
    crown: '#6f8f7a', trunk: '#4a4137', gate: '#8f999d', water: '#35566a', glass: '#ffd9a0', court: '#4c8574', lamp: '#8f999d', accent: '#ffb347', hover: '#ffe6b0',
    foot: '#6c7076', temple: '#b9ab92', gold: '#ffcf5a', courtSurf: '#3b6657', line: '#dfe6e4', sand: '#7d745c', tank: '#8d9296', tankLeg: '#6c7176', lampHead: '#ffd98a', boundary: '#e6c07a', hl: '#74c0fc', sun: '#aabcff', sunI: 2.3, sky: '#b9c8f0', skyGround: '#3a4250', hemiI: 2.2,
    kind: { res: '#8b6a48', resC: '#a08058', resP: '#6f5238', road: '#4a4e54', green: '#4f8447', buffer: '#6c6f4c', leftover: '#806554', amenity: '#a08e72', sport: '#4c8574', comm: '#94708e', util: '#6f6788' },
  },
};

// amenity kind -> palette kind key
export const AMEN_KIND = {
  park: 'green', plaza: 'amenity', clubhouse: 'amenity', temple: 'amenity', commercial: 'comm', sports: 'sport', kids: 'green',
  utility: 'green', substation: 'green', school: 'amenity', community: 'amenity', ews: 'amenity', rotary: 'green',
};

// plot sales status (colour-blind-safe, Okabe-Ito based); available keeps the plot own colour
export const STATUS_COL = { booked: '#e69f00', sold: '#d55e00', hold: '#cc79a7' };
