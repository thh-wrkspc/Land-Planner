# Security

## Reporting a weakness

Please do not open a public issue. On GitHub open the **Security** tab of this repository and choose **Report a vulnerability**. Say what is possible, how to repeat it and which version you used.

Only the newest version is repaired.

## What to know when you run it

- The app has **no sign-in**. It listens on your own computer only. On a server it needs a proxy with a password; see [docs/self-hosting.md](docs/self-hosting.md).
- Keys belong in `.env`, which git ignores. If a key ever gets into a commit, make a new key; deleting the commit is not enough.
- Drawings are read in the browser. They leave your computer only if you set up Cloudinary or a remote MongoDB.
- Finding north sends the place you enter to OpenStreetMap servers. A short map link is also opened at Google.
