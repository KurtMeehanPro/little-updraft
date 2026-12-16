// Run offline with Node 24+ via node --test analytics/dashboard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { renderReport, REPORT_CSP } from './dashboard.mjs';

const one = '2026-12-01';
const two = '2026-12-02';
const after = Date.UTC(2026, 11, 3);
const a = '12345678-1234-4123-8123-123456789abc';

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(`
    CREATE TABLE visits(visit TEXT PRIMARY KEY, first_day TEXT, loaded INTEGER, active_ms INTEGER);
    CREATE TABLE flights(visit TEXT, flight INTEGER, started INTEGER, active_ms INTEGER,
      mode TEXT, observed_ms INTEGER, completed_at INTEGER, started_at INTEGER,
      PRIMARY KEY(visit, flight));
  `);
  const insertVisit = sql.prepare('INSERT INTO visits VALUES(?,?,?,?)');
  const insertFlight = sql.prepare('INSERT INTO flights VALUES(?,?,?,?,?,?,?,?)');
  const queries = [];
  const db = {
    prepare(text) {
      const statement = sql.prepare(text);
      return { bind(...args) {
        queries.push(args);
        return {
          async all() { return {success:true, results:statement.all(...args)}; },
          async first() { return statement.get(...args) ?? null; },
        };
      }};
    },
  };
  return {
    queries,
    visit(key, day = one, loaded = 1) {
      // Deliberately different from all flight totals. Never use this as mode time.
      insertVisit.run(key, day, loaded, 900000);
    },
    flight(key, n, mode, finalMs, started = 1, observed = finalMs ?? 0,
           end = finalMs == null ? null : after + n) {
      insertFlight.run(key, n, started, finalMs, mode, observed, end, started ? after - 1 : null);
    },
    async report(query = '') {
      sql.exec('PRAGMA query_only=ON');
      return renderReport(db, new URL('/private/report' + query, 'https://local.invalid'));
    },
  };
}

function mixed(t) {
  const f = fixture(t);
  f.visit(a);
  f.flight(a, 1, 'normal', 2000);
  f.flight(a, 2, 'hard', 8000);
  f.flight(a, 3, 'normal', 20000);
  f.flight(a, 4, 'hard', null, 1, 3000);
  f.visit('second-tab', two);
  f.flight('second-tab', 1, 'hard', 30000);
  f.flight('second-tab', 2, 'insane', 4999);
  f.flight('second-tab', 3, 'normal', 5000, 0);
  f.flight('second-tab', 4, 'insane', 0);
  f.flight('second-tab', 5, 'normal', null, 0, 600);
  f.visit('idle', two);
  f.visit('missed-load', two, 0);
  f.flight('missed-load', 1, 'normal', 29999, 0);
  f.flight('missed-load', 2, 'hard', null, 0, 1000);
  return f;
}

function table(html, label) {
  const body = html.split('<table aria-label="' + label + '">')[1]?.split('</tbody>')[0]?.split('<tbody>')[1];
  assert.ok(body, 'Missing table ' + label);
  return Array.from(body.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs),
    row => Array.from(row[1].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gs), cell => cell[1]));
}
function cards(html) {
  return Object.fromEntries(Array.from(html.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g),
    m => [m[1], m[2]]));
}

test('full-cohort counts, medians, buckets and visits are recomputed across modes', async t => {
  const f = mixed(t);
  const html = await f.report();
  assert.deepEqual(cards(html), {
    'Page loads':'3', 'Flight starts':'7', 'Visits that tried':'2',
    'Completed flights':'8', 'Active play':'104.598 s',
  });
  assert.deepEqual(table(html, 'Flight lengths'), [
    ['All','7','8','12.4998','6.5','3','4','1'],
    ['Normal','2','4','14.2498','12.5','1','3','0'],
    ['Hard','3','2','19','19','0','1','1'],
    ['Insane','2','2','2.4995','2.4995','2','0','0'],
  ]);
  assert.deepEqual(table(html,'Active play by visit'), [
    ['All','2','5','3','3','104.598','34.866'],
    ['Normal','1','1','1','3','57.599','19.1997'],
    ['Hard','2','2','2','3','42','14'],
    ['Insane','1','2','0','1','4.999','4.999'],
  ]);
  assert.deepEqual(table(html,'Tab visits'), [
    [two,'3','4','40.599 s'], [two,'0','1','30.999 s'], [one,'4','3','33 s'],
  ]);
  assert.equal(f.queries.length, 4);
  assert.doesNotMatch(html,/12345678-1234|second-tab|missed-load|legacy flights|<script|<link |\ssrc=|\sid=|https?:\/\//i);
});

test('mode changes details and selected metrics, never page loads or comparison rows', async t => {
  const f = mixed(t);
  const html = await f.report('?mode=hard');
  assert.deepEqual(cards(html), {
    'Page loads':'3','Flight starts':'3','Visits that tried':'2',
    'Completed flights':'2','Active play':'42 s',
  });
  assert.deepEqual(table(html, 'Completed flights'), [
    ['2026-12-03','Hard','8 s'], ['2026-12-03','Hard','30 s'],
  ]);
  assert.deepEqual(table(html, 'Tab visits'), [
    [two,'1','1','30 s'],[two,'0','0','1 s'],[one,'2','1','11 s'],
  ]);
  assert.deepEqual(table(html, 'Flight lengths'), table(await f.report(), 'Flight lengths'));
  const insane = await f.report('?mode=insane');
  assert.deepEqual(table(insane,'Completed flights').map(row => row[2]), ['0 s','4.999 s']);
  assert.equal(cards(insane)['Page loads'],'3');
});

test('UTC first_day bounds are inclusive even when the ends arrive days later', async t => {
  const f = mixed(t);
  const html = await f.report('?from=' + one + '&to=' + one + '&mode=normal');
  assert.match(html,/first recorded UTC day/);
  assert.deepEqual(cards(html), {
    'Page loads':'1','Flight starts':'2','Visits that tried':'1',
    'Completed flights':'2','Active play':'22 s',
  });
  assert.deepEqual(table(html,'Completed flights').map(r => r[2]), ['20 s','2 s']);
  assert.equal(cards(await f.report('?from=' + two))['Page loads'],'2');
  assert.equal(cards(await f.report('?to=' + one))['Page loads'],'1');
  assert.equal(cards(await f.report('?from=' + one + '&to=' + two))['Page loads'],'3');
  assert.equal(cards(await f.report('?from=2026-12-03'))['Page loads'],'0');
  assert.match(html,/\?mode=hard&amp;from=2026-12-01&amp;to=2026-12-01/);
});

test('no completion is inferred from a start or a cumulative progress observation', async t => {
  const f = fixture(t);
  f.visit(a);
  f.flight(a, 1, 'insane', null);
  f.flight(a, 2, 'insane', null, 0, 1234);
  const html = await f.report('?mode=insane');
  assert.deepEqual(table(html,'Flight lengths')[3], ['Insane','1','0','—','—','0','0','0']);
  assert.deepEqual(table(html,'Tab visits'), [[one,'1','0','1.234 s']]);
  assert.equal(cards(html)['Active play'], '1.234 s');
  assert.match(html, /No matching records/);
});

test('legacy rows are included only in All and null completion dates sort last', async t => {
  const f = fixture(t);
  f.visit(a);
  f.flight(a, 1, null, 1010, 1, 1010, null);
  f.flight(a, 2, 'normal', 2020);
  const all = await f.report();
  assert.match(all,/All includes legacy flights/);
  assert.deepEqual(table(all,'Completed flights'), [
    ['2026-12-03','Normal','2.02 s'], ['—','Legacy','1.01 s'],
  ]);
  assert.equal(cards(all)['Active play'],'3.03 s');
  const normal = await f.report('?mode=normal');
  assert.equal(cards(normal)['Active play'],'2.02 s');
  assert.deepEqual(table(normal,'Tab visits'), [[one,'1','1','2.02 s']]);
  assert.equal(table(normal,'Completed flights').length,1);
  const empty = await f.report('?from=' + two);
  assert.doesNotMatch(empty,/legacy flights/);
});

test('newest 500 limit follows mode selection, full summary keeps older flights', async t => {
  const f = fixture(t);
  f.visit(a);
  // Insert in reverse time order. The two oldest Normal rows affect the mean.
  for (let i=503; i>=1; i--) f.flight(a, i, 'normal', i<=2 ? 31000 : i);
  f.flight(a, 504, 'hard', 99999);
  f.flight(a, 505, 'normal', null, 1, 700);
  const html = await f.report('?mode=normal');
  const latest = table(html, 'Completed flights');
  assert.equal(latest.length,500);
  assert.equal(latest[0][2],'0.503 s');
  assert.equal(latest.at(-1)[2],'0.004 s');
  assert.ok(latest.every(r => r[1] === 'Normal'));
  assert.match(html,/Newest 500 of 503/);
  assert.deepEqual(table(html,'Flight lengths')[1], ['Normal','504','503','0.3753','0.254','501','0','2']);
  assert.equal(cards(html)['Active play'],'189.453 s');
  const all = await f.report();
  assert.equal(table(all,'Completed flights')[0][1],'Hard');
  assert.equal(table(all,'Completed flights').length,500);
  assert.equal(cards(all)['Completed flights'],'504');
});

test('equal times across tabs survive, and visit pages retain mode and date filters', async t => {
  const f = fixture(t);
  for (let i=0;i<53;i++) {
    f.visit('private-visit-' + i);
    f.flight('private-visit-' + i,1,'hard',1250);
  }
  const first = await f.report('?mode=hard&to=' + one);
  assert.equal(table(first,'Tab visits').length,50);
  assert.equal(table(first,'Completed flights').length,53);
  assert.equal(cards(first)['Visits that tried'],'53');
  assert.match(first,/\?mode=hard&amp;to=2026-12-01&amp;page=2/);
  const last = await f.report('?mode=hard&to=' + one + '&page=2');
  assert.equal(table(last,'Tab visits').length,3);
  assert.doesNotMatch(last,/private-visit-/);
});

test('empty selection, progress-only tabs, and zero-valued results stay distinct', async t => {
  const f = fixture(t);
  f.visit(a);
  f.flight(a, 1, 'normal', null, 0, 1111);
  const empty = await f.report('?mode=hard');
  assert.equal(cards(empty)['Page loads'],'1');
  assert.equal(cards(empty)['Active play'],'0 s');
  assert.doesNotMatch(empty,/NaN|undefined|Infinity/);
  const all = await f.report();
  assert.equal(cards(all)['Visits that tried'],'0');
  assert.equal(cards(all)['Flight starts'],'0');
  assert.equal(cards(all)['Active play'],'1.111 s');
});

test('bad mode, repeated inputs, invalid calendar ranges and page values fail before SQL', async t => {
  const f = fixture(t);
  for (const q of ['mode=%3Cscript%3E','mode=legacy','mode=constructor','mode=hard&mode=normal',
    'from=2026-02-29','from=2026-12-03&to=2026-12-02','page=0','page=-2','to=2026-01-01%27']) {
    const html = await f.report('?' + q);
    assert.ok(html.includes('Check your filters'));
    assert.ok(!html.includes('<script'));
  }
  assert.equal(f.queries.length,0);
});

test('database text is escaped and report links omit unrelated query data', async t => {
  const f = fixture(t);
  f.visit(a, '2026-01-01<img src=x onerror="bad">&');
  f.flight(a,1,'normal',1000);
  const html = await f.report('?secret=do-not-forward');
  assert.ok(!html.includes('do-not-forward') && !html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;bad&quot;&gt;&amp;'));
});

test('odd median, completion time ordering independent of flight number, exact bucket boundaries', async t => {
  const f = fixture(t);
  f.visit(a);
  f.visit('another');
  f.flight(a, 1, 'hard', 4999, 1, 4999, after + 50);
  f.flight(a, 2, 'hard', 30000, 1, 30000, after + 100);
  f.flight('another', 1, 'hard', 5000, 1, 5000, after + 999);
  const html = await f.report('?mode=hard');
  assert.deepEqual(table(html,'Completed flights').map(r => r[2]), ['5 s','30 s','4.999 s']);
  assert.deepEqual(table(html,'Flight lengths')[2].slice(4), ['5','1','1','1']);
});

test('the private router can allow exactly the stylesheet in the returned HTML', async t => {
  const f = fixture(t);
  const html = await f.report();
  const [css] = Array.from(html.matchAll(/<style>(.*?)<\/style>/gs), m => m[1]);
  const hash = createHash('sha256').update(css).digest('base64');
  assert.equal(REPORT_CSP,
    `default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
  assert.doesNotMatch(html, /<script|\sstyle=|\son\w+=|\ssrc=/i);
  assert.equal(cards(html)['Page loads'], '0');
  assert.match(html, /<h2>Tab visits[\s\S]*<h2>Completed flights/);
});
