# Putting TeamFlow online

Two ways, both free to start with:

| | Good for | Trade-off |
|---|---|---|
| **[Render + Neon](#the-quick-way-render--neon)** | A permanent link in about 15 minutes, no card | Sleeps when nobody visits; the next visitor waits about a minute |
| **[Your own server](#your-own-server)** | Always on, the real multi-container setup | An Azure student account or a card, about 45 minutes |

## The quick way: Render + Neon

[Neon](https://neon.com) hosts the database, [Render](https://render.com) runs the app. A free Render service is a single container, so [`deploy/render/`](../deploy/render) packs Nginx, the API, the worker and Redis into one. The app itself is unchanged.

1. **Database:** sign up at Neon with GitHub and create a project in the **Singapore** region. Click **Connect**, switch **connection pooling off**, and copy the connection string (`postgresql://...`). It contains the password: keep it to yourself.
2. **App:** sign up at Render with GitHub. Choose **New → Blueprint**, select this repository, and paste the connection string as `DATABASE_URL`. Render reads the rest from [`render.yaml`](../render.yaml) and creates the login secret itself.
3. Wait for the first build (5-10 minutes). The address is shown at the top, like `https://teamflow-xxxx.onrender.com`.

Every push to `main` puts the new version online once all GitHub checks have passed; if one fails, the old version stays online. Limits of this version: uploaded files disappear when the service sleeps or restarts, the demo data starts fresh when it is more than 6 hours old at start-up, and scheduled jobs run only while it is awake (admins can use **Run now**).

## Your own server

One small Ubuntu server, with HTTPS and a free DuckDNS address. The guide covers two providers; any other Ubuntu 24.04 server works the same way from step 3.

```
Browser ──https──► Caddy :443 ──► Nginx ──► app, API, live updates
                   (certificate)
```

You need about 45 minutes. Never put passwords or keys into the repository; the server creates its own secrets.

### 1. Create the server

#### Option A: Azure for Students (no card needed)

1. Sign up at [azure.microsoft.com/free/students](https://azure.microsoft.com/free/students) with your college email. If it asks for a card, that is the normal free trial, not the student offer.
2. In the portal: **Virtual machines → Create → Azure virtual machine**.
   - **Region:** student accounts may only use a few regions. If creation is refused, look up yours under **Policy → Assignments → Allowed resource deployment regions**.
   - **Image:** Ubuntu Server 24.04 LTS
   - **Size:** a small B-series size, ideally with 2 GB of memory. The server, its disk and its public address all use up the credit: check the monthly price shown before creating it.
   - **Authentication:** SSH public key, "Generate new key pair". **Download the private key** when asked: it is the only way in.
   - **Inbound ports:** allow **SSH (22)**, **HTTP (80)** and **HTTPS (443)**.
3. When it is running, copy the **public IP address** and continue with step 3. The user name is `azureuser`, not `ubuntu`.

#### Option B: Oracle Cloud "Always Free" (asks for a credit card)

1. Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). Pick the **home region** closest to you; it can't be changed later.
2. In the console: **Compute → Instances → Create instance**.
   - **Image:** Canonical Ubuntu 24.04
   - **Shape:** Ampere, `VM.Standard.A1.Flex`, with **1 OCPU and 3 GB** memory. Check that it says "Always Free-eligible". Small on purpose: Oracle may take back free servers that use very little of what they were given.
   - **Networking:** create a new network with a public subnet, and **assign a public IPv4 address**.
   - **SSH keys:** "Generate a key pair for me", and **download the private key**. It is the only way in: keep it safe and never share it.
3. "Out of capacity"? Try another availability domain, or again later. This is common with free servers.
4. When it says *Running*, copy the **public IP address**.

### 2. Open the web ports (Oracle only)

Oracle blocks everything except SSH at first. On the instance page, open its **subnet → security list → Add ingress rules** and add two rules:

| Source CIDR | Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

Port 80 is needed too: it gets the certificate and sends visitors on to HTTPS.

### 3. Get a free address

1. Sign in at [duckdns.org](https://www.duckdns.org) and add a name, for example `teamflow-example`.
2. Put the server's public IP address into **current ip** and click **update ip**.

### 4. Install TeamFlow

Connect from your computer (PowerShell works), with your own key file and address:

```bash
ssh -i path/to/your-key.key ubuntu@SERVER_IP      # Azure: azureuser@SERVER_IP
```

If Windows says the key's permissions are "too open", run this once in PowerShell: `icacls your-key.key /inheritance:r /grant:r "$($env:USERNAME):R"`

Then, on the server:

```bash
git clone https://github.com/DayaManoj25/project-management-tool-internship.git teamflow
cd teamflow
bash deploy/setup-server.sh teamflow-example.duckdns.org
```

The script checks the address, installs Docker, creates random secrets in `.env`, starts everything and waits for the site. It ends with **"TeamFlow is live"**. Log out and in once more, so that `docker` works without `sudo`.

### Looking after it

| Task | On the server, in `teamflow/` |
|---|---|
| Put a new version online | `bash deploy/update.sh` |
| See what is running | `docker compose ps` |
| Read the logs | `docker compose logs --tail 100 backend` |
| Reset the demo data now | `docker compose exec backend sh scripts/seed.sh --reset` |
| Take the site offline (data is kept) | `docker compose down` |
| Bring it back online | `docker compose up -d` |
| Use another address | `bash deploy/setup-server.sh new-name.duckdns.org` |

- **The demo resets itself every 6 hours,** because its logins are public and visitors can change anything. Everyone has to log in again after a reset. Don't store real data in it.
- **Know when it's down:** a free monitor such as UptimeRobot can check `https://YOUR-ADDRESS/api/v1/health` every 5 minutes and email you.

### If something goes wrong

If docker answers "permission denied", log out and in once, or put `sudo` in front of the command. After fixing the cause of any problem below, simply run the setup script again.

| Problem | Likely reason |
|---|---|
| The script says the address points elsewhere | The IP on duckdns.org is wrong, or was changed a minute ago: wait and try again |
| The browser can't connect at all | Ports 80 and 443 are not open: step 2 on Oracle, **Networking → Add inbound port rule** on Azure |
| A certificate error | `docker compose logs caddy` says why; usually port 80 is closed or the address is wrong |
| "502 Bad Gateway" | The backend is starting or restarted: `docker compose restart nginx` |
| The server is stopped or gone | Azure: the credit is used up. Oracle: taken back as idle. Start it again in the console; if it's gone, repeat steps 1–4 (about 20 minutes) |
