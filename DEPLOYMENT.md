# Deployment Guide

KodeKamper API is deployed with [Kamal 2](https://kamal-deploy.org/) to a VPS. **TLS terminates on host Caddy** (homelab); **kamal-proxy** routes by `Host` header over HTTP on loopback port **18080**. The Node app listens on **5000** inside the container.

## Architecture

```
Browser ──HTTPS──► Caddy (:443, Let's Encrypt)
                      │  reverse_proxy host.docker.internal:18080
                      ▼
                 kamal-proxy (ssl: false, Host-based routing)
                      │  app_port: 5000
                      ▼
                 kodekamper-api container
                      ├── MongoDB accessory (Docker network)
                      └── Redis accessory (Docker network)
```

| Component            | Production                               | Staging                               |
| -------------------- | ---------------------------------------- | ------------------------------------- |
| Kamal service        | `kodekamper-api`                         | `kodekamper-api-staging`              |
| Public host          | `kodekamper.app`                         | `staging.kodekamper.app`              |
| Config               | `config/deploy.yml`                      | `config/deploy.staging.yml`           |
| Secrets file         | `.kamal/secrets.production`              | `.kamal/secrets.staging`              |
| App `PORT`           | `5000`                                   | `5000`                                |
| Mongo (host publish) | `27019` → container `27017`              | `27018` → container `27017`           |
| Redis (host publish) | `6381` → container `6379`                | `6380` → container `6379`             |
| Uploads volume       | `/srv/www/production/kodekamper/uploads` | `/srv/www/staging/kodekamper/uploads` |

> **Important:** `kamal deploy` does **not** start MongoDB/Redis. Boot accessories first (see [Initial deployment](#initial-deployment-first-time-on-a-server)).

> **TLS:** `proxy.ssl: false` in deploy configs. Do **not** expect Let's Encrypt from kamal-proxy. HTTPS is provided by Caddy on the same host as Kamal.

## Prerequisites

### VPS

- SSH user `deploy` with Docker access
- Kamal 2.x installed locally (`gem install kamal`)
- `SERVER_IP` set in secrets (never commit real IPs to git)
- Firewall: allow **22**, **80**, **443** from the internet; accessory ports are for optional host admin access only

### Homelab Caddy (same host as Kamal)

Add site blocks in `homelab/Caddyfile` (same pattern as Kodeflash staging):

```caddy
kodekamper.app {
    reverse_proxy host.docker.internal:18080 {
        header_up Host {host}
        header_up X-Forwarded-Proto {scheme}
        header_up X-Forwarded-For {remote_host}
    }
}

staging.kodekamper.app {
    reverse_proxy host.docker.internal:18080 {
        header_up Host {host}
        header_up X-Forwarded-Proto {scheme}
        header_up X-Forwarded-For {remote_host}
    }
}
```

After updating the Caddyfile on the server:

```bash
cd /opt/homelab   # or your homelab deploy path
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
docker logs caddy --tail 50   # confirm ACME / certificate issuance
```

DNS for `kodekamper.app` and `staging.kodekamper.app` must point at the VPS public IP (prefer **DNS only** / grey cloud for both apex and `www` so Caddy can obtain certs). Until Caddy has valid certificates, browsers may show `ERR_SSL_PROTOCOL_ERROR` even when the app is healthy behind the proxy.

**Avoid** apex → `www` redirects in Caddy while Kamal only routes `kodekamper.app` — that causes `ERR_TOO_MANY_REDIRECTS` when `www` is proxied through Cloudflare. Serve both hostnames and set `proxy.host: kodekamper.app, www.kodekamper.app` in `config/deploy.yml`.

### GitHub Container Registry

- PAT with `write:packages` → `REGISTRY_PASSWORD` in secrets
- Registry user `rodcyb3dev` (matches `config/deploy*.yml`)

## Secrets

Copy examples and fill in values (files are gitignored):

```bash
cp .kamal/secrets.staging.example .kamal/secrets.staging
cp .kamal/secrets.production.example .kamal/secrets.production
```

### Required variables

| Variable                                                                | Purpose                                       |
| ----------------------------------------------------------------------- | --------------------------------------------- |
| `SERVER_IP`                                                             | VPS IP for Kamal SSH and accessory `host`     |
| `REGISTRY_PASSWORD`                                                     | GitHub PAT for `ghcr.io`                      |
| `MONGO_INITDB_ROOT_USERNAME` / `MONGO_INITDB_ROOT_PASSWORD`             | Mongo accessory root credentials              |
| `MONGODB_HOST` / `MONGODB_USERNAME` / `MONGODB_PASSWORD` / `MONGODB_DB` | App → Mongo                                   |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` (if used)                | App → Redis                                   |
| `JWT_SECRET`, `CSRF_SECRET`                                             | Auth                                          |
| `GEOCODER_PROVIDER`, `GEOCODER_API_KEY`                                 | Bootcamp geocoding (required for `seeder.js`) |
| SMTP / `FROM_*`                                                         | Email                                         |

### Staging — app must use Kamal accessory hostnames

From inside the app container, use Docker network names (not `127.0.0.1`):

```bash
MONGODB_HOST=kodekamper-api-staging-mongo:27017
REDIS_HOST=kodekamper-api-staging-redis
REDIS_PORT=6379
```

`6380` / `27018` are **host-published** ports for optional local admin tools; the app should use **6379** and **27017** on the accessory service names above.

### Production — app hostnames

```bash
MONGODB_HOST=kodekamper-api-mongo:27017
REDIS_HOST=kodekamper-api-redis
REDIS_PORT=6379
```

See `.kamal/secrets.staging.example` and `.kamal/secrets.production.example` for full templates.

### Local deploy wrapper

Always use `./kamal.sh` from the repo root. It prints which secrets file it loaded:

| Command                           | Secrets file                |
| --------------------------------- | --------------------------- |
| `./kamal.sh deploy`               | `.kamal/secrets.production` |
| `./kamal.sh deploy -d staging`    | `.kamal/secrets.staging`    |
| `./kamal.sh deploy -d production` | `.kamal/secrets.production` |

> **Do not rely on `.kamal/secrets` alone** — an old copy may point at a different `SERVER_IP`. Prefer `.kamal/secrets.production` and `.kamal/secrets.staging`.

Plain `kamal` works only if you export the same variables yourself.

## Initial deployment (first time on a server)

Perform these steps **once per environment** (staging first is recommended).

### 1. Install tooling

```bash
gem install kamal
cd /path/to/kodekamper-api
cp .kamal/secrets.staging.example .kamal/secrets.staging
# Edit .kamal/secrets.staging — set SERVER_IP, REGISTRY_PASSWORD, DB, JWT, GEOCODER_*, etc.
```

### 2. Verify configuration

```bash
./kamal.sh config -d staging
```

### 3. Ensure Caddy routes exist

On the VPS homelab stack: Caddyfile blocks for `staging.kodekamper.app` (and production when ready), then reload Caddy (see [Prerequisites](#homelab-caddy-same-host-as-kamal)).

### 4. Boot data accessories (MongoDB + Redis)

```bash
./kamal.sh accessory boot all -d staging
```

Wait until containers are healthy:

```bash
./kamal.sh accessory details mongo -d staging
./kamal.sh accessory details redis -d staging
./kamal.sh accessory logs mongo -d staging --lines 50
```

Production (when ready):

```bash
./kamal.sh accessory boot all
```

### 5. Deploy the application

```bash
./kamal.sh deploy -d staging
```

First deploy builds the image, pushes to `ghcr.io`, and registers the app with kamal-proxy for `staging.kodekamper.app`.

### 6. Verify routing (before HTTPS)

On the server (SSH as `deploy`):

```bash
curl -sI http://127.0.0.1:18080/api/v1/health -H 'Host: staging.kodekamper.app'
```

Expect `HTTP/1.1 200` and JSON health body.

Then from your machine (after Caddy certs exist):

```bash
curl -s https://staging.kodekamper.app/api/v1/health | jq .
```

Expected shape:

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "mongo": "connected",
    "redis": "connected",
    "uptimeSeconds": 123.45
  }
}
```

### 7. Seed the database (optional, not automatic)

Deploy does **not** run seeds. Import demo data once:

```bash
./kamal.sh app exec -d staging -i 'node seeder.js -i'
```

Requirements:

- `_data/*.json` must be present in the image (not listed in `.dockerignore`)
- Seeder sets `GEOCODER_MOCK=true` automatically (no MapQuest calls for demo import)
- Creating bootcamps via the API still needs a valid `GEOCODER_API_KEY` (MapQuest [developer portal](https://developer.mapquest.com/))

To wipe and re-import:

```bash
./kamal.sh app exec -d staging -i 'node seeder.js -d'
./kamal.sh app exec -d staging -i 'node seeder.js -i'
```

### 8. Production first deploy

When staging is verified:

```bash
cp .kamal/secrets.production.example .kamal/secrets.production
# Edit production secrets (SERVER_IP, hosts, credentials)
./kamal.sh accessory boot all
./kamal.sh deploy
./kamal.sh app exec -i 'node seeder.js -i'   # optional
curl -s https://kodekamper.app/api/v1/health | jq .
```

## Subsequent deployments

### Local

```bash
./kamal.sh deploy -d staging
./kamal.sh deploy              # production
```

### CI/CD

| Environment | Trigger                                                                        |
| ----------- | ------------------------------------------------------------------------------ |
| Staging     | Push to `staging` branch after QA workflow succeeds                            |
| Production  | GitHub Actions → **Deploy (Staging/Production)** → Run workflow → `production` |

Workflow: `.github/workflows/deploy.yml`

### Git branches

- `main` — development
- `staging` — auto-deploy to `staging.kodekamper.app`
- `production` — manual production deploy only

## Useful commands

All examples use `./kamal.sh`; add `-d staging` for staging.

```bash
# Status
./kamal.sh details -d staging
./kamal.sh app details -d staging
./kamal.sh proxy details -d staging

# Logs
./kamal.sh app logs -d staging -f
./kamal.sh accessory logs mongo -d staging -f
./kamal.sh proxy logs -d staging --lines 200

# Restart
./kamal.sh app restart -d staging
./kamal.sh accessory restart mongo -d staging

# Interactive shell / one-off
./kamal.sh app exec -d staging -i 'node -v'
./kamal.sh app exec -d staging -i 'node seeder.js -i'

# Rollback
./kamal.sh app images -d staging
./kamal.sh rollback <version> -d staging
```

SSH:

```bash
ssh deploy@YOUR_SERVER_IP
docker ps
```

## Troubleshooting

### `ERR_SSL_PROTOCOL_ERROR` / TLS alert on `*.kodekamper.app`

- Caddy must have site blocks and valid certificates (reload Caddy after Caddyfile changes).
- `openssl s_client -connect YOUR_SERVER_IP:443 -servername staging.kodekamper.app -brief` — compare with a working host (e.g. `staging.kodeflash.dev`).
- Kamal `proxy.ssl: false` is expected; do not enable kamal-proxy SSL for this stack.

### Deploy unhealthy / `EAI_AGAIN` / Redis or Mongo timeout

1. Accessories running?

   ```bash
   ./kamal.sh accessory details all -d staging
   ./kamal.sh accessory boot all -d staging
   ```

2. Secrets use **accessory hostnames**, not `127.0.0.1`, from inside the app container.

3. `REDIS_PORT` must be **6379** (container port), not the host-mapped `6380`.

### Health check / port mismatch

- Staging and production images use `PORT=5000` and healthcheck `GET /api/v1/health` on that port.
- `config/deploy*.yml` sets `proxy.app_port: 5000` and `env.clear.PORT: 5000`.

### Seeder: `ENOENT ... /app/_data/bootcamps.json`

- `_data` must not be excluded in `.dockerignore`.
- Redeploy after fixing: `./kamal.sh deploy -d staging`.

### Seeder: MapQuest `AppKey ... is invalid` / `REQUEST_DENIED`

- **During `node seeder.js -i`:** fixed in code — seeder mocks geocoding. Redeploy so the container image includes the latest `seeder.js` / `utils/geocoder.js`.
- **During API bootcamp create:** set a valid MapQuest key in `.kamal/secrets.staging` (`GEOCODER_PROVIDER=mapquest`) and redeploy.

### Accessory boot: `port is already allocated`

Another container on the VPS may be using the host port (e.g. `paecom-mongo` uses **27017**). Production Mongo publishes **27019** instead. The app still connects via `kodekamper-api-mongo:27017` on the Kamal Docker network.

Remove a failed accessory container before retrying:

```bash
ssh deploy@YOUR_SERVER_IP "docker rm -f kodekamper-api-mongo 2>/dev/null; true"
./kamal.sh accessory boot all
```

### Container won't start

```bash
./kamal.sh app logs -d staging --lines 200
ssh deploy@YOUR_SERVER_IP "docker ps -a"
```

### Registry pull errors on server

```bash
ssh deploy@YOUR_SERVER_IP
echo "$REGISTRY_PASSWORD" | docker login ghcr.io -u rodcyb3dev --password-stdin
```

## Security notes

- TLS: Caddy on the host; kamal-proxy HTTP on loopback `:18080`
- Mongo/Redis: reachable on the Kamal Docker network; host port publishes are for admin access only
- Secrets live in `.kamal/secrets.*` (gitignored) and GitHub Actions encrypted secrets
- Do not commit `SERVER_IP`, passwords, or API keys

## Pre-push QA (local)

```bash
npm test
npm run lint
npm run format:check
```
