# Land Planner

Give it a piece of land and it plans a plotted colony on it: plots, roads, gates, gardens and facilities. It makes several different layouts, shows each one in 3D, and checks it against the rules of the state.

It runs on your own computer. The layouts are made by geometry and rules, without any AI service.

![A colony planned on an invented piece of land](docs/images/colony.jpg)

## What it does

- **Reads your land** from a DWG or DXF file, or from its corners typed in. The lengths of the sides can be corrected afterwards.
- **Makes up to ten layouts** of different kinds: straight streets, curved streets, a round centre, one long garden, several small gardens. Fewer fit on very small land.
- **Places the facilities** you choose, such as gardens, a play area, clubhouse, temple, shops, sewage plant and sub-station, and any of your own with its size.
- **Checks the rules**: road widths, open space, plot sizes and more, for twelve Indian states. Each check names its source and says when something is not known.
- **Shows it in 3D and as a flat plan**, with a heat map of how busy each road is through the day.
- **Finds north** by matching the roads in your drawing to OpenStreetMap.
- **Marks the better plots** (corner, garden, main road, east) and what they usually cost extra.
- **Exports** a brochure and a drawing set as PDF, a DXF for the architect, a plot list as CSV, and pictures.

> **Not legal or engineering advice.** Rules change and city plans can override them. An architect or town planner must check a layout before it is used for an approval, a sale or construction. [What is and is not checked](docs/rules.md)

## Start

You need [Node.js](https://nodejs.org) 20.19 or newer.

```sh
npm install
npm run build
npm start
```

Open <http://localhost:5173>. On Windows you can double-click `start.bat` instead.

No drawing at hand? Choose **New colony** and give it [`samples/site_irregular.dxf`](samples/site_irregular.dxf).

## Settings

Copy `.env.example` to `.env`. That file holds your keys and is never committed.

| Setting | What it is for | Needed? |
|---|---|---|
| `MONGODB_URI`, `MONGODB_DB` | Saving projects and their history in MongoDB | To save projects on the server |
| `CLOUDINARY_URL` | Storing the drawings and output files of a project on Cloudinary | Optional |
| `CLOUDINARY_FOLDER` | The one Cloudinary folder the app writes to | Optional, default `land-planner` |
| `PORT` | The port of the local server | Optional, default `5173` |
| `ALLOWED_HOSTS` | The domain name, when it runs on a server | Only on a server |

Without MongoDB you can still plan, look and export, but projects are not saved. Without Cloudinary everything works except storing files with a project. [Setting up both](docs/setup.md)

## Documents

| | |
|---|---|
| [Setup](docs/setup.md) | MongoDB, Cloudinary, common problems |
| [Self-hosting](docs/self-hosting.md) | Running it on a server |
| [Architecture](docs/architecture.md) | How the code is arranged and how a layout is made |
| [Rules](docs/rules.md) | The norms in use, their sources and the gaps |
| [North](docs/north.md) | How north is found from a location |
| [Usage heat map](docs/usage.md) | What the heat map means and assumes |
| [Contributing](CONTRIBUTING.md) | Reporting a problem, changing the code |
| [Security](SECURITY.md) | Reporting a weakness privately |

## Licence

Copyright © 2026 The Hustle House. Published under [GPL-3.0](LICENSE).

You may use, change and share it, also in a business. If you give a changed version to others, you must give them its source under the same licence. What you make with it, such as plans, PDFs and drawings, is yours.

The DWG reader it uses, LibreDWG, is under the same licence. The other parts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
