# Deploying the REBX Social Publishing Worker

The REBX web application creates and schedules social media publishing jobs. This background worker polls for pending jobs, securely resolves video assets from DigitalOcean Spaces or local private storage, manages optimistic leases, and dispatches uploads to connected social media platforms.

Running the publishing worker as an independent background daemon ensures video uploads, multi-gigabyte transfers, and platform API polling never block user browser requests or web dynos.

---

## 1. Architectural Role and Invariant Rules

1. **Independent Execution**: Runs as a separate Node.js process alongside the REBX web app.
2. **Database Access**: Direct connection to the REBX MySQL database using `DATABASE_URL`. If the database has trusted sources enabled in DigitalOcean, add the worker host's IP to them.
3. **Lease Fencing**: Claims jobs atomically with optimistic lease management (`leaseVersion`, `leaseExpiresAt`, `activeLockKey`).
4. **Token Security**: Decrypts OAuth access tokens on-the-fly using `SOCIAL_TOKEN_ENCRYPTION_KEY` (AES-256-GCM). Tokens and signed URLs are never logged or stored in plaintext.
5. **Phase Scope**: Supports Instagram, YouTube, and Facebook (Phase 3C adapters). X (Twitter) automatic publishing is DEFERRED.
6. **Graceful Shutdown**: On `SIGINT` or `SIGTERM`, polling halts and active in-flight jobs are allowed up to 15 seconds to complete. The worker **never** prematurely releases database locks on shutdown.

---

## 2. Environment Variables Configuration

The worker requires the following environment variables:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | **Yes** | — | MySQL connection string (the same one the web app uses, e.g. `mysql://user:password@host:25060/defaultdb?ssl-mode=REQUIRED`). |
| `SOCIAL_TOKEN_ENCRYPTION_KEY` | **Yes** in prod | dev fallback | 32-byte secret key for AES-256-GCM token decryption. |
| `SPACES_KEY` | **Yes** in prod | — | DigitalOcean Spaces access key. |
| `SPACES_SECRET` | **Yes** in prod | — | DigitalOcean Spaces secret access key. |
| `SPACES_BUCKET` | **Yes** in prod | — | Bucket name storing completed render MP4s. |
| `SPACES_REGION` | **Yes** in prod | `nyc3` | Spaces region. |
| `PUBLISH_WORKER_ID` | Optional | generated | Unique worker hostname/instance ID (e.g. `rebx-pub-1`). |
| `PUBLISH_POLL_INTERVAL_MS` | Optional | `5000` | Polling frequency when queue has active items. |
| `PUBLISH_BACKOFF_MS` | Optional | `5000` | Delay between poll cycles when queue is empty. |
| `PUBLISH_LEASE_DURATION_SEC`| Optional | `300` | Lease claim duration (seconds) before stale recovery. |
| `PUBLISH_HEARTBEAT_INTERVAL_MS` | Optional | `15000` | Frequency of heartbeat pings (milliseconds). |
| `PUBLISH_RENEWAL_INTERVAL_MS` | Optional | `60000` | Frequency of lease renewal extensions (milliseconds). |
| `PUBLISH_MAX_CONCURRENT` | Optional | `1` | Max simultaneous publishing jobs per worker instance. |
| `PUBLISH_GRACE_PERIOD_MS` | Optional | `15000` | Max wait time for in-flight jobs during shutdown. |
| `PUBLISH_SIGNED_URL_EXPIRY_SEC` | Optional | `900` | Presigned URL expiration duration for Spaces media. |
| `PUBLISH_RECOVERY_ENABLED` | Optional | `true` | Enables background stale-worker recovery loop. |
| `PUBLISH_RECOVERY_INTERVAL_MS` | Optional | `60000` | Frequency of stale-job recovery passes. |

---

## 3. Running on a DigitalOcean Droplet with Systemd

For reliable background processing, run the worker as a systemd service on an Ubuntu Droplet.

### Step 1: Install Node.js (v20+) and Clone Repository

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs git
sudo useradd --system --create-home --shell /usr/sbin/nologin rebx
sudo git clone https://github.com/faizullahmd/rebx.git /opt/rebx
cd /opt/rebx
sudo chown -R rebx:rebx /opt/rebx
sudo -u rebx npm install
sudo -u rebx npx prisma generate
```

### Step 2: Create Environment File

Create `/etc/rebx-social-publisher.env`:

```ini
NODE_ENV=production
DATABASE_URL=mysql://user:password@db.example.com:25060/defaultdb?ssl-mode=REQUIRED
SOCIAL_TOKEN_ENCRYPTION_KEY=your-32-byte-secret-encryption-key-here
SPACES_KEY=your-spaces-key
SPACES_SECRET=your-spaces-secret
SPACES_BUCKET=rebx-media
SPACES_REGION=nyc3
PUBLISH_WORKER_ID=rebx-social-worker-droplet-1
PUBLISH_MAX_CONCURRENT=2
```

Secure the file permissions:
```bash
sudo chmod 600 /etc/rebx-social-publisher.env
```

### Step 3: Create Systemd Service File

Create `/etc/systemd/system/rebx-social-publisher.service`:

```ini
[Unit]
Description=REBX Social Publishing Worker
After=network.target

[Service]
Type=simple
User=rebx
WorkingDirectory=/opt/rebx
EnvironmentFile=/etc/rebx-social-publisher.env
ExecStart=/usr/bin/npx tsx worker/social-publisher/src/index.ts
Restart=always
RestartSec=5
TimeoutStopSec=25
KillSignal=SIGTERM

[Install]
WantedBy=multi-user.target
```

### Step 4: Enable and Start Service

```bash
sudo systemctl daemon-reload
sudo systemctl enable rebx-social-publisher
sudo systemctl start rebx-social-publisher
sudo journalctl -u rebx-social-publisher -f
```

---

## 4. Alternative: DigitalOcean App Platform Worker Component

You can deploy the publisher as a **Worker Component** (which has no public HTTP port) inside your existing DigitalOcean App Spec:

```yaml
workers:
  - name: social-publisher
    github:
      repo: faizullahmd/rebx
      branch: main
      deploy_on_push: true
    source_dir: /
    run_command: npx tsx worker/social-publisher/src/index.ts
    instance_size_slug: apps-s-1vcpu-1gb
    instance_count: 1
    envs:
      - key: DATABASE_URL
        scope: RUN_TIME
        type: SECRET
        value: ${rebx-db.DATABASE_URL}
      - key: SOCIAL_TOKEN_ENCRYPTION_KEY
        scope: RUN_TIME
        type: SECRET
        value: <your-secret-key>
      - key: SPACES_KEY
        scope: RUN_TIME
        value: <spaces-key>
      - key: SPACES_SECRET
        scope: RUN_TIME
        type: SECRET
        value: <spaces-secret>
      - key: SPACES_BUCKET
        scope: RUN_TIME
        value: rebx-media
      - key: SPACES_REGION
        scope: RUN_TIME
        value: nyc3
      - key: PUBLISH_WORKER_ID
        scope: RUN_TIME
        value: rebx-app-publisher-1
```

---

## 5. Scaling and Concurrency Safety

- **Horizontal Scaling**: You may run multiple worker instances across multiple nodes simultaneously.
  - The database transaction in `claimPendingPublishJob()` uses atomic optimistic version updates (`leaseVersion`). Concurrent workers competing for the same pending job will safely yield to one winner.
  - `activeLockKey` (`${renderJobId}_${socialAccountId}`) prevents two workers from processing the same video and account concurrently.
- **Recovery Runner**: Multiple recovery runners running concurrently is completely safe. The recovery queries check `leaseExpiresAt <= now()`.
- **Monitoring**: Inspect stdout for JSON log lines containing `level: "info"`, `"warn"`, or `"error"`.
