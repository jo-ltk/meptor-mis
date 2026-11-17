cat /opt/frappe_docker/resources/core/main-entrypoint.sh
docker exec meptor-hr-backend-1 bash -c 'ls -la sites/ sites/assets | head -30; ls assets'
