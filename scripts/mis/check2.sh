docker exec meptor-hr-backend-1 bench --site mis.localhost mariadb -e '
select lead_category, ad_platform, count(*) from `tabCRM Lead` where is_demo=1 group by 1,2;
select count(*) hist from `tabMeptor Stage History`; select count(*) live_leads from `tabCRM Lead` where is_demo=0;
select income_stream, currency, payment_status, count(*), sum(amount_received) from `tabMeptor Income Entry` group by 1,2,3;
select count(*) tasks from `tabCRM Task`; select follow_up_status, count(*) from `tabCRM Lead` group by 1;
select name, title from `tabMeptor MIS Review`;
select data_set, milestone, count(*) from mis_v_milestones where lead_category="Candidate" group by 1,2,milestone_rank order by milestone_rank;'
