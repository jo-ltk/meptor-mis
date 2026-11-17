#!/usr/bin/env bash
docker exec meptor-hr-backend-1 bench --site meptor.localhost mariadb -e 'select count(*) customers from tabCustomer; select count(*) applicants from `tabJob Applicant`; select count(*) placements from `tabPlacement`; select name from tabCompany; select defkey, defvalue from tabDefaultValue where parent="__default" and defkey in ("setup_complete","time_zone","country","currency");' 2>&1
docker exec meptor-hr-backend-1 bench --site meptor.localhost mariadb -e 'select name, setup_complete from `tabInstalled Application`' 2>&1
for b in main develop; do echo "== crm $b"; curl -s https://raw.githubusercontent.com/frappe/crm/$b/pyproject.toml | grep -A3 -iE 'frappe-dependencies|requires-python'; done
curl -s https://raw.githubusercontent.com/frappe/crm/main/crm/hooks.py | grep -iE 'required_apps|add_to_apps' 
curl -s https://raw.githubusercontent.com/frappe/crm/main/package.json | head -20
