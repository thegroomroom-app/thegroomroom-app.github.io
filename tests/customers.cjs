const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const mime = {js:'text/javascript', css:'text/css', html:'text/html; charset=utf-8',
  png:'image/png', webmanifest:'application/manifest+json'};
const files = ['index.html','sw.js','style.css','offline.js','appointments.js','calendar.js',
  'storage.js','backup.js','manifest.webmanifest','icons/paw-192.png','icons/paw-512.png','icons/paw-maskable.png'];
const old = new Map(files.map(f => [f, execFileSync('git',['show','181369d:' + f], {cwd:root})]));
const current = new Map([...files,'customers.js'].map(f => [f, fs.readFileSync(path.join(root,f))]));
let release = old;
const server = http.createServer((req,res) => {
  const name = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  if (!release.has(name)) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':mime[name.split('.').pop()], 'Cache-Control':'no-store'});
  res.end(release.get(name));
});

async function testServices(browser, url) {
  release = new Map([...current.keys()].map(f => [f, execFileSync('git',['show','1c97a43:' + f],{cwd:root})]));
  const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  context.setDefaultTimeout(10000);
  const previous = await context.newPage();
  await previous.goto(url);
  await previous.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal(await previous.innerText('header small'),'v0.9.0');
  await previous.click('#create');
  const original = 'Μπάνιο και χτένισμα';
  for (const [field, value] of Object.entries({customer:'TEST', pet:'TEST PET', start:'11:00',
    duration:'75', price:'27,50', service:original})) {
    await previous.fill('#booking [name=' + field + ']',value);
  }
  await previous.click('#booking .primary');
  await previous.waitForSelector('#editor',{state:'hidden'});
  const before = await previous.evaluate(() => snapshot());
  release = current;
  await previous.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await previous.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting);
  const page = await context.newPage();
  await require('./activation.cjs')(context,page,previous,url);
  await context.setOffline(true);
  assert((await page.goto(url)).fromServiceWorker());
  await page.waitForSelector('#create:enabled');
  assert.equal(await page.innerText('header small'),'v0.9.1');
  assert.deepEqual(await page.evaluate(() => snapshot()),before);
  await page.locator('#agenda .free').first().tap();
  assert.equal(await page.inputValue('#booking [name=duration]'),'');
  assert.equal(await page.inputValue('#booking [name=price]'),'');
  assert.equal(await page.locator('#services :checked').count(),0);
  assert.deepEqual(await page.locator('#services label').allTextContents(),['Μπάνιο','Καλλωπισμός','Γενικό']);
  await page.getByRole('radio',{name:'Γενικό'}).tap();
  assert.equal(await page.inputValue('#booking [name=duration]'),'');
  assert.equal(await page.inputValue('#booking [name=price]'),'');
  await page.tap('#durations [value="90"]');
  assert.equal(await page.inputValue('#booking [name=duration]'),'90');
  await page.tap('#editor .bar .close');
  await page.tap('#confirmAction .primary');
  await page.tap('#customersButton');
  await page.tap('#matches button');
  assert((await page.innerText('#historyList')).includes(original));
  await page.tap('#historyList button');
  await page.tap('#edit');
  assert.equal(await page.locator('#services :checked').count(),0);
  assert((await page.innerText('#originalService')).includes(original));
  await page.tap('#booking .primary');
  await page.waitForSelector('#editor',{state:'hidden'});
  assert.deepEqual(await page.evaluate(() => snapshot()),before);
  await page.tap('#historyList button');
  await page.tap('#edit');
  await page.getByRole('radio',{name:'Καλλωπισμός'}).tap();
  await page.tap('#booking .primary');
  await page.waitForSelector('#editor',{state:'hidden'});
  const expected = structuredClone(before);
  expected.appointments[0].service = 'Καλλωπισμός';
  assert.deepEqual(await page.evaluate(() => snapshot()),expected);
  assert((await page.innerText('#historyList')).includes('Καλλωπισμός'));
  await context.close();
  console.log('PASS 1c97a43 offline upgrade, touch controls, empty defaults, exact history preservation and service-only change');
}

async function test() {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({channel:'msedge',headless:true});
  const context = await browser.newContext({viewport:{width:360,height:740}, acceptDownloads:true});
  context.setDefaultTimeout(7000);
  const errors = [], downloads = [];
  context.on('page', target => {
    target.on('pageerror', e => errors.push(e.message));
    target.on('download', d => downloads.push(d));
  });
  let p = await context.newPage();
  const click = q => p.click(q);
  const fill = (q,value) => p.fill(q,value);
  const count = q => p.locator(q).count();
  const data = () => p.evaluate(() => snapshot());
  const close = q => p.waitForSelector(q, {state:'hidden'});
  async function form(selector, values) {
    for (const [field,value] of Object.entries(values)) {
      if (field === 'service' && release === current) await p.getByRole('radio',{name:value}).check();
      else await fill(selector + ' [name=' + field + ']',value);
    }
    await click(selector + ' .primary');
    await close(selector);
  }
  async function exportJSON() {
    await click('#settingsButton');
    const dl = p.waitForEvent('download');
    await click('#exportAll');
    const payload = JSON.parse(fs.readFileSync(await (await dl).path(),'utf8'));
    await click('#settings .close');
    return payload;
  }
  async function upload(payload) {
    await p.setInputFiles('#backupFile',{name:'TEST.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(payload))});
  }
  async function restore(payload) {
    await upload(payload);
    await click('#confirmAction .primary');
    await p.waitForFunction(() => document.querySelector('#backupResult').textContent.includes('ολοκληρώθηκε'));
  }
  async function fits() {
    assert(await p.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open],#directory')]
      .every(el => el.scrollWidth <= el.clientWidth + 1)));
  }
  try {
    await p.goto(url);
    await p.waitForFunction(() => !!navigator.serviceWorker.controller);
    assert.equal(await p.innerText('header small'),'v0.8.1');
    for (const start of ['09:00','10:00']) {
      await click('#create');
      await form('#booking',{duration:'60',start,customer:'TEST OLD',pet:'OLD',service:'TEST',notes:'Original'});
    }
    const legacy = await exportJSON();
    assert.equal(legacy.schemaVersion,1);
    assert.equal(legacy.records.length,2);
    release = current;
    await p.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await p.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting);
    const fresh = await context.newPage();
    await require('./activation.cjs')(context,fresh,p,url);
    p = fresh;
    await context.setOffline(true);
    assert((await p.goto(url)).fromServiceWorker());
    await p.waitForSelector('#create:enabled');
    assert.equal(await p.innerText('header small'),'v0.9.1');
    assert.deepEqual(await data(),{appointments:legacy.records,customers:[],pets:[]});
    assert.equal(await p.evaluate(() => database.version),2);
    await p.locator('#agenda .card').first().click();
    await click('#edit');
    assert.match(await p.innerText('#originalService'),/TEST/);
    assert.equal(await count('#services :checked'),0);
    await form('#booking',{notes:'TEST update'});
    assert.equal((await data()).appointments.find(a => a.start === 540).service,'TEST');
    assert.equal((await data()).customers.length,0);
    console.log('PASS 181369d upgrade offline, old appointments unchanged and editable without linking');

    await click('#customersButton');
    assert.equal(await p.innerText('#customerCount'),'0');
    await click('#newCustomer');
    await fill('#recordForm [name=name]','Maria');
    assert.equal(await p.inputValue('#recordForm [name=name]'),'Maria');
    await click('#recordForm .transcription');
    assert.equal(await p.inputValue('#recordForm [name=name]'),'Μαρια');
    await form('#recordForm',{name:'Μαρία Παπαδοπούλου',phone:'+1 202 555 0100',notes:'TEST'});
    assert.equal(await p.getAttribute('#profileCall','href'),'tel:+12025550100');
    assert(await p.isHidden('#historyPet'));
    for (const name of ['Λούνα','Μόκα']) {
      await click('#newPet');
      await fill('#recordForm [name=name]','Louna');
      assert(await p.isVisible('#recordForm .transcription'));
      await form('#recordForm',{name,breed:'TEST',grooming:'G',behavior:'B',needs:'N'});
      assert.equal(await p.isVisible('#historyPet'),name === 'Μόκα');
    }
    await fits();
    assert.equal(await count('#petList .entry'),2);
    assert.equal(await count('#petList .bookPet'),2);
    assert.equal(await p.inputValue('#historyPet'),'');
    assert.equal(await p.innerText('#historyPet option:checked'),'Όλα');
    await click('#backList');
    for (const key of ['ΜΑΡΙΑ','ΠαΠαΔο','mArIa','papadopoul','202555','ΜΟΚΑ','moka','louna','luna']) {
      await fill('#directoryQuery',key);
      assert.equal(await count('#matches button'),1,key);
    }
    await fill('#directoryQuery','unknown');
    assert.equal(await count('#matches button'),0);
    assert.equal(await p.innerText('#customerCount'),'1');
    assert.equal(await count('.transcription:visible'),0);
    await fill('#directoryQuery','');
    await click('#matches button');
    await click('#bookCustomer');
    assert.equal(await p.inputValue('#booking [name=phone]'),'+1 202 555 0100');
    await p.locator('#petChoices button',{hasText:'Λούνα'}).click();
    assert(await p.isHidden('#booking [name=pet]'));
    await click('#petChoices button:last-of-type');
    assert(await p.isVisible('#booking [name=pet]'));
    await click('#editor .bar .close');
    await click('#confirmAction .primary');
    for (const name of ['Μόκα','Λούνα']) {
      await p.getByRole('button',{name:'Νέο ραντεβού για ' + name,exact:true}).click();
      assert.equal(await p.inputValue('#booking [name=customer]'),'Μαρία Παπαδοπούλου');
      assert.equal(await p.inputValue('#booking [name=pet]'),name);
      assert(await p.isHidden('#booking [name=pet]'));
      assert.match(await p.innerText('#petChoices [aria-pressed=true]'),new RegExp(name));
      if (name === 'Μόκα') await click('#editor .bar .close');
    }
    assert.equal(await p.inputValue('#booking [name=duration]'),'');
    assert.equal(await p.inputValue('#booking [name=price]'),'');
    assert.equal(await count('#services :checked'),0);
    await fill('#booking [name=duration]','60');
    await fill('#booking [name=start]','11:00');
    await fill('#booking [name=price]','25,50');
    await click('#booking .primary');
    assert.match(await p.innerText('#error'),/Επίλεξε υπηρεσία/);
    assert.equal((await data()).appointments.length,2);
    for (const name of ['Γενικό','Καλλωπισμός','Μπάνιο']) {
      await p.getByRole('radio',{name}).click();
      assert.equal(await count('#services :checked'),1);
      assert.equal(await p.inputValue('#services :checked'),name);
      assert.equal(await p.inputValue('#booking [name=duration]'),'60');
      assert.equal(await p.inputValue('#booking [name=price]'),'25,50');
    }
    await form('#booking',{});
    assert.match(await p.innerText('#historyList'),/Μπάνιο/);
    assert.equal(await count('#historyList button'),1);
    assert.doesNotMatch(await p.innerText('#historyList'),/Μαρία/);
    assert.match(await p.innerText('#historyList'),/25,50\s*€/);
    await click('#home');
    assert.match(await p.innerText('#agenda'),/Μαρία/);
    await click('#create');
    await fill('#booking [name=customer]','Antonis');
    assert.equal(await count('#booking .transcription:visible'),1);
    await fill('#booking [name=customer]','moka');
    assert.equal(await count('#booking .transcription:visible'),0);
    const height = (await p.locator('#suggestions button').boundingBox()).height;
    assert(height >= 44 && height <= 56);
    await click('#suggestions button');
    assert.equal(await p.inputValue('#booking [name=customer]'),'Μαρία Παπαδοπούλου');
    assert.equal(await p.inputValue('#booking [name=phone]'),'+1 202 555 0100');
    await p.locator('#petChoices button',{hasText:'Μόκα'}).click();
    await fits();
    await form('#booking',{duration:'60',start:'12:00',service:'Καλλωπισμός',price:'0'});
    console.log('PASS customer, two pets, phone, optional transcription, Greeklish search, autocomplete and direct booking');

    const before = await data();
    await p.locator('#agenda .card').first().click();
    await click('#edit');
    await fill('#linkQuery','202555');
    await click('#suggestions button');
    await p.locator('#petChoices button',{hasText:'Λούνα'}).click();
    await form('#booking',{});
    const linked = await data();
    const first = linked.appointments.find(a => a.start === 540);
    const {customerId,petId,...historic} = first;
    assert.equal(customerId,linked.customers[0].id);
    assert.equal(petId,linked.pets.find(pet => pet.name === 'Λούνα').id);
    assert.deepEqual(historic,before.appointments.find(a => a.id === first.id));
    assert.equal(linked.appointments.find(a => a.start === 600).customerId,undefined);
    await click('#customersButton');
    await click('#matches button');
    assert.equal(await count('#historyList button'),3);
    assert.match(await p.innerText('#historyList'),/OLD · TEST/);
    assert.equal(await count('#historyList b'),2);
    assert.doesNotMatch(await p.innerText('#historyList'),/TEST OLD|Μαρία/);
    await p.selectOption('#historyPet',{label:'Μόκα'});
    assert.equal(await count('#historyList button'),1);
    assert.match(await p.innerText('#historyList'),/0,00\s*€/);
    await p.selectOption('#historyPet',petId);
    assert.equal(await count('#historyList button'),2);
    assert.equal(await count('#historyList b'),1);
    await fits();
    await click('#editCustomer');
    await fill('#recordForm [name=name]','Maria');
    assert(await p.isHidden('#recordForm .transcription'));
    await form('#recordForm',{name:'TEST CURRENT',phone:''});
    await p.locator('#petList button',{hasText:'Λούνα'}).click();
    await fill('#recordForm [name=name]','Louna');
    assert(await p.isHidden('#recordForm .transcription'));
    await form('#recordForm',{name:'TEST PET'});
    assert.equal(await p.inputValue('#historyPet'),petId);
    assert.equal(await count('#historyList button'),2);
    await click('#backList');
    await click('#matches button');
    assert.equal(await p.inputValue('#historyPet'),'');
    assert.equal(await count('#historyList button'),3);
    console.log('PASS total, compact search, creation-only transcription, quick booking, pet filter and historical prices');
    assert.deepEqual((await data()).appointments,linked.appointments);
    await click('#bookCustomer');
    await click('#petChoices button:last-of-type');
    await form('#booking',{duration:'60',start:'13:00',pet:'TEST THIRD',service:'Γενικό'});
    assert.equal((await data()).pets.length,3);
    await click('#home');
    await click('#create');
    await form('#booking',{duration:'60',start:'14:00',customer:'New TEST',pet:'TEST D',service:'Μπάνιο'});
    const saved = await data();
    assert.equal(saved.customers.length,2);
    assert.equal(saved.pets.length,4);
    assert.equal(saved.appointments.length,6);
    assert.equal(saved.appointments.find(a => a.start === 720).service,'Καλλωπισμός');
    assert.equal(saved.appointments.find(a => a.start === 780).service,'Γενικό');
    assert(saved.appointments.filter(a => a.start >= 660).every(a =>
      saved.pets.some(pet => pet.id === a.petId && pet.customerId === a.customerId)));
    assert.equal(downloads.length,2);
    await p.reload();
    await p.waitForSelector('#create:enabled');
    assert.deepEqual(await data(),saved);
    console.log('PASS manual link, history snapshots, inline customer and pet, daily backup guard, offline reload');

    const modern = await exportJSON();
    assert.equal(modern.schemaVersion,2);
    assert.deepEqual(modern.records,saved.appointments);
    assert.deepEqual(modern.customers,saved.customers);
    assert.deepEqual(modern.pets,saved.pets);
    await click('#settingsButton');
    const invalid = structuredClone(modern);
    invalid.records.find(a => a.petId).customerId = saved.customers.find(c => c.id !== invalid.records.find(a => a.petId).customerId).id;
    await upload(invalid);
    await p.waitForSelector('#backupResult.failure');
    assert.deepEqual(await data(),saved);
    await upload(legacy);
    await click('#confirmAction .close');
    assert.deepEqual(await data(),saved);
    await restore(legacy);
    assert.deepEqual(await data(),{appointments:legacy.records,customers:[],pets:[]});
    await restore(modern);
    assert.deepEqual(await data(),saved);
    console.log('PASS actual JSON v1/v2 downloads, invalid owner rejection, cancellation and full restore');

    // Interrupt a real restore after the clear and first insertion.
    await upload(legacy);
    await p.waitForSelector('#confirmAction[open]');
    await p.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function(...args) {
        IDBObjectStore.prototype.add = add;
        const request = add.apply(this, args);
        request.addEventListener('success', () => this.transaction.abort());
        return request;
      };
    });
    await click('#confirmAction .primary');
    await p.waitForSelector('#backupResult.failure');
    assert.deepEqual(await data(),saved);
    await click('#settings .close');
    await click('#create');
    await fill('#booking [name=customer]','TEST UNSAVED');
    await fill('#booking [name=pet]','TEST UNSAVED');
    await p.getByRole('radio',{name:'Γενικό'}).check();
    await fill('#booking [name=duration]','60');
    await fill('#booking [name=start]','09:00');
    await click('#booking .primary');
    assert.deepEqual(await data(),saved);
    await click('#editor .bar .close');
    await click('#confirmAction .primary');
    console.log('PASS rollback across all stores and no orphan cards on a rejected appointment');

    await click('#customersButton');
    await click('#newCustomer');
    await fill('#recordForm [name=name]','TEST CURRENT');
    await fill('#recordForm [name=phone]','+1 202 555 0111');
    await click('#recordForm .primary');
    await click('#confirmAction .close');
    assert.deepEqual(await data(),saved);
    await click('#recordForm .primary');
    await click('#confirmAction .primary');
    await close('#recordEditor');
    await click('#backList');
    await click('#newCustomer');
    await fill('#recordForm [name=name]','TEST SECOND');
    await fill('#recordForm [name=phone]','+12025550111');
    await click('#recordForm .primary');
    await click('#confirmAction .primary');
    await close('#recordEditor');
    await click('#backList');
    await fill('#directoryQuery','5550111');
    assert.equal(await count('#matches button'),2);
    assert.equal(await p.innerText('#customerCount'),'4');
    const separate = await data();
    assert.equal(new Set(separate.customers.map(c => c.id)).size,4);
    assert.deepEqual(separate.appointments,saved.appointments);
    await click('#home');
    await p.locator('#agenda .card').nth(1).click();
    await click('#edit');
    await fill('#linkQuery','TEST SECOND');
    await click('#suggestions button');
    await click('#booking .primary');
    await p.waitForSelector('#booking [aria-invalid=true]');
    assert.deepEqual(await data(), separate);
    await click('#chosen button');
    await click('#createLink');
    await form('#booking',{});
    const explicit = await data();
    assert.equal(explicit.customers.length,5);
    assert.equal(explicit.pets.length,5);
    assert.equal(explicit.appointments.find(a => a.start === 600).customer,'TEST OLD');
    await p.locator('#agenda .card').nth(1).click();
    await click('#edit');
    assert.match(await p.innerText('#originalService'),/TEST/);
    await p.getByRole('radio',{name:'Καλλωπισμός'}).check();
    assert(await p.isHidden('#originalService'));
    await form('#booking',{});
    const changed = await data();
    assert.equal(changed.appointments.find(a => a.start === 600).service,'Καλλωπισμός');
    assert.equal(changed.appointments.find(a => a.start === 540).service,'TEST');
    console.log('PASS explicit service choice, independent duration and price, preserved legacy service and explicit replacement');
    assert.equal(downloads.length,3);
    // A changed directory is eligible on a new day, then suppressed until the next day.
    const tomorrow = p.waitForEvent('download');
    await p.evaluate(() => {
      const previous = JSON.parse(localStorage.getItem(exportKey));
      previous.day = '2000-01-01';
      localStorage.setItem(exportKey,JSON.stringify(previous));
      return requestBackup(true);
    });
    const automatic = JSON.parse(fs.readFileSync(await (await tomorrow).path(),'utf8'));
    assert.deepEqual(automatic.customers,explicit.customers);
    await p.evaluate(() => requestBackup(true));
    assert.equal(downloads.length,4);
    assert.deepEqual(errors,[]);
    console.log('PASS distinct same-name and shared-phone customers, explicit card from legacy visit');
    await context.close();
    await testServices(browser,url);
  } finally {
    await browser.close();
  }
}
test().catch(error => {console.error(error);process.exitCode=1;}).finally(() => server.close());
