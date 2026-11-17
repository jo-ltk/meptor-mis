# Meptor – Frappe HR local evaluation install

Everything lives on **D:**. The only file on C: is the small `C:\Users\joelt\.wslconfig`, because WSL reads it only from there; it puts swap and crash dumps on D:, caps memory at 8 GB and disables idle shutdown. The WSL engine itself was already installed.

| Item | Value |
|---|---|
| URL | http://localhost:8080 (desk: `/app/hr`, employee PWA: `/hrms`, jobs portal: `/jobs`) |
| Login | `Administrator` – password in `stack\LOCAL-CREDENTIALS.txt` (local only, do not commit/share) |
| Versions | Frappe 16.56.0 · ERPNext 16.55.0 · Frappe HR 16.53.2 (version-16 stable branches) |
| Site name | `meptor.localhost` |
| Runtime | Docker Engine 29 (free, no Docker Desktop) in WSL distro `MeptorFrappe` |
| Data | Docker volumes inside `wsl\distro\ext4.vhdx` (MariaDB 11.8, Redis 8.6, sites/files) |

## Daily use
- Start: `powershell -ExecutionPolicy Bypass -File D:\works\IT\meptor\frappe-hr\start-meptor-hr.ps1` (starts containers, waits for HTTP 200, opens the browser). `.wslconfig` sets `instanceIdleTimeout=-1` so WSL doesn't stop the distro (and Docker) when no terminal is open; the stack stays up until you run the stop script or reboot.
- Stop: `powershell -ExecutionPolicy Bypass -File D:\works\IT\meptor\frappe-hr\stop-meptor-hr.ps1`
- Shell: `wsl -d MeptorFrappe -u root`, then `docker compose -p meptor-hr -f /mnt/d/works/IT/meptor/frappe-hr/stack/docker-compose.yml ps|logs|exec backend bench ...`

## How it was installed (reproducible)
Official method: [frappe_docker](https://github.com/frappe/frappe_docker) (`docs/02-setup/02-build-setup.md` + `06-setup-examples.md`, Example 1). `pwd.yml` was **not** used – it cannot install extra apps such as HRMS.
1. Ubuntu 24.04 WSL rootfs (checksum-verified) imported to `wsl\distro` with `wsl --import MeptorFrappe ...`; swap file on D: via `.wslconfig`.
2. `scripts/01-install-docker.sh` – Docker Engine from Docker's official apt repo, systemd enabled.
3. `scripts/02-build-image.sh` – custom `layered` image `meptor-hrms:16` with apps.json = erpnext + hrms (`version-16`), apps.json passed as a build secret.
4. `scripts/03-start-stack.sh` – generates `stack/.env` (random DB password) and `stack/docker-compose.yml` from `compose.yaml` + mariadb + redis + noproxy overrides, starts project `meptor-hr`, creates site with `--install-app erpnext --install-app hrms`. Scheduler enabled afterwards.
5. `scripts/verify.py` – read-only schema checks used for the evaluation.

## Next step on first login
The ERPNext/Frappe HR **setup wizard** runs on first login (company, country, currency, fiscal year). It was intentionally left for Meptor to complete with real company details – no business data has been created.

## Remove completely
`wsl --unregister MeptorFrappe`, then delete `D:\works\IT\meptor\frappe-hr` and `C:\Users\joelt\.wslconfig`.

---

# Meptor MIS – Frappe CRM site on the same stack (added 16 Nov 2026)

The Weekly & Monthly MIS runs as a **second site on this same bench and containers**: no second Frappe stack. The only new containers are Metabase and its Postgres.

| Item | Value |
|---|---|
| CRM UI (leads, kanban, tasks) | http://mis.localhost:8080/crm |
| MIS desk (reports, income, settings) | http://mis.localhost:8080/app/meptor-mis |
| Metabase dashboards | http://localhost:3000 → collection *Meptor MIS* (Weekly MIS, Monthly MIS, Lead Sources & Campaigns) |
| HR site | http://localhost:8080 – unchanged (`*.localhost` other than `mis.localhost` still routes here) |
| Logins | `stack\LOCAL-CREDENTIALS.txt` (local only) |
| Apps on the MIS site | frappe 16.56 · crm 1.92.0 (commit 638bf3d) · meptor_mis 0.1.0 |
| Code | `apps\meptor_mis` (Frappe app) · `scripts\mis\*` (build, deploy, Metabase) · `stack\compose.mis.yml` · `stack\nginx\meptor-sites.conf` |
| Docs | `docs\MIS-ARCHITECTURE-AND-OPERATIONS.md` · `docs\MIS-REPORTING-LOGIC.md` · `docs\MIS-INTEGRATIONS.md` · `docs\MIS-CLIENT-CONFIRMATIONS.md` |

Start with the MIS opened: `powershell -ExecutionPolicy Bypass -File D:\works\IT\meptor\frappe-hr\start-meptor-hr.ps1 -Mis`

The MIS site currently holds **DEMO data only**: 287 synthetic leads, every record flagged `is_demo` (lead names end with "(DEMO)", organisations start with "DEMO"). Reports and dashboards default to the *Demo* data set. Remove it with `bench --site mis.localhost execute meptor_mis.demo.remove_demo`, which also switches the default to *Live*.

A backup of the HR site taken before these changes is in `backups\`.
