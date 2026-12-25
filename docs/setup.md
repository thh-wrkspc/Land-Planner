# Setup

## Saving projects: MongoDB

1. Install [MongoDB Community Server](https://www.mongodb.com/docs/manual/installation/) and start it, or use an existing MongoDB.
2. Copy `.env.example` to `.env`. For a MongoDB on the same computer the values there already fit.
3. Start the app. The window says `MongoDB connected (land_planner)`.

There is no Save button. A change is saved within a few seconds. Making new plans keeps the former plans in the history, ten sets for each project.

## Storing files: Cloudinary (optional)

With Cloudinary, the drawing you gave and the files of the last plans are stored with the project.

1. In the Cloudinary console open **Settings > API Keys** and copy the line that begins with `cloudinary://`.
2. Put it in `.env` as `CLOUDINARY_URL=...` and restart the app.

- The app writes only to its own folder, `land-planner` unless you set `CLOUDINARY_FOLDER`. It deletes only files it uploaded itself, so the account can be shared with other projects.
- Files are uploaded as private. A download link works for five minutes.
- The keys stay on the server and never reach the browser.

## Common problems

| What you see | What to do |
|---|---|
| `Port 5173 is busy` | Another program uses the port. Stop it, or set `PORT` in `.env` |
| `MongoDB not reachable` | Start the MongoDB service, or check `MONGODB_URI` |
| A page without a style, or an old one | Run `npm run build` and reload |
| The land has the wrong size | Correct it with the pencil at **Land size**. The unit named in a drawing is sometimes wrong |
| The wrong outline was read | Choose another outline on the same page, or export only the boundary as a DXF |
