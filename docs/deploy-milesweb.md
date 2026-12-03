# Deploying on a MilesWeb VPS

**Status: not yet performed.** This is a guide for deploying the **staging** configuration (demo
data, mock payments, mock e-mail, mock CDN). It is not suitable for real customers or real money.

## 1. What to buy

| Item | Choose | Why |
|---|---|---|
| Hosting | **KVM Linux VPS** with root access, self-managed | Shared, WordPress or cPanel hosting cannot run Docker, PostgreSQL or the worker |
| Memory | at least **4 GB RAM** | the containers are limited to about 3 GB together, and the web build needs memory |
| CPU | 2 vCPU recommended; 1 works, slowly | with 1 vCPU set `WORKER_CPUS=1.0` |
| Disk | 40 GB or more | images, database, media |
| System | Ubuntu 24.04 LTS, no control panel | the commands below assume it |
| Domain | any domain or subdomain you control | HTTPS certificates need a name, not an IP address |

Ask MilesWeb to confirm that Docker is permitted on the plan. Check the current price and the
renewal price on their site before buying.

## 2. DNS

In the domain's DNS settings add an `A` record, for example `stream.yourdomain.com`, pointing to
the VPS IP address. Wait until `nslookup stream.yourdomain.com` returns that address.

## 3. Prepare the server

Connect from Windows PowerShell with `ssh root@YOUR_SERVER_IP`, then:

```bash
apt update && apt upgrade -y
apt install -y git ufw curl
curl -fsSL https://get.docker.com -o get-docker.sh && sh get-docker.sh
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
# swap helps the image build on a small server
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 4. Get the code and create secrets

Replace the domain on the first line. The secrets are generated on the server and never leave it.

```bash
export DOMAIN=stream.yourdomain.com
git clone https://github.com/vibhashverma/StreamSphere.git streamsphere && cd streamsphere
s() { openssl rand -hex 32; }
cat > .env.staging <<EOF
DOMAIN=$DOMAIN
WEB_ORIGIN=https://$DOMAIN
POSTGRES_PASSWORD=$(s)
JWT_SECRET=$(s)
PLAYBACK_SIGNING_KEYS=k1:$(s)
PLAYBACK_ACTIVE_KID=k1
WORKER_TOKEN=$(s)
EDGE_TOKEN=$(s)
RECO_TOKEN=$(s)
PAYMENT_WEBHOOK_SECRET=$(s)
SEED_PASSWORD=$(openssl rand -base64 18)
WORKER_CPUS=$(nproc | awk '{print ($1 < 2) ? "1.0" : "2.0"}')
EOF
chmod 600 .env.staging
grep SEED_PASSWORD .env.staging     # the password of the demo accounts: store it privately
```

## 5. Start

```bash
dc() { docker compose --env-file .env.staging -f docker-compose.yml -f docker-compose.staging.yml "$@"; }
dc up -d --build --wait            # first build takes several minutes
dc --profile seed run --rm seed    # demo accounts and test media
dc ps                              # every service should be healthy
```

## 6. Verify (and keep the evidence)

```bash
docker run --rm --env-file .env.staging -v "$PWD":/app -w /app node:22-alpine \
  sh -c 'SMOKE_BASE_URL=https://$DOMAIN SMOKE_PASSWORD=$SEED_PASSWORD node scripts/smoke.mjs'
curl -sI https://$DOMAIN/login | head -5
curl -s -o /dev/null -w "%{http_code}\n" https://$DOMAIN/api/v1/internal/jobs/claim   # expect 404
```

From your own computer, `Test-NetConnection YOUR_SERVER_IP -Port 5432` must fail: the database is
not public. For assessment 14, save screenshots of the padlock and certificate, `dc ps`, and the
smoke output.

## 7. Backups, updates, rollback

```bash
# backup; copy the result off the server
export COMPOSE_ENV_FILES=.env.staging COMPOSE_FILE=docker-compose.yml:docker-compose.staging.yml
sh deploy/backup.sh
# update
git pull && dc up -d --build --wait
# roll back
git checkout --detach <previous-commit> && dc up -d --build --wait
```

## Troubleshooting

| Symptom | Check |
|---|---|
| No certificate | DNS points to the server; ports 80 and 443 are open in `ufw` and in the MilesWeb panel; `dc logs proxy` |
| `range of CPUs is from 0.01 to 1.00` | set `WORKER_CPUS=1.0` |
| Build is killed | not enough memory: check the swap file |
| A service is unhealthy | `dc logs <service>` |
| Sign-in fails after seeding | use the `SEED_PASSWORD` value from `.env.staging` |

## Know before making it public

- Anyone can register and "pay" with the mock provider, which grants access to the test clips.
- Segments are not DRM-protected, and the CDN is the single edge service.
- Do not enter real personal data or payment details.
- The server costs money for as long as it exists; delete it when the assessment is over.
