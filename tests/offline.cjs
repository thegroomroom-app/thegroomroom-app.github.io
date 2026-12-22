// Run with Node and Playwright installed, using a local Edge browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const waitForWaitingWorker = require('./waiting.cjs');
const generate = require('../tools/shell.cjs');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const types = {js: 'text/javascript', css: 'text/css', html: 'text/html; charset=utf-8',
  png: 'image/png', webmanifest: 'application/manifest+json'};
const files = ['index.html', 'style.css', 'storage.js', 'appointments.js', 'calendar.js',
  'backup.js', 'offline.js', 'customers.js', 'manifest.webmanifest', ...JSON.parse(read('manifest.webmanifest')).icons
    .map(icon => icon.src.slice(2))];

// Serve the original release, then simulate different deployments entirely in memory.
const previous = Object.fromEntries(files.filter(f => !['offline.js','customers.js'].includes(f)).map(f =>
  [f, execFileSync('git', ['show', '8463aaa:' + f], {cwd: root})]));
const current = Object.fromEntries([...files, 'sw.js'].map(f => [f, read(f)]));
const next = {...current, 'index.html': current['index.html'].toString().replace('v0.9.4', 'TEST-NEXT'),
  'calendar.js': current['calendar.js'].toString().replace(/\r\n/g, '\n') + '\nwindow.nextCalendar = true;\n'};
Object.assign(next, generate(f => next[f]));
let release = previous;
let fault = '';
let attempts = 0;
const server = http.createServer((req, res) => {
  if (fault === 'offline') return req.socket.destroy();
  const file = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!Object.hasOwn(release, file)) return res.writeHead(404).end();
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', types[file.split('.').pop()]);
  if (file === 'calendar.js' && release === next) {
    attempts++;
    if (fault === 'missing') return res.writeHead(503).end();
    if (fault === 'stale') return res.end(current[file]);
  }
  res.end(release[file]);
});

async function test() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const errors = [];
  const profile = fs.mkdtempDisposableSync(path.join(require('node:os').tmpdir(), 'tgr-offline-'));
  async function launch(offline) {
    const browser = await chromium.launchPersistentContext(profile.path, {channel: 'msedge', headless: true, offline});
    browser.setDefaultTimeout(15000);
    return browser;
  }
  let context = await launch(false);
  const page = context.pages()[0];
  async function checkConnection(target, online) {
    await target.waitForFunction(expected => navigator.onLine === expected, online);
    assert.equal(await target.locator('#offline').count(), 0);
    assert.doesNotMatch(await target.innerText('body'), /Χωρίς σύνδεση/i);
  }
  const rows = () => page.evaluate(() => new Promise((resolve, reject) => {
    const request = database.transaction('appointments').objectStore('appointments').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
  const open = async (target, suffix = '') => {
    const response = await target.goto(url + suffix);
    await target.waitForSelector('#create:enabled');
    return response.fromServiceWorker();
  };
  const save = async () => {
    await page.click('#booking .primary');
    await page.waitForSelector('#editor', {state: 'hidden'});
  };
  async function checkCounts(count) {
    await page.click('#create');
    await page.click('#dateChoice');
    for (const grid of ['#days', '#monthGrid']) {
      const selected = page.locator(grid + ' [aria-pressed=true]');
      assert.equal(await selected.getAttribute('data-count'), String(count));
      assert.equal(await selected.evaluate(b => getComputedStyle(b,'::after').content), '"' + count + '"');
      assert.equal(await selected.evaluate(b => getComputedStyle(b,'::after').color), 'rgb(255, 255, 255)');
      const today = page.locator(grid + ' [aria-current=date]');
      assert.equal(await today.getAttribute('data-count'), String(count));
      assert.notEqual(await today.evaluate(b => getComputedStyle(b).boxShadow), 'none');
      const empty = page.locator(grid + ' button:not([data-count])').first();
      assert.equal(await empty.evaluate(b => getComputedStyle(b,'::after').content), 'none');
    }
    await page.click('#editor .close');
  }
  async function create(pet, start) {
    await page.click('#create');
    for (const [key, value] of Object.entries({customer: 'TEST ' + pet, pet, start, duration: '60'}))
      await page.fill('[name=' + key + ']', value);
    if (release === previous) await page.fill('[name=service]', 'TEST');
    else await page.getByRole('radio',{name:'Μπάνιο'}).check();
    await save();
  }
  context.on('page', target => target.on('pageerror', e => errors.push(e.message)));
  page.on('pageerror', e => errors.push(e.message));
  try {
    console.log('Edge', context.browser().version());
    await open(page);
    await create('A', '10:00');
    const original = await rows();
    assert.equal(original.length, 1);
    release = current;
    await open(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    assert.deepEqual(await rows(), original);
    const cached = await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys())[0]);
      return (await cache.keys()).map(r => new URL(r.url).pathname.slice(1)).sort();
    });
    assert.deepEqual(cached, [...files].sort());
    console.log('PASS upgrade from 8463aaa, unchanged IndexedDB, complete cache');

    fault = 'offline';
    await context.setOffline(true);
    await checkConnection(page, false);
    assert(await open(page, 'index.html?offline'));
    await checkConnection(page, false);
    await page.click('#next');
    for (const index of [5, 6]) {
      await page.locator('#days button').nth(index).click();
      await page.click('#create');
      await page.click('#dateChoice');
      for (const grid of ['#days', '#monthGrid']) {
        const selected = page.locator(grid + ' .weekend[aria-pressed=true]');
        assert.equal(await selected.evaluate(b => getComputedStyle(b).backgroundColor), 'rgb(17, 100, 82)');
        const weekend = page.locator(grid + ' .weekend[aria-pressed=false]').first();
        assert.equal(await weekend.evaluate(b => getComputedStyle(b).backgroundColor), 'rgb(243, 241, 236)');
        assert(await weekend.isEnabled());
      }
      assert.equal(await page.locator('#days .weekend').count(), 2);
      await page.click('#dateChoice');
      await page.click('#durations [value="60"]');
      assert.equal(await page.locator('#slots [aria-pressed]:visible').count(), 28);
      await page.click('#editor .close');
      await page.click('#confirmAction .primary');
    }
    console.log('PASS weekend colors, selection and available hours in both offline calendars');
    await page.click('#today');
    await page.click('#weekView');
    assert.equal(await page.locator('.card').count(), 1);
    await page.click('#dayView');
    await checkCounts(1);
    await create('B', '12:00');
    await checkCounts(2);
    const card = page.locator('.card').filter({hasText: 'B'});
    await card.click();
    await page.click('#edit');
    assert(await page.getByRole('radio',{name:'Μπάνιο'}).isChecked());
    await page.fill('[name=start]', '13:00');
    await page.fill('[name=duration]', '120');
    await page.click('#dateChoice');
    const anotherDay = page.locator('#monthGrid button:not([aria-current])').first();
    await anotherDay.click();
    await save();
    assert.equal(await page.locator('#days [aria-pressed=true]').getAttribute('data-count'), '1');
    await page.click('#create');
    await page.click('#dateChoice');
    const originalDate = page.locator('#monthGrid [aria-current=date]');
    assert.equal(await originalDate.getAttribute('data-count'), '1');
    assert.equal(await originalDate.evaluate(b => getComputedStyle(b,'::after').color), 'rgb(17, 100, 82)');
    assert.equal(await page.locator('#monthGrid [data-count]').count(), 2);
    await page.click('#editor .close');
    await card.click();
    await page.click('#edit');
    await page.click('#dateChoice');
    await page.click('#pickToday');
    await save();
    await checkCounts(2);
    await card.click();
    await page.click('#complete');
    await page.waitForSelector('.card.completed');
    await checkCounts(2);
    await card.click();
    await page.click('#restore');
    await page.waitForSelector('#details', {state: 'hidden'});
    await card.click();
    await page.click('#cancel');
    await page.click('#confirmAction .primary');
    await page.waitForSelector('.card.cancelled');
    await checkCounts(1);
    await card.click();
    await page.click('#restore');
    await page.waitForSelector('#details', {state: 'hidden'});
    await checkCounts(2);
    await card.click();
    await page.click('#cancel');
    await page.click('#confirmAction .primary');
    await page.waitForSelector('.card.cancelled');
    const saved = await rows();
    assert.equal(saved.length, 2);
    assert.deepEqual(saved.find(r => r.pet === 'A'), original[0]);
    assert.equal(saved.find(r => r.pet === 'B').start, 780);
    assert.equal(saved.find(r => r.pet === 'B').status, 'cancelled');
    assert(await open(page));
    assert.deepEqual(await rows(), saved);
    await checkCounts(1);
    console.log('PASS offline week and month counts, date moves, duration, completion, cancellation, restore and reload');
    console.log('PASS offline start, calendar, create, edit, complete, restore, cancel, reload');

    fault = '';
    await context.setOffline(false);
    await checkConnection(page, true);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      await reg.update();
      window.failedUpdates = 0;
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'redundant') window.failedUpdates++;
        });
      });
    });
    const other = await context.newPage();
    for (const problem of ['missing', 'stale']) {
      release = next;
      fault = problem;
      const before = await page.evaluate(() => window.failedUpdates);
      const count = attempts;
      assert(await open(other));
      await page.waitForFunction(n => window.failedUpdates > n, before);
      assert(attempts > count);
      assert.equal(await other.innerText('header small'), 'v0.9.4');
      assert.equal(await other.evaluate(() => window.nextCalendar), undefined);
      fault = 'offline';
      await context.setOffline(true);
      assert(await open(other));
      assert.deepEqual(await other.evaluate(() => appointments), saved);
      console.log('PASS failed update retains old offline build:', problem);
      release = current;
      fault = '';
      await context.setOffline(false);
      await other.evaluate(async () => (await navigator.serviceWorker.ready).update());
    }

    await page.locator('.card').filter({hasText: 'A'}).first().click();
    await page.click('#edit');
    await page.fill('#booking [name=notes]', 'TEST EDIT');
    await other.click('#create');
    await other.fill('[name=pet]', 'TEST NEW');
    // Only reconnection triggers this update, with both forms still open.
    await context.setOffline(true);
    await checkConnection(page, false);
    assert.equal(await page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), false);
    release = next;
    await context.setOffline(false);
    await checkConnection(page, true);
    await waitForWaitingWorker(page);
    console.log('PASS reconnection downloads update without displaying network status');
    assert.equal(await page.inputValue('#booking [name=notes]'), 'TEST EDIT');
    assert.equal(await other.inputValue('[name=pet]'), 'TEST NEW');
    await save();
    const finalRows = await rows();
    assert.equal(finalRows.find(r => r.pet === 'A').notes, 'TEST EDIT');
    await page.close();
    assert(await other.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting));
    assert.equal(await other.inputValue('[name=pet]'), 'TEST NEW');
    const fresh = await context.newPage();
    await require('./activation.cjs')(context, fresh, other, url);
    fault = 'offline';
    await context.setOffline(true);
    assert(await open(fresh));
    assert.equal(await fresh.innerText('header small'), 'TEST-NEXT');
    assert.equal(await fresh.evaluate(() => window.nextCalendar), true);
    assert.deepEqual(await fresh.evaluate(() => appointments), finalRows);
    assert.equal(await fresh.evaluate(async () => (await caches.keys()).length), 1);
    assert.deepEqual(errors, []);
    console.log('PASS two drafts protected, automatic activation, offline version and data verified');
    await context.close();
    context = await launch(true);
    const restarted = context.pages()[0];
    assert(await open(restarted));
    await checkConnection(restarted, false);
    assert.equal(await restarted.innerText('header small'), 'TEST-NEXT');
    assert.deepEqual(await restarted.evaluate(() => appointments), finalRows);
    console.log('PASS offline browser restart with all records intact');
  } finally {
    await context.close();
    profile.remove();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
