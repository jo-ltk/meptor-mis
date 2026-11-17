#!/usr/bin/env bash
docker exec -i meptor-hr-backend-1 bash -s <<'OUTER'
cd apps
find . -path "*/sidebar/*" -name "*.json" -not -path "*/doctype/*" | head -8
f=$(find . -path "*/sidebar/*" -name "*.json" -not -path "*/doctype/*" | head -1)
[ -n "$f" ] && python3 -c "
import json,sys; d=json.load(open('$f')); items=d.pop('items',[]); print(d); print(items[:2])"
echo ====
grep -n "autoname\|naming_rule" frappe/frappe/desk/doctype/sidebar/sidebar.json
grep -n "def autoname\|def validate\|developer_mode\|def on_update\|export" frappe/frappe/desk/doctype/sidebar/sidebar.py | head -20
OUTER
