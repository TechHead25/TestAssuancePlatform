# Deploying on Azure for Students (no credit card)

This runs the whole platform (UI, API, worker, MongoDB, Redis) on one Azure Ubuntu server with HTTPS.
It's paid for by the free **$100 Azure for Students** credit, and no card is needed.
Allow about 30 minutes, most of it waiting for the first build.

---

## 1. Activate Azure for Students
1. Go to **https://azure.microsoft.com/free/students** → **Start free**.
2. Sign in with (or create) a Microsoft account, then verify using your **college email**.
   A phone number may also be asked for. No card is needed.
3. When it's done, the Azure portal (**https://portal.azure.com**) shows an **Azure for Students** subscription with $100 credit.

> The credit renews every 12 months while you're a student. When it runs out, your resources are
> **stopped, not billed**. You can never be charged on this subscription.

## 2. Create an SSH key (on your Windows PC)
```powershell
ssh-keygen -t ed25519
Get-Content $HOME\.ssh\id_ed25519.pub
```
Press Enter at every prompt, then copy the line that starts with `ssh-ed25519`.

## 3. Create the virtual machine
In the portal, go to **Create a resource → Virtual machine → Create**.

**Basics tab**

| Setting | Value |
|---|---|
| Subscription | Azure for Students |
| Resource group | *Create new* → `assurance-rg` |
| Virtual machine name | `assurance` |
| Region | One close to you. If a size is unavailable, try another region (student subscriptions only allow some regions) |
| Availability options | No infrastructure redundancy required |
| Security type | Standard |
| Image | **Ubuntu Server 24.04 LTS – x64 Gen2** |
| Size | **Standard_B2s** (2 vCPU, 4 GiB). If it isn't offered: **B2as_v2** or **B2als_v2** (2 vCPU, 4 GiB) |
| Authentication type | **SSH public key** |
| Username | `azureuser` |
| SSH public key source | **Use existing public key** → paste the line from step 2 |
| Public inbound ports | **Allow selected ports** → tick **SSH (22)**, **HTTP (80)**, **HTTPS (443)** |

**Disks tab:** OS disk type **Standard SSD** (cheaper than Premium; the default 30 GiB is enough).

**Management tab (optional, saves credit):** turn on **Auto-shutdown** at night. Note that you then have to
start the VM again from the portal (**Start**) before using the site.

Click **Review + create → Create**. When it finishes, open the VM and copy its **Public IP address**.

> Leaving SSH open to the internet is normal with key-only login. For extra safety, edit the
> SSH rule under **Networking** later and set *Source* to **My IP address**.

## 4. Run the setup script
Connect from your PC:
```powershell
ssh azureuser@YOUR_PUBLIC_IP
```
Type `yes` the first time. Then on the server:
```bash
curl -fsSL https://raw.githubusercontent.com/TechHead25/TestAssuancePlatform/main/deploy/server-setup.sh -o setup.sh
bash setup.sh
```
The script:
1. Updates Ubuntu and adds a 4 GB swap file (important on a 4 GB VM: Chromium is memory-hungry).
2. Installs Docker.
3. Clones this repo into `/opt/assurance`.
4. Writes a `.env` with a random `JWT_SECRET` and **public sign-up turned off**.
5. Hides MongoDB, Redis and the API from the internet (`deploy/docker-compose.prod.yml`).
6. Builds and starts everything (about 10–15 minutes the first time).
7. Installs **Caddy** for automatic HTTPS.

At the end it prints your site's address, a free one like **`https://20-115-34-12.sslip.io`**, so no domain is needed.
To use your own domain, point an **A record** at the VM's IP first, then run `bash setup.sh assurance.yourdomain.com`.

## 5. Claim the admin account (right away)
Open the address and **Register**. The first account becomes **ADMIN**, and public sign-up is then closed.

Add your teammates (each gets a temporary password to share privately):
```bash
cd /opt/assurance
sudo docker compose exec backend-api node src/config/create-user.js --email parth@college.edu --name "Parth" --role TESTER
sudo docker compose exec backend-api node src/config/create-user.js --email alok@college.edu --name "Alok" --role ADMIN
# reset a forgotten password
sudo docker compose exec backend-api node src/config/create-user.js --email parth@college.edu --reset-password
```

## 6. Try it
1. **Projects** → create a project → add the target `https://example.com` → **Run** → **PLAYWRIGHT**.
2. Add the target `https://github.com/OWASP/NodeGoat` → **Run** → **TRIVY**. The first scan downloads Trivy's vulnerability database (1–2 minutes).

---

## Making the $100 last
| Running pattern | Approx. cost | $100 lasts |
|---|---|---|
| B2s on 24/7 | ~$30–35/month (VM + disk + public IP) | ~3 months |
| On only for demos / working hours | a few $/month | most of the year |

- **Stop** the VM in the portal when you're not using it. *Stopped (deallocated)* means you aren't billed for compute.
  Only the disk and IP (a few $/month) keep billing. Your data and site address stay the same.
- Check what's left: portal → **Subscriptions → Azure for Students → Cost analysis**, or the
  **Microsoft Azure Sponsorships** page.
- After a VM restart the app comes back up by itself (Docker containers use `restart: unless-stopped`).

## Everyday commands (on the server)
| Task | Command |
|---|---|
| Deploy the latest code from GitHub | `bash /opt/assurance/deploy/server-setup.sh` (add your domain if you used one) |
| Logs | `cd /opt/assurance && sudo docker compose logs -f worker backend-api` |
| Status | `cd /opt/assurance && sudo docker compose ps` |
| Restart | `cd /opt/assurance && sudo docker compose restart` |
| Backup database | `cd /opt/assurance && sudo docker compose exec -T mongodb mongodump --archive --gzip > ~/backup-$(date +%F).gz` |

## Troubleshooting
| Symptom | Fix |
|---|---|
| "This size is not available in this region" | Pick another region, or B2as_v2 / B2als_v2. Student subscriptions restrict some regions and sizes. |
| Browser can't connect | Ports 80/443 aren't open: VM → **Networking** → *Add inbound port rule* for 80 and 443. |
| Certificate error | `sudo journalctl -u caddy -n 50`. For a custom domain, check that the A record points at the VM's IP. |
| Script stops at "API did not become healthy" | It prints the logs; run `sudo docker compose logs backend-api`. Re-running the script is safe. |
| Runs stay QUEUED or the worker restarts | Memory: run `free -h`. The swap file should exist; otherwise use a size with 8 GiB (it uses credit faster). |
| Site down after the credit expired | The subscription is disabled when the credit runs out. Renew via Azure for Students (yearly) or move to another host. |

## Security notes
- `.env` (secrets) and `docker-compose.override.yml` exist only on the server and are never committed.
- Only scan targets you own or have **written permission** to test.
