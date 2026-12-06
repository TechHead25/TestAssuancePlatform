# Deploying on Oracle Cloud (Always Free)

This puts the whole platform (UI, API, worker, MongoDB, Redis) on one free Oracle
**Ampere A1** ARM server with HTTPS. It takes about 30 minutes, most of it waiting for the first build.

You do steps 1–4 in your browser and terminal. Step 5 runs one script that does the rest.

---

## 1. Create an SSH key (on your Windows PC)
```powershell
ssh-keygen -t ed25519
Get-Content $HOME\.ssh\id_ed25519.pub
```
Press Enter at every prompt, then copy the line that starts with `ssh-ed25519`.

## 2. Create the Oracle account
1. Sign up at **https://www.oracle.com/cloud/free/**.
2. A card is needed only to verify your identity. Always Free resources aren't charged.
3. **Choose your home region carefully:** you can't change it later, and the free ARM servers are only available there. If one region keeps saying it's out of capacity, a less busy region helps.

## 3. Create the server
In the Oracle console, go to **☰ → Compute → Instances → Create instance**:

| Setting | Value |
|---|---|
| Name | `assurance` |
| Image | **Canonical Ubuntu 24.04** (the plain image, not "Minimal") |
| Shape | *Change shape* → **Ampere** → **VM.Standard.A1.Flex** → **2 OCPU, 12 GB RAM** (up to 4 / 24 is free) |
| Networking | Keep the defaults and make sure **Assign a public IPv4 address** is ticked |
| SSH keys | **Paste public key** → the line from step 1 |
| Boot volume | Default (≈47 GB) is fine; up to 200 GB total is free |

Click **Create**. When it shows **Running**, copy the **Public IP address**.

> **"Out of capacity for shape VM.Standard.A1.Flex"?** Try another *Availability domain*, or try again later.
> This is common and is not a problem with your account.

## 4. Open web ports in Oracle's cloud firewall
Oracle blocks everything except SSH by default.

**Instance page → Primary VNIC → Subnet → Security → Default Security List → Add Ingress Rules.**
Add two rules:

| Source CIDR | IP Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

(The setup script opens the same ports in the server's own firewall.)

## 5. Run the setup script
Connect to the server. The username is **ubuntu**:
```powershell
ssh ubuntu@YOUR_PUBLIC_IP
```
Then on the server:
```bash
curl -fsSL https://raw.githubusercontent.com/TechHead25/TestAssuancePlatform/main/deploy/server-setup.sh -o setup.sh
bash setup.sh
```
The script:
1. Updates Ubuntu and adds a 4 GB swap file.
2. Opens ports 80/443 in Oracle's iptables rules.
3. Installs Docker.
4. Clones this repo into `/opt/assurance`.
5. Writes a `.env` with a random `JWT_SECRET` and **public sign-up turned off**.
6. Applies `deploy/docker-compose.prod.yml`, so MongoDB, Redis and the API have no public ports.
7. Builds and starts everything (about 10 minutes the first time).
8. Installs **Caddy** for automatic HTTPS.

With no argument you get a free address like `https://129-146-12-34.sslip.io`, so no domain is needed.
To use your own domain, point an **A record** at the IP first, then run `bash setup.sh assurance.yourdomain.com`.

## 6. Claim the admin account (right away)
Open the address the script printed and **Register**. The first account becomes **ADMIN**.
After that, public sign-up is closed.

Add teammates (each gets a temporary password to share privately):
```bash
cd /opt/assurance
sudo docker compose exec backend-api node src/config/create-user.js --email parth@example.com --name "Parth" --role TESTER
sudo docker compose exec backend-api node src/config/create-user.js --email alok@example.com --name "Alok" --role ADMIN
# forgot a password?
sudo docker compose exec backend-api node src/config/create-user.js --email parth@example.com --reset-password
```

## 7. Try it
1. **Projects** → create a project → add the target `https://example.com` → **Run** → **PLAYWRIGHT**.
2. Add the target `https://github.com/OWASP/NodeGoat` → **Run** → **TRIVY**. The first scan downloads Trivy's vulnerability database (about 1–2 minutes).

---

## Everyday commands (on the server)
| Task | Command |
|---|---|
| Deploy the latest code from GitHub | `bash /opt/assurance/deploy/server-setup.sh` (add your domain if you used one) |
| Logs | `cd /opt/assurance && sudo docker compose logs -f worker backend-api` |
| Status | `cd /opt/assurance && sudo docker compose ps` |
| Restart | `cd /opt/assurance && sudo docker compose restart` |
| More scan capacity | `cd /opt/assurance && sudo docker compose up -d --scale worker=2` |
| Backup database | `cd /opt/assurance && sudo docker compose exec -T mongodb mongodump --archive --gzip > ~/backup-$(date +%F).gz` |

Daily backup at 03:00: run `crontab -e` and add
```
0 3 * * * cd /opt/assurance && sudo docker compose exec -T mongodb mongodump --archive --gzip > /home/ubuntu/backup-$(date +\%F).gz
```

## Keep the free server from being reclaimed
Oracle may reclaim Always Free servers that stay almost idle (under ~20% CPU) for 7 days.
To avoid this, upgrade the account to **Pay As You Go** (*Billing → Upgrade*). You still pay nothing while you stay within the free limits.
Optionally set a **budget alert** of $1 under *Billing → Budgets*, so you're warned if anything ever starts costing money.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Browser can't connect at all | Step 4 ingress rules are missing, or you're using `http://` before Caddy has the certificate; wait a minute. |
| Certificate error | `sudo journalctl -u caddy -n 50`. For your own domain, check that the A record points at this IP. |
| Script stops at "API did not become healthy" | It prints the logs; run `sudo docker compose logs backend-api`. Re-running the script is safe. |
| Runs stay QUEUED | `sudo docker compose logs worker`. Usually memory: use at least 2 OCPU / 12 GB. |
| Lost SSH access | Oracle console → instance → **Console connection**, or recreate the instance (free). |

## Security notes
- `.env` (secrets) and `docker-compose.override.yml` live only on the server and are never committed.
- Only scan targets you own or have **written permission** to test.
