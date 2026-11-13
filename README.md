# Sleutel

A self-hosted AI chat web app (installable as a PWA). It talks to **Claude, ChatGPT, DeepSeek** or a local
OpenAI-compatible model, and syncs chats, projects and settings across devices. It runs on a VPS behind
**Cloudflare Access**, which handles sign-in.

## How it fits together

```
browser (index.html PWA)
   │  model calls go straight from the browser to the provider (with your own API keys)
   │  /api/*, /share/*
   ▼
nginx_schreiffaut_webserver  ──►  sleutel_api  (Node, port 8787, volume sleutel_data)
                                     │  private network sleutel_internal + shared token
                                     ▼
                                  sleutel_runner (Node, port 8790, has the Docker socket)
                                     │  starts one container per chat
                                     ▼
                                  sleutel-sandbox containers (network sleutel_sandbox, firewalled)
```

| Path | What it is |
|---|---|
| `index.html` | The whole front end in one file (matches what is live): chat UI, settings, provider and model picker, projects, Markdown rendering, export to .docx/HTML, sharing, scheduled tasks, sandbox tool. |
| `web/` | PWA bits: `manifest.webmanifest`, service worker `sw.js`, icons. |
| `api/server.js` | Sync API with no dependencies. It checks the Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) and stores data per e-mail under `/data`. |
| `runner/runner.js` | Sandbox runner. It talks to the Docker Engine over the unix socket and runs the model's shell commands in throw-away containers. |
| `sandbox/Dockerfile` | The "computer" the model gets: Debian + Python (numpy, pandas, matplotlib…), Node, pandoc, ImageMagick, etc. |
| `install.sh` | One-shot installer/updater for the VPS (see below). |

## API (`api/server.js`)

Every route except `/health` and `GET /share/*` requires a valid Cloudflare Access token. Write requests must also send
`x-sleutel: 1` and a JSON content type, as a CSRF guard.

| Route | Purpose |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/me` | Signed-in e-mail |
| `GET /api/sync`, `POST /api/batch` | Fetch and upload chats |
| `PUT /api/settings`, `PUT /api/projects` | Store settings / projects |
| `GET /api/kb` | Knowledge base (project files) |
| `POST /api/fetch` | Server-side web page fetch for the model (60/min per user, blocks private addresses) |
| `GET/PUT /api/tasks`, `POST /api/tasks/:id/run` | Scheduled prompts (hourly/daily/weekdays/weekend, time-zone aware). They run on the server and append the answer to a chat. |
| `GET /api/shares`, `POST /api/share`, `DELETE /api/share/:id` | Public read-only share links |
| `GET /share/:id` | Public shared-chat page (needs a Cloudflare Access *Bypass* rule for `/share` and `/icons`) |
| `POST /api/sandbox/{run,file,stop,status}` | Proxy to the sandbox runner |

Environment: `CF_TEAM_DOMAIN`, `CF_ACCESS_AUD` (required), `ALLOWED_EMAILS`, `RUNNER_URL`, `RUNNER_TOKEN`,
`SITE_ANTHROPIC_KEY` (optional server-side fallback key for scheduled tasks), `MAX_BODY_MB`, `DATA_DIR`,
`DEV_EMAIL` (local testing only: skips auth).

## Sandbox security

- Each sandbox runs as non-root uid 1000 with all capabilities dropped, `no-new-privileges` set and a read-only root filesystem. Its working folders are RAM disks.
- Memory, CPU and process counts are limited. At most `MAX_PER_USER` sandboxes per user, and each is removed after `IDLE_MIN` idle minutes.
- With internet turned on, a sandbox can reach the public internet only. The `sleutel-sandbox-fw` systemd unit adds iptables rules that block private ranges and the VPS itself.
- Only the runner has the Docker socket. Only `sleutel_api` can reach the runner, and it must present the shared token.

## Deploy

On the VPS, as root:

```bash
bash install.sh <Cloudflare Access AUD tag of the "sleutel" app>
```

The script backs up the current page, nginx config and data volume to `/root/plugin-updates/sleutel-<timestamp>`. It then:

1. Builds the images `sleutel-api`, `sleutel-runner` and `sleutel-sandbox`.
2. Creates the sandbox network and firewall, then generates the runner token in `/root/.sleutel-runner-token`.
3. Restarts the `sleutel_runner` and `sleutel_api` containers.
4. Writes the nginx vhost and copies in the front-end files.
5. Runs smoke checks.

> **Warning: the live server has drifted from `install.sh`.** Production runs an "Anthropic included" mode:
> nginx has a `location /anthropic/` block that proxies to `api.anthropic.com` and adds a site-wide `x-api-key`,
> and `sleutel_api` runs with `-e SITE_ANTHROPIC_KEY=...`. `install.sh` creates neither, so running it as-is
> would overwrite the nginx config and drop the key. Add both by hand (never commit the key).
>
> Updating only the front end does not need `install.sh`; copy the page into the nginx container:
> `docker exec -i nginx_schreiffaut_webserver sh -c 'cat > /usr/share/nginx/html/sleutel/index.html' < index.html`

## Local testing

```bash
cd api && DEV_EMAIL=me@example.com DATA_DIR=./data node server.js
```

## Keyboard shortcuts

Press `?` or `Ctrl+/` in the app for the list: `Ctrl+Shift+O` new chat, `Ctrl+K` search, `Ctrl+B` sidebar,
`Ctrl+U` attach, `Ctrl+Shift+;` copy last reply, `Ctrl+Shift+E` edit last message, `Ctrl+End` jump to latest,
`Esc` (in the message box) stops a reply.
