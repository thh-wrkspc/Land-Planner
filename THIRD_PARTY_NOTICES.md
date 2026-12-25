# Third-party notices

Land Planner is copyright © 2026 The Hustle House and is published under [GPL-3.0](LICENSE). It uses the work of others:

| Part | What it does here | Licence | Source |
|---|---|---|---|
| [@mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web), from [GNU LibreDWG](https://www.gnu.org/software/libredwg/) | Reads DWG files, in the browser | GPL-3.0 | npm, built into `public/dist` and `public/wasm` |
| [three.js](https://github.com/mrdoob/three.js) | The 3D model, in the browser | MIT, © three.js authors | npm, built into `public/dist` |
| [clipper-lib](https://www.npmjs.com/package/clipper-lib) | Geometry of shapes, in the browser | Boost Software License 1.0, © Angus Johnson; JavaScript version © Timo | npm, built into `public/dist` |
| [mongodb](https://github.com/mongodb/node-mongodb-native) | Saving projects, on the server | Apache-2.0 | npm |
| [cloudinary](https://github.com/cloudinary/cloudinary_npm) | Storing files, on the server | MIT, © Cloudinary Ltd. | npm |
| [esbuild](https://github.com/evanw/esbuild) | Building the page | MIT | npm, development only |

These packages bring further packages under the MIT, Apache-2.0 and BSD licences. The full texts are in each package's folder in `node_modules` after `npm install`.

**Because the DWG reader is under GPL-3.0, this project as a whole is too.**

## Map data

Roads used for finding north come from [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, under the [Open Database License](https://opendatacommons.org/licenses/odbl/). No map data is stored in this repository.
