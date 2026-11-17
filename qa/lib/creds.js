// Reads local-only credentials from stack/LOCAL-CREDENTIALS.txt (never committed, never printed).
const fs = require('fs'), path = require('path');
function load() {
  const txt = fs.readFileSync(path.join(__dirname, '..', '..', 'stack', 'LOCAL-CREDENTIALS.txt'), 'utf8');
  const block = (title) => {
    const i = txt.indexOf(title); if (i < 0) return {};
    const seg = txt.slice(i).split(/\n\s*\n/)[0];
    return { user: (seg.match(/User:\s*(\S+)/) || [])[1], password: (seg.match(/Password:\s*(\S+)/) || [])[1] };
  };
  return { frappe: block('[Meptor MIS – Frappe CRM site]'), metabase: block('[Meptor MIS – Metabase]') };
}
module.exports = load();
