// Private, read-only report. The caller owns access control and response headers.
// Pass the URL of the report route. Filter parameters are mode, from, to and page.
// Optional route header. Only the static style block is allowed. See the hash test.
export const REPORT_CSP = "default-src 'none'; style-src 'sha256-qRUHe7Liy1yifI+j4Fq2wX/E6lNlUcWTZMvEkf1Ykto='; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const MODES = new Map([
  ['all', 'All'], ['normal', 'Normal'], ['hard', 'Hard'], ['insane', 'Insane'],
]);
const FLIGHT_LIMIT = 500;
const VISIT_PAGE = 50;

// All statements use the visit's UTC first receipt day, including flights after midnight.
const LOADS = `
  SELECT COUNT(*) AS loads FROM visits
  WHERE first_day BETWEEN ? AND ? AND loaded = 1`;

const COHORT = `
  SELECT f.visit, f.flight, f.mode, f.started, f.active_ms, f.completed_at,
         COALESCE(f.observed_ms, f.active_ms, 0) AS observed_ms, v.first_day
  FROM flights AS f JOIN visits AS v ON v.visit = f.visit
  WHERE v.first_day BETWEEN ? AND ?
    AND (f.mode IN ('normal','hard','insane') OR f.mode IS NULL)`;

// A tab may try several modes. Regroup the original flight rows for All so each
// tab contributes once and the mean/median use individual completed flights.
const SUMMARY = `
  WITH cohort AS (${COHORT}),
  scoped AS (
    SELECT 'all' AS scope, * FROM cohort
    UNION ALL
    SELECT mode AS scope, * FROM cohort WHERE mode IS NOT NULL
  ),
  sessions AS (
    SELECT scope, visit, SUM(started) AS starts,
           SUM(CASE WHEN started = 1 AND flight > 1 THEN 1 ELSE 0 END) AS retries,
           SUM(observed_ms) AS play_ms,
           SUM(CASE WHEN active_ms IS NULL AND observed_ms > 0 THEN 1 ELSE 0 END) AS partials,
           MAX(mode IS NULL) AS legacy
    FROM scoped GROUP BY scope, visit
  ),
  activity AS (
    SELECT scope, COUNT(*) AS sessions, SUM(starts > 0) AS tried,
           SUM(starts) AS starts, SUM(retries) AS retries, SUM(partials) AS partials,
           SUM(play_ms) AS play_ms, AVG(play_ms) AS mean_visit_ms, MAX(legacy) AS legacy
    FROM sessions GROUP BY scope
  ),
  ranked AS (
    SELECT scope, active_ms,
           ROW_NUMBER() OVER (PARTITION BY scope ORDER BY active_ms) AS pos,
           COUNT(*) OVER (PARTITION BY scope) AS n
    FROM scoped WHERE active_ms IS NOT NULL
  ),
  lengths AS (
    SELECT scope, COUNT(*) AS completed, AVG(active_ms) AS mean_ms,
           AVG(CASE WHEN pos IN ((n+1)/2, (n+2)/2) THEN active_ms END) AS median_ms,
           SUM(active_ms < 5000) AS short_count,
           SUM(active_ms >= 5000 AND active_ms < 30000) AS medium_count,
           SUM(active_ms >= 30000) AS long_count
    FROM ranked GROUP BY scope
  )
  SELECT * FROM activity LEFT JOIN lengths USING (scope)`;

// Only the detail queries are limited. Never project a visit key or flight number.
const SELECTED = `WITH selected AS (${COHORT} AND (? = 'all' OR f.mode = ?))`;
const LATEST = `
  ${SELECTED}
  SELECT mode, active_ms, date(completed_at / 1000, 'unixepoch') AS finished
  FROM selected WHERE active_ms IS NOT NULL
  ORDER BY completed_at DESC, active_ms DESC, mode
  LIMIT ${FLIGHT_LIMIT}`;
const VISITS = `
  ${SELECTED}
  SELECT first_day, SUM(started) AS starts, COUNT(active_ms) AS completed,
         SUM(observed_ms) AS play_ms
  FROM selected GROUP BY visit, first_day
  ORDER BY first_day DESC, play_ms DESC, starts DESC, completed DESC, visit
  LIMIT ${VISIT_PAGE} OFFSET ?`;

function escape(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, c => entities[c]);
}
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const count = n => number.format(Number(n ?? 0));
const decimal = new Intl.NumberFormat('en-US', {maximumFractionDigits: 4, useGrouping: false});
const summarySeconds = ms => ms == null ? '—' : decimal.format(ms / 1000);
const seconds = ms => ms == null ? '—' : number.format(ms / 1000) + ' s';

function validDate(day) {
  if (!day) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const d = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === day;
}

function filters(url) {
  const params = new URL(url, 'https://report.invalid').searchParams;
  const mode = params.get('mode') ?? 'all';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const page = params.get('page') ?? '1';
  if (['mode','from','to','page'].some(k => params.getAll(k).length > 1) ||
      !MODES.has(mode) || !validDate(from) || !validDate(to) ||
      (from && to && from > to) || !/^[1-9]\d{0,8}$/.test(page)) return null;
  return { mode, from, to, page: Number(page) };
}

function link({mode, from, to}, page = 1) {
  const p = new URLSearchParams({mode});
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (page > 1) p.set('page', page);
  return '?' + escape(p.toString());
}

async function rows(db, sql, ...args) {
  const result = await db.prepare(sql).bind(...args).all();
  if (result.success === false || !Array.isArray(result.results)) throw Error('Report query failed');
  return result.results;
}

export async function renderReport(db, url) {
  const f = filters(url);
  if (!f) return documentHTML(`<h1>Check your filters</h1>
    <p>Choose a listed mode, valid dates in order, and a positive page number.</p>
    <a href="?mode=all">Reset filters</a>`);
  const range = [f.from || '0001-01-01', f.to || '9999-12-31'];
  const selection = [...range, f.mode, f.mode];
  const [loads, overview, latest] = await Promise.all([
    db.prepare(LOADS).bind(...range).first(),
    rows(db, SUMMARY, ...range),
    rows(db, LATEST, ...selection),
  ]);
  const byMode = new Map(overview.map(row => [row.scope, row]));
  const selected = byMode.get(f.mode) ?? {};
  const pages = Math.max(1, Math.ceil((selected.sessions ?? 0) / VISIT_PAGE));
  const page = Math.min(pages, f.page);
  const sessions = await rows(db, VISITS, ...selection, (page - 1) * VISIT_PAGE);
  const name = MODES.get(f.mode);
  const cards = [
    ['Page loads', count(loads.loads), 'All modes'],
    ['Flight starts', count(selected.starts), 'Includes retries'],
    ['Visits that tried', count(selected.tried), 'At least one start'],
    ['Completed flights', count(selected.completed), 'End received'],
    ['Active play', seconds(selected.play_ms ?? 0), 'Includes partial play'],
  ];
  const flightCols = ['Starts','Completed','Average (s)','Median (s)','< 5 s','5 to < 30 s','30 s +'];
  const visitCols = ['Tried','Retries','Partial','Visits','Total (s)','Avg. / visit'];
  return documentHTML(`
    <div class="hero"><h1>Flight report</h1>
      <span>${escape(f.from || 'Beginning')} &nbsp;–&nbsp; ${escape(f.to || 'Latest')} · UTC</span></div>
    <div class="filters">
      <nav aria-label="Flight mode">${[...MODES].map(([mode,title]) =>
        `<a href="${link({...f,mode})}"${mode === f.mode ? ' aria-current="page"' : ''}>${title}</a>`).join('')}</nav>
      <form method="get">
        <input type="hidden" name="mode" value="${escape(f.mode)}">
        <label>From <input type="date" name="from" value="${escape(f.from)}"></label>
        <label>To <input type="date" name="to" value="${escape(f.to)}"></label>
        <button type="submit">Apply</button><a href="?mode=${escape(f.mode)}">All dates</a>
      </form>
    </div>
    <p class="note">The date range includes each visit by its first recorded UTC day (first_day), including both endpoints.
      Flights stay with that visit after midnight.</p>
    <section aria-label="Selected activity">
      <h2>${name} <small>Selected activity</small></h2>
      <dl>${cards.map(([title,value,hint]) => `<div><dt>${title}</dt><dd>${value}</dd><dd>${hint}</dd></div>`).join('')}</dl>
    </section>
    <section><h2>Flight lengths <small>Full cohort · seconds</small></h2>
      ${comparison('Flight lengths', flightCols, f.mode, byMode, r => [
        count(r.starts), count(r.completed), summarySeconds(r.mean_ms), summarySeconds(r.median_ms),
        count(r.short_count), count(r.medium_count), count(r.long_count)])}
      <p>Only completed flights contribute to lengths and buckets. A missing start does not erase a received end.</p>
    </section>
    <section><h2>Active play by visit <small>Full cohort · seconds</small></h2>
      ${comparison('Active play by visit', visitCols, f.mode, byMode, r => [
        count(r.tried), count(r.retries), count(r.partials), count(r.sessions),
        summarySeconds(r.play_ms ?? 0), summarySeconds(r.mean_visit_ms)])}
      <p>Tried counts tabs with a reported start. Retries include mode changes after the first flight.
      A tab that tries several modes counts once in All.</p>
      <p>Active play includes recorded time on unfinished flights (Partial). Visits and their average include every tab with flight data for that row. Idle pages are excluded. A lost update can leave play time short.</p>
      ${byMode.get('all')?.legacy ? '<p class="legacy">All includes legacy flights without a known mode. Named modes exclude them.</p>' : ''}
    </section>
    <div class="details">
      <section><h2>Tab visits <small>${name}</small></h2>
        <p>${count(selected.sessions)} visits with flight data · active time across retries</p>
        ${detail('Tab visits', ['First day (UTC)','Starts','Completed','Active play'], sessions,
          r => [r.first_day, count(r.starts), count(r.completed), seconds(r.play_ms)])}
        ${pages > 1 ? `<div class="pages">
          ${page > 1 ? `<a href="${link(f,page-1)}">Previous</a>` : ''}
          Page ${count(page)} of ${count(pages)}
          ${page < pages ? `<a href="${link(f,page+1)}">Next</a>` : ''}</div>` : ''}
      </section>
      <section><h2>Completed flights <small>${name}</small></h2>
        <p>Newest ${count(latest.length)} of ${count(selected.completed)} · by completion time</p>
        ${detail('Completed flights', ['Finished (UTC)','Mode','Flight time'], latest,
          r => [r.finished ?? '—', MODES.get(r.mode) ?? 'Legacy', seconds(r.active_ms)])}
      </section>
    </div>`);
}

function table(title, headings, body) {
  return `<div class="scroll" role="region" aria-label="${escape(title)}" tabindex="0">
    <table aria-label="${escape(title)}"><thead><tr>${headings.map(h =>
      `<th scope="col">${escape(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const cells = values => values.map(x => `<td>${escape(x)}</td>`).join('');

function comparison(title, headings, chosen, byMode, values) {
  const body = [...MODES].map(([mode, label]) => {
    const row = byMode.get(mode) ?? {};
    return `<tr class="${mode}${mode === chosen ? ' chosen' : ''}"><th scope="row">${label}</th>${cells(values(row))}</tr>`;
  }).join('');
  return table(title, ['Mode', ...headings], body);
}

function detail(title, headings, items, values) {
  if (!items.length) return '<p class="empty">No matching records.</p>';
  return table(title, headings, items.map(r => `<tr>${cells(values(r))}</tr>`).join(''));
}

// Only the fixed stylesheet below needs permission in the embedding route's CSP.
function documentHTML(body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<title>Flight report · Little Updraft</title>
<style>
:root{color-scheme:light;--ink:#173e35;--muted:#526963;--rule:#dae3d9;--paper:#fffef9;--accent:#175443;
  font:15px/1.45 "Avenir Next",system-ui,sans-serif;color:var(--ink);background:#f6f4ea}
*{box-sizing:border-box}
body,h1,h2,dl,dd,p{margin:0}
body{background:linear-gradient(170deg,#e2edde,transparent 390px)}
main{width:min(1152px,94%);margin:auto;padding:32px 0 52px}
header,.hero,.filters,form,nav,.pages{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
header{font-weight:800;letter-spacing:-.5px;font-size:20px;gap:9px}
header span{margin-left:auto;text-transform:uppercase;letter-spacing:2px;font-size:11px;color:var(--muted)}
.hero,.filters{justify-content:space-between}
.hero{margin:26px 0 20px}
h1{font-size:clamp(34px,5vw,50px);letter-spacing:-.055em;line-height:1.08}
.hero span{color:var(--muted);font-size:14px;font-weight:600}
a,button,input{color:var(--accent);font:inherit;accent-color:var(--accent);min-width:0}
a{font-weight:700;text-underline-offset:3px}
a:focus-visible,button:focus-visible,input:focus-visible,.scroll:focus-visible{outline:3px solid #aa5012;outline-offset:2px}
nav{gap:2px;background:#e0e7da;border-radius:14px;padding:4px}
nav a{border-radius:11px;padding:10px 18px;text-decoration:none;text-align:center;flex:1}
nav a:hover{background:#f6f9f1}
nav a[aria-current],button{background:var(--accent);color:white}
button{font-weight:700;border:none;border-radius:10px;padding:11px 18px;cursor:pointer}
button:hover{background:#103a2d}
form{font-size:14px;gap:9px}
label{font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px}
input{display:block;background:var(--paper);padding:8px 10px;min-height:42px;border:1px solid #b3c9ba;border-radius:9px}
form a{padding:9px 2px}
section{min-width:0;margin-top:30px}
h2{font-size:21px;line-height:1.25;letter-spacing:-.65px;margin:0 0 13px}
small{font-size:13px;color:var(--muted);letter-spacing:0;font-weight:600;margin-left:10px}
p,.pages{color:var(--muted);font-size:13px;margin-top:8px}
.note{margin:12px 0 0;max-width:none}
dl,.details{display:grid;gap:12px;grid-template-columns:repeat(5,minmax(0,1fr))}
dl div,.scroll,.empty{border-radius:16px;background:var(--paper);border:1px solid var(--rule);box-shadow:0 2px 2px #193b3210}
dl div{padding:17px 18px;overflow-wrap:anywhere}
dl div:first-child{background:var(--ink);color:#fffdf4;border-color:transparent}
dt{font-weight:700;font-size:14px}
dd:first-of-type{font-weight:700;font-size:clamp(21px,2.5vw,31px);letter-spacing:-.04em;margin:4px 0}
dd:last-child{color:var(--muted);font-size:12px}
dl div{container-type:inline-size}
dl div:last-child dd:first-of-type{font-size:clamp(16px,14cqi,31px);line-height:1.45;min-height:clamp(30px,3.625vw,45px);align-content:center}
dl div:first-child dd:last-child{color:#bee5c7}
.scroll{overflow:auto}
table,dd{font-variant-numeric:tabular-nums}
table{border-spacing:0;width:100%;font-size:14px;white-space:nowrap}
th,td{padding:12px 15px;text-align:right;border-bottom:1px solid var(--rule)}
th:first-child,td:first-child{text-align:left}
@media(min-width:821px){thead th:first-child{left:0;z-index:2}}
thead th{background:#e9eee4;color:#345147;font-size:13px;position:sticky;top:0;z-index:1}
tbody tr:last-child>*{border-bottom:0}
tbody th{position:sticky;left:0;background:var(--paper)}
tbody th:before{content:"";display:inline-block;width:9px;height:9px;border-radius:99px;background:var(--ink);margin-right:10px}
.normal th:before{background:#269569}.hard th:before{background:#df6b2c}.insane th:before{background:#8860bf}
.chosen>*{background:#e3f3dd;font-weight:700}
tbody tr:hover>*{background:#fff1ca}
.legacy{border-left:3px solid #c6782a;padding-left:10px}
.details{grid-template-columns:1fr 1fr;gap:20px}
.details .scroll{max-height:430px;margin-top:12px}
.details td{padding-block:9px}
.details h2{margin-bottom:6px}
.empty{padding:20px}
.pages{justify-content:center}
@media(max-width:1000px){
  dl{grid-template-columns:repeat(4,minmax(0,1fr))}
  dl div:first-child{grid-column:1/-1;display:flex;align-items:center;gap:8px}
  dl div:first-child dd:first-of-type{margin:0 0 0 auto;order:3}
  .details{grid-template-columns:1fr;gap:0}
  .filters{align-items:flex-start;flex-direction:column}
}
@media(max-width:820px){
  /* Transpose only the comparison tables for narrow screens. */
  main>section table,main>section tbody{display:flex}
  main>section tbody,main>section tbody tr{flex:1}
  main>section thead{position:sticky;left:0;z-index:2}
  main>section tr{display:flex;flex-direction:column}
  main>section tr>*{font:600 clamp(11px,2.96vw,13px)/1.4 system-ui,sans-serif;text-align:right;padding:10px 3px;position:static}
  main>section tr>th:first-child{text-align:right}
  main>section thead tr>th,main>section thead tr>th:first-child{text-align:left;padding-left:9px}
  main>section tbody tr>th{font-weight:750}
  main>section tbody th:before{width:6px;height:6px;margin-right:4px}
  main>section tbody tr:last-child>*{border-bottom:1px solid var(--rule);padding-right:9px}
  main>section tr>*:last-child,main>section tbody tr:last-child>*:last-child{border-bottom:0}
}
@media(max-width:650px){
  main{width:92%;padding-top:18px}
  header{font-size:18px}header span{font-size:10px;letter-spacing:1px}
  dl div:last-child dd:first-of-type{font-size:clamp(16px,14cqi,21px)}
  .hero{gap:6px;margin:21px 0 16px}.hero span{width:100%}
  nav{width:100%;font-size:14px;flex-wrap:nowrap}nav a{padding:11px 4px}
  form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:8px}
  label{display:block}input{width:100%;margin-top:3px;font-size:14px;padding:6px}
  form a{text-align:center}
  h2{font-size:19px}small{font-size:12px;margin-left:6px}
  dl{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  dl div{padding:12px}
  dt,table,thead th{font-size:13px}th,td{padding:10px}
  section{margin-top:22px}
}
</style></head>
<body><main>
<header>
<svg width="42" height="36" viewBox="0 0 48 40" aria-hidden="true">
  <path fill="#f7b845" stroke="#173e35" stroke-width="2" stroke-linejoin="round"
        d="M3 13 15 17Q16 4 29 4Q41 5 41 18Q40 34 24 35Q10 34 3 13Z"/>
  <path fill="#fff0bc" d="M15 30Q18 21 39 19Q36 38 15 30"/>
  <path fill="#e77331" stroke="#173e35" stroke-width="2" d="M39 15 47 19 39 22Z"/>
  <path fill="#ffdf81" stroke="#173e35" stroke-width="2" stroke-linejoin="round" d="M23 25Q8 27 4 6Q23 9 23 25Z"/>
  <circle cx="32" cy="13.5" r="3" fill="#173e35"/><circle cx="33" cy="12.5" r="1" fill="white"/>
</svg>
Little Updraft <span>Private analytics</span>
</header>${body}
</main></body></html>`;
}
