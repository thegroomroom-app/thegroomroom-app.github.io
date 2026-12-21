// Run with Node and Playwright installed, using a local Edge browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const generate = require('../tools/shell.cjs');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const types = {js: 'text/javascript', css: 'text/css', html: 'text/html; charset=utf-8',
  png: 'image/png', webmanifest: 'application/manifest+json'};
const files = ['index.html', 'style.css', 'storage.js', 'appointments.js', 'calendar.js',
  'backup.js', 'offline.js', 'manifest.webmanifest', ...JSON.parse(read('manifest.webmanifest')).icons
    .map(icon => icon.src.slice(2))];

// Serve the original release, then simulate different deployments entirely in memory.
const previous = Object.fromEntries(files.filter(f => f !== 'offline.js').map(f =>
  [f, execFileSync('git', ['show', '8463aaa:' + f], {cwd: root})]));
const current = Object.fromEntries([...files, 'sw.js'].map(f => [f, read(f)]));
const next = {...current, 'index.html': current['index.html'].toString().replace('v0.8.1', 'TEST-NEXT'),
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
  const rows = () => page.evaluate(() => transact(database, 'readonly', store => store.getAll()));
  const open = async (target, suffix = '') => {
    const response = await target.goto(url + suffix);
    await target.waitForSelector('#create:enabled');
    return response.fromServiceWorker();
  };
  const save = async () => {
    await page.click('#booking .primary');
    await page.waitForSelector('#editor', {state: 'hidden'});
  };
  async function create(pet, start) {
    await page.click('#create');
    for (const [key, value] of Object.entries({customer: 'TEST', pet, service: 'TEST', start, duration: '60'}))
      await page.fill('[name=' + key + ']', value);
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
    await page.click('#today');
    await page.click('#weekView');
    assert.equal(await page.locator('.card').count(), 1);
    await page.click('#dayView');
    await create('B', '12:00');
    const card = page.locator('.card').filter({hasText: 'B'});
    await card.click();
    await page.click('#edit');
    await page.fill('[name=start]', '13:00');
    await save();
    await card.click();
    await page.click('#complete');
    await page.waitForSelector('.card.completed');
    await card.click();
    await page.click('#restore');
    await page.waitForSelector('#details', {state: 'hidden'});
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
      assert.equal(await other.innerText('header small'), 'v0.8.1');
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
    await page.fill('[name=notes]', 'TEST EDIT');
    await other.click('#create');
    await other.fill('[name=pet]', 'TEST NEW');
    // Only reconnection triggers this update, with both forms still open.
    await context.setOffline(true);
    await checkConnection(page, false);
    assert.equal(await page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), false);
    release = next;
    await context.setOffline(false);
    await checkConnection(page, true);
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting);
    console.log('PASS reconnection downloads update without displaying network status');
    assert.equal(await page.inputValue('[name=notes]'), 'TEST EDIT');
    assert.equal(await other.inputValue('[name=pet]'), 'TEST NEW');
    await save();
    const finalRows = await rows();
    assert.equal(finalRows.find(r => r.pet === 'A').notes, 'TEST EDIT');
    await page.close();
    assert(await other.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting));
    assert.equal(await other.inputValue('[name=pet]'), 'TEST NEW');
    const fresh = await context.newPage();
    // Observe from the blank tab so closing the last client cannot discard the listener.
    const session = await context.newCDPSession(fresh);
    const activated = Promise.withResolvers();
    let waitingId;
    session.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
      for (const worker of versions) {
        if (worker.scriptURL !== url + 'sw.js') continue;
        if (worker.status === 'installed') waitingId ??= worker.versionId;
        if (worker.versionId === waitingId && worker.status === 'activated') activated.resolve();
      }
    });
    const timeout = setTimeout(() => activated.reject(
      new Error(`Waiting worker ${waitingId ?? 'unknown'} did not activate within 15s`)
    ), 15000);
    try {
      await session.send('ServiceWorker.enable');
      await other.close();
      await activated.promise;
    } finally {
      clearTimeout(timeout);
      await session.detach();
    }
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
