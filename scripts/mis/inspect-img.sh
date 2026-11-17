#!/usr/bin/env bash
ls /opt/frappe_docker 2>&1 | head; cd /opt/frappe_docker && git log --oneline -1
docker exec meptor-hr-backend-1 bash -c 'which node yarn git bench; node -v; yarn -v; ls env/bin | head -3; cat apps/frappe/frappe/__init__.py | grep -m1 __version__'
docker run --rm --entrypoint bash meptor-base:16 -c 'id; which yarn node git; ls /home/frappe/frappe-bench/apps'
cat /opt/frappe_docker/images/layered/Containerfile | head -80
