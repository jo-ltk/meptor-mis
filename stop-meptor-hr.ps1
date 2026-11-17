# Stops the stack (data is kept in Docker volumes inside D:\works\IT\meptor\frappe-hr\wsl\distro\ext4.vhdx) and shuts down the distro.
wsl -d MeptorFrappe -u root -- bash -c "cd /mnt/d/works/IT/meptor/frappe-hr/stack && docker compose -p meptor-hr -f docker-compose.yml -f compose.mis.yml stop"
wsl --terminate MeptorFrappe
