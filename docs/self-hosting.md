# Self-hosting

**The app has no sign-in of its own.** Anyone who can open it can read, change and delete every project. On a server it must stand behind a proxy that asks for a password.

1. Install Node.js 20.19 or newer and MongoDB. MongoDB should answer only to the server itself.
2. Get the code, then run `npm ci` and `npm run build`.
3. Copy `.env.example` to `.env` and set `ALLOWED_HOSTS` to your domain name. Requests for other names are refused.
4. Run `node server/index.mjs` under a process manager, for example systemd or pm2, so that it starts again after a restart.
5. Put a proxy with HTTPS and a password in front. The app listens on `127.0.0.1` only.

An example for nginx, inside a `server` block that already has a certificate:

```nginx
location / {
  auth_basic "Land Planner";
  auth_basic_user_file /etc/nginx/planner.htpasswd;
  proxy_pass http://127.0.0.1:5173;
  proxy_set_header Host $host;
  client_max_body_size 30m;
}
```

The layouts are calculated in the visitor's browser, so the server needs little power. Back up the MongoDB database: it holds all projects.

If you run a changed version only for your own use, GPL-3.0 does not ask you to publish it. The browser part is sent to every visitor, though, so give your visitors the source of the version they use.
