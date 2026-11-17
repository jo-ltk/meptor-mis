#!/usr/bin/env bash
# One-time preparation of an Oracle Cloud Ampere A1 VM (Ubuntu 24.04 aarch64). Run as a sudo-capable user.
# Installs Docker Engine from Docker's apt repo, opens ONLY 80/443 (+22) in the host firewall, enables unattended upgrades.
set -euo pipefail
[ "$(uname -m)" = "aarch64" ] || { echo "Expected aarch64 (ARM64). Got $(uname -m)."; exit 1; }
. /etc/os-release; [ "$VERSION_ID" = "24.04" ] || echo "WARNING: tested on Ubuntu 24.04, this is $VERSION_ID"

sudo apt-get update && sudo apt-get install -y ca-certificates curl gnupg git openssl unattended-upgrades iptables-persistent
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo tee /etc/apt/keyrings/docker.asc >/dev/null
echo "deb [arch=arm64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"

# Oracle's Ubuntu image ships iptables rules that REJECT everything except SSH. Allow web traffic only.
sudo iptables -C INPUT -p tcp --dport 80  -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p tcp --dport 80  -j ACCEPT
sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save

# Docker log rotation default for any container started without its own setting
echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }' | sudo tee /etc/docker/daemon.json >/dev/null
sudo systemctl restart docker
sudo dpkg-reconfigure -f noninteractive unattended-upgrades || true
echo "Done. Log out and back in so the docker group applies. Also open ports 80 and 443 in the OCI Security List / NSG."
echo "Do NOT open 3306, 6379, 5432 or 3000 anywhere."
