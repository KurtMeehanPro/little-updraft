// Offline. Run with Node 24 or newer. The Worker receives synthetic Requests
// directly. SQLite executes the production schema and bound SQL in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.mjs';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const legacy = readFileSync(new URL('./fixtures/schema-v1.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('./migrations/0001_flight_modes.sql', import.meta.url), 'utf8');
const origin = 'https://example.github.io';
const visit = '4f928bf8-3b9a-4045-9dc1-092fcb63e642';
const other = '18ba9763-c334-4f22-8162-27ddfbd038de';
const load = { type: 'page_load', visit, flight: 0, mode: null, activeMs: 0, visitMs: 0 };
const start = (flight, visitMs, mode = 'normal') =>
  ({ ...load, type: 'flight_start', flight, mode, visitMs });
const end = (flight, activeMs, visitMs, mode = 'normal') =>
  ({ ...load, type: 'flight_end', flight, mode, activeMs, visitMs });
const progress = (flight, activeMs, visitMs = activeMs, mode = 'normal') =>
  ({ ...load, type: 'visit_progress', flight, mode, activeMs, visitMs });

function migrate(db, sql = migration) {
  // Model D1's migration transaction. The migration file itself has no BEGIN.
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function fixture(t, initialSchema = schema) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(initialSchema);
  let batches = 0;
  const DB = {
    prepare(sql) {
      return { bind: (...args) => ({ sql, args }) };
    },
    async batch(writes) {
      batches++;
      db.exec('BEGIN');
      try {
        const results = writes.map(({ sql, args }) => {
          const { changes } = db.prepare(sql).run(...args);
          return { success: true, meta: { changes } };
        });
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB, ALLOWED_ORIGIN: origin };
  async function send(event, status = 204, options = {}) {
    const { path = '/event', method = 'POST', extra = {}, raw, config = env } = options;
    const headers = new Headers({ Origin: origin, 'Content-Type': 'text/plain;charset=UTF-8' });
    for (const [name, value] of Object.entries(extra)) {
      if (value === null) headers.delete(name);
      else headers.set(name, value);
    }
    const body = method === 'POST' ? (raw ?? JSON.stringify(event)) : undefined;
    const request = new Request('https://local.invalid' + path, {
      method, headers, body, duplex: 'half', credentials: 'omit', referrerPolicy: 'no-referrer'
    });
    // Request supplies text/plain for string bodies, even with no explicit header.
    if (extra["Content-Type"] === null) request.headers.delete("Content-Type");
    const res = await worker.fetch(request, config);
    assert.equal(res.status, status);
    assert.equal(await res.text(), '');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.has('set-cookie'), false);
    assert.equal(res.headers.has('access-control-allow-credentials'), false);
    assert.equal(res.headers.get('access-control-allow-origin'),
      [403, 404].includes(status) ? null : origin);
    return res;
  }
  const rows = sql => db.prepare(sql).all().map(row => Object.values(row));
  return { db, rows, send, batches: () => batches };
}

test('one global load and three modes across retries, with unfinished progress', async t => {
  const { rows, send } = fixture(t);
  const [[before]] = rows("SELECT date('now')");
  for (const event of [load, load, start(1, 0), progress(1, 1000), progress(1, 1000),
    end(1, 1450, 1450), start(2, 1450, 'hard'), end(2, 2450, 3900, 'hard'),
    start(3, 3900, 'insane'), progress(3, 120, 4020, 'insane'),
    progress(3, 200, 4100, 'insane'), progress(3, 200, 4100, 'insane')]) await send(event);
  assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[1, 4100]]);
  const [[day, after]] = rows("SELECT first_day, date('now') FROM visits");
  assert.ok(day === before || day === after);
  assert.deepEqual(rows('SELECT SUM(started), COUNT(active_ms), AVG(active_ms) FROM flights'), [[3, 2, 1950]]);
  assert.deepEqual(rows(`SELECT mode, SUM(started), COUNT(active_ms), SUM(observed_ms)
    FROM flights GROUP BY mode ORDER BY mode`),
    [['hard', 1, 1, 2450], ['insane', 1, 0, 200], ['normal', 1, 1, 1450]]);
});

test('all 720 orders with duplicate delivery converge across two flights', async t => {
  const { db, rows, send } = fixture(t);
  function* permutations(items) {
    if (!items.length) yield [];
    for (const item of items) {
      for (const rest of permutations(items.filter(x => x !== item))) yield [item, ...rest];
    }
  }
  let cases = 0;
  const events = [load, start(1, 0), progress(1, 1900), end(1, 4750, 4750),
    start(2, 4750, 'hard'), progress(2, 150, 4900, 'hard')];
  for (const order of permutations(events)) {
    db.exec('DELETE FROM visits');
    for (const event of [...order, ...order]) await send(event);
    assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[1, 4900]]);
    assert.deepEqual(rows(`SELECT flight, mode, started, active_ms, observed_ms,
      started_at IS NOT NULL, completed_at IS NOT NULL FROM flights ORDER BY flight`),
      [[1, 'normal', 1, 4750, 4750, 1, 1], [2, 'hard', 1, null, 150, 1, 0]]);
    cases++;
  }
  assert.equal(cases, 720);
});

test('progress alone and a zero-length end never invent starts, loads or timestamps', async t => {
  const { rows, send } = fixture(t);
  let now = 1780000000123;
  t.mock.method(Date, 'now', () => now);
  const state = 'SELECT flight, started, active_ms, observed_ms, started_at, completed_at FROM flights ORDER BY flight';
  await send(progress(9, 50, 5100));
  assert.deepEqual(rows(state), [[9, 0, null, 50, null, null]]);
  await send(end(8, 0, 5050));
  assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[0, 5100]]);
  assert.deepEqual(rows(state), [[8, 0, 0, 0, null, now], [9, 0, null, 50, null, null]]);
  const ended = now;
  now += 100;
  await send(start(8, 5050));
  const started = now;
  now += 500;
  await send(end(8, 800, 5900));
  await send(progress(8, 900, 6000));
  await send(start(8, 7100));
  await send(load);
  assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[1, 5100]]);
  assert.deepEqual(rows(state), [[8, 1, 0, 0, started, ended], [9, 0, null, 50, null, null]]);
});

test('reordered progress uses a maximum until the first final value freezes the flight', async t => {
  const { rows, send } = fixture(t);
  let now = 1780000011234;
  t.mock.method(Date, 'now', () => now);
  const started = now;
  await send(start(2, 500, 'hard'));
  now += 100;
  await send(start(2, 8000, 'hard'));
  await send(progress(2, 260, 760, 'hard'));
  await send(progress(2, 400, 900, 'hard'));
  await send(progress(2, 370, 9999, 'hard'));
  await send(progress(2, 400, 9998, 'hard'));
  const state = 'SELECT started_at, completed_at, active_ms, observed_ms FROM flights';
  assert.deepEqual(rows(state), [[started, null, null, 400]]);
  assert.deepEqual(rows('SELECT active_ms FROM visits'), [[900]]);
  const ended = now;
  await send(end(2, 660, 1160, 'hard'));
  now += 200;
  await send({ ...end(2, 700, 9000, 'hard'), visit: visit.toUpperCase() });
  await send(start(2, 12000, 'hard'));
  await send(progress(2, 1900, 2400, 'hard'));
  await send(progress(2, 200, 700, 'hard'));
  assert.deepEqual(rows('SELECT visit,active_ms FROM visits'), [[visit, 1160]]);
  assert.deepEqual(rows(state), [[started, ended, 660, 660]]);
});

test('conflicting modes do not affect flight or tab, even when progress arrived first', async t => {
  const { send, rows } = fixture(t);
  await send(progress(5, 300, 1200, 'insane'));
  await send(start(5, 2000, 'normal'));
  await send(end(5, 600, 3000, 'hard'));
  await send(progress(5, 800, 3500, 'hard'));
  const state = 'SELECT mode, started, active_ms, observed_ms, started_at, completed_at FROM flights';
  assert.deepEqual(rows(state), [['insane', 0, null, 300, null, null]]);
  assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[0, 1200]]);
  await send(start(5, 900, 'insane'));
  await send(end(5, 475, 1375, 'insane'));
  await send(end(5, 1600, 2800, 'normal'));
  await send(progress(5, 3000, 5000, 'hard'));
  assert.deepEqual(rows('SELECT mode, started, active_ms, observed_ms FROM flights'),
    [['insane', 1, 475, 475]]);
  assert.deepEqual(rows('SELECT loaded, active_ms FROM visits'), [[0, 1375]]);
});

test('separate page instances can both have flight 1 and expire independently', async t => {
  const { rows, db, send } = fixture(t);
  for (const key of [visit,other]) {
    for (const event of [load, load, start(1,0), end(1, 111, 111)]) await send({...event, visit:key});
  }
  assert.deepEqual(rows('SELECT SUM(loaded), SUM(active_ms) FROM visits'), [[2,222]]);
  assert.deepEqual(rows('SELECT COUNT(*) FROM flights'), [[2]]);
  db.prepare('DELETE FROM visits WHERE visit=?').run(visit);
  assert.deepEqual(rows('SELECT visit FROM flights'), [[other]]);
});

test('exact fields, UUIDv4, type-specific constraints and bounded integer milliseconds', async t => {
  const { send, batches } = fixture(t);
  const invalid = [null, [], 1, 'event', {}, { ...load, score: 12 }, { ...load, ip: 'x' },
    { ...load, visitMs: undefined }, { ...load, type: 'flap' }, { ...load, flight:1 },
    { ...load, mode:'normal' }, { ...load, mode:undefined }, { ...load, activeMs:1 },
    { ...load, visitMs:2 }, start(0,0), end(0,2,2), end(1,3,2),
    { ...start(1,2), activeMs:1 }, { ...start(1,0), started_at:2 }, { ...end(1,0,0), completed_at:2 },
    ...[null, undefined, '', 'HARD', 'easy', 'insane ', ['normal'], {}, true, 1].flatMap(mode =>
      [start(1,0), end(1,2,2), progress(1,2)].map(event => ({ ...event, mode }))),
    progress(0,0), progress(1,3,2), progress(1,1,604800001), progress(1,1,1.4),
    end(2,-1,2), end(2,1.4,2), end(2,'1',2), progress(1, -1), progress(1, 604800001),
    progress(1,1.5), progress(1,null), progress(1, true), start(1.2,0),
    start(100001,0), start('1',0), start(-1,0), start(1,Number.MAX_SAFE_INTEGER),
    ...['x', visit + ' ', visit.replace('-4','-5'), visit.replace('-9dc1','-7dc1'), [visit], null]
      .map(key => ({ ...load, visit:key }))];
  for (const event of invalid) await send(event, 400);
  for (const raw of ['{', '', '{"__proto__":1}', new Uint8Array([0xc3,0x28])]) {
    await send(null, 400, { raw });
  }
  assert.equal(batches(),0);
  await send(progress(1, 0, 0));
  await send(progress(100000, 604800000, 604800000));
  await send(end(100000, 604800000, 604800000));
});

test('body bytes are capped even without a trustworthy Content-Length', async t => {
  const { send, batches } = fixture(t);
  await send(load,413,{extra:{'Content-Length':'513'}});
  await send(load,413,{raw: JSON.stringify(load).padEnd(513)});
  let stopped = false;
  const raw = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(200)); },
    cancel() { stopped = true; }
  });
  await send(load,413,{raw,extra:{'Content-Length':'100'}});
  assert.equal(stopped,true);
  assert.equal(batches(),0);
  await send(load,204,{raw:JSON.stringify(load).padEnd(512)});
});

test('only allowed origin, method, path, content type and credential-free requests reach D1', async t => {
  const { send, batches } = fixture(t);
  for (const value of [null, 'null', 'https://bad.invalid', origin + '.bad.invalid', origin + '/game']) {
    await send(load,403,{extra:{Origin:value}});
  }
  for (const key of ['Authorization','Cookie','Referer']) await send(load,403,{extra:{[key]:'x'}});
  await send(load,403,{config:{}});
  await send(load,404,{path:'/visits'});
  await send(load,404,{path:'/report',method:'GET'});
  await send(load,404,{path:'/report'});
  await send(load,404,{path:'/event?visit=1'});
  await send(load,405,{method:'GET'});
  await send(load,405,{method:'DELETE'});
  for (const value of ['application/json','text/plainx','text/plain;charset=utf-16',null]) {
    await send(load,415,{extra:{'Content-Type':value}});
  }
  await send(load,415,{extra:{'Content-Encoding':'gzip'}});
  const res = await send(undefined,204,{method:'OPTIONS',extra:{'Access-Control-Request-Method':'POST'}});
  assert.equal(res.headers.get('access-control-allow-methods'),'POST');
  assert.equal(batches(),0);
  await send(load,204,{extra:{'Content-Type':'text/plain'}});
});

test('a failed second write rolls back the visit and discloses nothing', async t => {
  const { db, send, rows } = fixture(t);
  await send(load);
  db.exec("CREATE TRIGGER force_failure BEFORE INSERT ON flights BEGIN SELECT RAISE(ABORT, 'sensitive details'); END;");
  await send(end(1,500,500),503);
  assert.deepEqual(rows('SELECT loaded,active_ms FROM visits'), [[1,0]]);
  assert.deepEqual(rows('SELECT * FROM flights'), []);
  db.exec('DROP TRIGGER force_failure');
  await send(end(1,500,500));
  assert.deepEqual(rows('SELECT active_ms FROM visits'), [[500]]);
  await send(load,503,{config:{ALLOWED_ORIGIN:origin}});
});

function seededLegacy(t) {
  const fixtureV1 = fixture(t, legacy);
  const { db } = fixtureV1;
  const addVisit = db.prepare('INSERT INTO visits (visit, first_day, loaded, active_ms) VALUES (?, ?, ?, ?)');
  addVisit.run(visit, '2026-03-02', 1, 425);
  addVisit.run(other, '2026-03-03', 0, 190);
  const addFlight = db.prepare('INSERT INTO flights (visit, flight, started, active_ms) VALUES (?, ?, ?, ?)');
  addFlight.run(visit, 1, 1, 425);
  addFlight.run(visit, 2, 1, null);
  addFlight.run(other, 1, 0, 0);
  return fixtureV1;
}

test('v1 migration keeps every original value and leaves old modes and receipt times unknown', async t => {
  const { db, rows, send } = seededLegacy(t);
  const allVisits = 'SELECT * FROM visits ORDER BY visit';
  const oldFields = 'SELECT visit, flight, started, active_ms FROM flights ORDER BY visit, flight';
  const visitsBefore = rows(allVisits);
  const flightsBefore = rows(oldFields);
  migrate(db);
  assert.deepEqual(rows(allVisits), visitsBefore);
  assert.deepEqual(rows(oldFields), flightsBefore);
  const recovered = 'SELECT mode, observed_ms, started_at, completed_at FROM flights ORDER BY visit, flight';
  assert.deepEqual(rows(recovered), [[null, 0, null, null], [null, 425, null, null], [null, 0, null, null]]);
  const snapshot = rows('SELECT * FROM flights ORDER BY visit, flight');
  await send(progress(2, 4000, 4425, 'insane'));
  await send(end(2, 4200, 4625, 'hard'));
  await send({ ...start(1, 6000), visit: other });
  assert.deepEqual(rows('SELECT * FROM flights ORDER BY visit, flight'), snapshot);
  assert.deepEqual(rows(allVisits), visitsBefore);

  await send({ ...load, visit: other });
  await send(progress(3, 23, 448, 'insane'));
  assert.deepEqual(rows('SELECT flight, mode, started, active_ms, observed_ms FROM flights WHERE flight = 3'),
    [[3, 'insane', 0, null, 23]]);
  await send(start(3, 425, 'insane'));
  await send(end(3, 30, 455, 'insane'));
  assert.deepEqual(rows('SELECT first_day, loaded, active_ms FROM visits ORDER BY first_day'),
    [['2026-03-02', 1, 455], ['2026-03-03', 1, 190]]);
  assert.deepEqual(rows('PRAGMA foreign_key_check'), []);
  assert.deepEqual(rows('PRAGMA integrity_check'), [['ok']]);
  db.prepare('DELETE FROM visits WHERE visit = ?').run(visit);
  assert.deepEqual(rows('SELECT visit, flight FROM flights'), [[other, 1]]);
});

test('an interrupted migration rolls back the table replacement and a replay cannot discard new data', async t => {
  const { db, rows, send } = seededLegacy(t);
  const all = 'SELECT * FROM flights ORDER BY visit, flight';
  const before = rows(all);
  assert.throws(() => migrate(db, migration + '\nINSERT INTO deliberately_missing_table VALUES (1);'),
    /deliberately_missing_table/);
  assert.deepEqual(rows(all), before);
  assert.deepEqual(rows("SELECT name FROM sqlite_schema WHERE name IN ('flights_recent', 'flights_v2')"), []);
  migrate(db);
  await send(end(3, 100, 525, 'hard'));
  const after = rows(all);
  assert.throws(() => migrate(db));
  assert.deepEqual(rows(all), after);
  assert.deepEqual(rows("SELECT name FROM sqlite_schema WHERE name = 'flights_v2'"), []);
});

test('fresh and upgraded databases have matching columns, constraints, foreign key and recent index', t => {
  const fresh = fixture(t);
  const upgraded = fixture(t, legacy);
  migrate(upgraded.db);
  for (const pragma of ['table_info(visits)', 'table_info(flights)', 'foreign_key_list(flights)',
    'index_list(flights)', 'index_xinfo(flights_recent)']) {
    assert.deepEqual(upgraded.rows('PRAGMA ' + pragma), fresh.rows('PRAGMA ' + pragma));
  }
  for (const { db, rows } of [fresh, upgraded]) {
    db.prepare('INSERT INTO visits (visit, loaded, active_ms) VALUES (?, 0, 0)').run(visit);
    const insert = db.prepare('INSERT INTO flights (visit, flight, started, mode) VALUES (?, ?, ?, ?)');
    assert.throws(() => insert.run(other, 1, 1, 'normal'), /FOREIGN KEY/);
    assert.throws(() => insert.run(visit, 1, 2, 'normal'), /CHECK/);
    assert.throws(() => insert.run(visit, 1, 1, 'unknown'), /CHECK/);
    assert.throws(() => insert.run(visit, 1, 0, null), /CHECK/);
    insert.run(visit, 1, 1, 'hard');
    assert.throws(() => insert.run(visit, 1, 1, 'insane'), /UNIQUE/);
    assert.deepEqual(rows('SELECT observed_ms, started_at, completed_at FROM flights'), [[0, null, null]]);
    assert.throws(() => db.exec('UPDATE flights SET observed_ms = -1'), /CHECK/);
    assert.throws(() => db.exec('UPDATE flights SET observed_ms = 604800001'), /CHECK/);
  }
});

test('recent completions use the index, exclude undated rows and break ties deterministically', async t => {
  const { db, rows, send } = seededLegacy(t);
  migrate(db);
  let now = 1780123000000;
  t.mock.method(Date, 'now', () => now);
  await send(end(3, 111, 536, 'hard'));
  now += 5;
  await send(end(5, 0, 600, 'insane'));
  await send(end(4, 64, 600));
  now += 50;
  await send(end(3, 750, 2500, 'hard'));
  await send(progress(6, 30, 630));
  const recent = `SELECT flight, mode, active_ms FROM flights WHERE completed_at IS NOT NULL
    ORDER BY completed_at DESC, visit, flight LIMIT 10`;
  assert.deepEqual(rows(recent), [[4, 'normal', 64], [5, 'insane', 0], [3, 'hard', 111]]);
  const plan = rows('EXPLAIN QUERY PLAN ' + recent).map(row => row.at(-1)).join(' ');
  assert.match(plan, /flights_recent/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
});

test('failed completion preserves progress and only the first committed end sets its time', async t => {
  const { db, send, rows } = fixture(t);
  const state = `SELECT v.active_ms AS tab_ms, f.observed_ms, f.active_ms, f.completed_at
    FROM visits v JOIN flights f USING (visit)`;
  let now = 1780234000000;
  t.mock.method(Date, 'now', () => now);
  await send(progress(2, 300, 600, 'normal'));
  db.exec("CREATE TRIGGER reject_end BEFORE UPDATE ON flights BEGIN SELECT RAISE(ABORT, 'test'); END;");
  await send(end(2, 450, 750), 503);
  assert.deepEqual(rows(state), [[600, 300, null, null]]);
  db.exec('DROP TRIGGER reject_end');
  now += 200;
  const firstCommit = now;
  await send(end(2, 450, 750));
  now += 100;
  await send(end(2, 500, 800));
  assert.deepEqual(rows(state), [[750, 450, 450, firstCommit]]);
});

test('the first end supersedes overreported progress without reducing the cumulative tab maximum', async t => {
  const { rows, send } = fixture(t);
  await send(progress(1, 1200, 1200));
  await send(end(1, 900, 900));
  await send(progress(1, 3000, 3000));
  assert.deepEqual(rows('SELECT started, observed_ms, active_ms FROM flights'), [[0, 900, 900]]);
  assert.deepEqual(rows('SELECT active_ms FROM visits'), [[1200]]);
});
