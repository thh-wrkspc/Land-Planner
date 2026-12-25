# Architecture

Plain JavaScript modules, no framework. `esbuild` bundles them; a small Node server delivers the page and stores projects.

| Folder | Contents |
|---|---|
| `src/engine` | Makes and checks layouts. No browser code, so it also runs in Node |
| `src/io` | Reads DWG and DXF, finds the land and north, writes DXF and PDF |
| `src/render3d` | The 3D model, with three.js |
| `src/ui` | The pages, from the first screen to the finished colony |
| `src/store` | Saving to the server from the page |
| `server` | Web server and API: projects, files, map links |
| `samples` | Invented land for trying and testing |
| `test` | Tests, for `node --test` |

## How a layout is made

1. **Brief** (`engine/brief.js`). What the user chose, with the missing values filled in: land, plot sizes, facilities, state, gates.
2. **Candidates** (`engine/rows.js`, `rowzones.js`, `rounds.js`, `layout.js`). Many layouts of different kinds are built, in several workers at once (`engine/pool.js`).
3. **Facilities and gardens** (`engine/siting.js`, `gardens.js`, `courts.js`). Shops go near the gate, noisy places away from homes, gardens within a walk.
4. **Repair** (`engine/tidy.js`, `reclaim.js`, `plotShape.js`). Left-over land is used and crooked plots are removed or straightened.
5. **Check** (`engine/compliance.js`, `rulechecks.js`). Each layout gets a list of checks with a result and a source.
6. **Choice** (`engine/index.js`, `score.js`, `designgate.js`). Layouts that break a rule go last. The best of each kind is kept, so the plans differ from each other.

The same brief always gives the same result: the engine uses no random numbers.

## Terms

- All lengths are metres and areas square metres. The page converts them for display.
- A ring is a list of `[x, y]` points, counter-clockwise, y upwards. A polygon is `{ outer, holes }`.
- Check results are `pass`, `warn`, `fail`, `info` or `unknown`. What the app cannot know is `unknown`, never a pass.

## Using the engine alone

```js
import { generate, defaultBrief } from './src/engine/index.js';

const land = [[0, 0], [150, 0], [150, 120], [0, 120]];
const brief = { ...defaultBrief(), site: { outer: land, holes: [] } };
const { variants } = await generate(brief);
console.log(variants.map((v) => [v.name, v.plots.length]));
```
