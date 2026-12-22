// Release gate. Only a fresh, disposable Edge profile and a loopback origin.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const waitForWaiting = require('./waiting.cjs');
const waitForActivation = require('./activation.cjs');

const root = path.resolve(__dirname,'..');
const baseline = 'e805ee1ef19db81153478dd25fed5ff17dfb4995';
const oldVersion = 'v0.9.3', newVersion = 'v0.9.4';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function shell(read) {
  const worker = read('sw.js');
  const assets = JSON.parse(worker.toString().match(/const assets = (\{[\s\S]*?\});/)[1]);
  const files = new Map([['sw.js',worker],...Object.keys(assets).map(name => [name,read(name)])]);
  return {files,build:worker.toString().match(/const build = '([^']+)'/)[1]};
}
const old = shell(file => execFileSync('git',['show',baseline+':'+file],{cwd:root}));
const candidate = shell(file => {
  const bytes = fs.readFileSync(path.join(root,file));
  return file.endsWith('.png') ? bytes : Buffer.from(bytes.toString().replace(/\r\n/g,'\n'));
});
assert.notEqual(old.build,candidate.build);
async function verifyPublic() {
  for (const [file,expected] of old.files) {
    const response = await fetch('https://thegroomroom-app.github.io/'+file,
      {redirect:'error',signal:AbortSignal.timeout(15000)});
    assert.equal(response.status,200,file);
    assert(Buffer.from(await response.arrayBuffer()).equals(expected),'Public baseline differs: '+file);
  }
  console.log('PASS public files identical to',baseline,old.files.size);
}

let release = old, fault = '', hits = 0;
const types = {js:'text/javascript',html:'text/html; charset=utf-8',css:'text/css',
  png:'image/png',webmanifest:'application/manifest+json'};
const server = http.createServer((req,res) => {
  if (fault === 'offline') return res.destroy();
  const name = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  const bytes = release.files.get(name);
  if (!bytes) return res.writeHead(404).end();
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type',types[name.split('.').pop()]);
  if (name === 'customers.js' && fault) {
    hits++;
    if (fault === '503') return res.writeHead(503).end();
    if (fault === 'stale') return res.end(old.files.get(name));
    if (fault === 'interrupted') {
      res.setHeader('Content-Length',bytes.length);
      return res.write(bytes.subarray(0,512),() => res.destroy());
    }
  }
  res.end(bytes);
});

function fixture() {
  const id = i => '00000000-0000-4000-8000-'+String(i).padStart(12,'0');
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
  const customers = Array.from({length:50},(_,i) => ({
    id:id(100+i),name:'TEST Πελάτης '+i,phone:i%3 ? '0000000000' : '',notes:'TEST\nΣημείωση '+i
  }));
  const pets = Array.from({length:70},(_,i) => ({
    id:id(200+i),customerId:customers[i%50].id,name:'TEST Pet '+i,breed:i%4 ? 'TEST '+i : '',
    grooming:'G '+i+'\r\nΒούρτσισμα',behavior:'B '+i+' 🐾',needs:'N '+i+'\nTEST'
  }));
  const records = Array.from({length:120},(_,i) => {
    const pet = pets[i%70], owner = customers[i%70%50];
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate()+i-60+(i>=60 ? 1 : 0));
    return {id:id(300+i),date:date.toISOString().slice(0,10),start:540+i%8*60,duration:30+i%3*15,
      customer:'VISIT '+owner.name,phone:owner.phone,pet:'VISIT '+pet.name,
      service:i%2 ? 'Μπάνιο' : 'TEST παλαιά υπηρεσία',notes:'TEST '+i+'\nΙστορικό',
      price:[null,0,2345,5000][i%4],status:i%5===4 ? 'cancelled' : i<60 ? 'completed' : 'scheduled',
      ...(i<100 ? {customerId:owner.id,petId:pet.id} : {})};
  });
  return {format:'TheGroomRoom',schemaVersion:2,exportedAt:Date.now(),records,customers,pets};
}

// Independent of the application snapshot and of its export/validation code.
async function inspect(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('TheGroomRoom');
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = {databases:await indexedDB.databases(),name:db.name,version:db.version,schema:{},rows:{}};
    const tx = db.transaction([...db.objectStoreNames],'readonly');
    for (const name of db.objectStoreNames) {
      const store = tx.objectStore(name);
      result.schema[name] = {keyPath:store.keyPath,autoIncrement:store.autoIncrement,indexes:[...store.indexNames]};
      const request = store.getAll();
      request.onsuccess = () => { result.rows[name] = request.result; };
    }
    await new Promise((resolve,reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return result;
  });
}

async function restore(page,backup) {
  await page.click('#settingsButton');
  await page.setInputFiles('#backupFile',{name:'synthetic.json',mimeType:'application/json',
    buffer:Buffer.isBuffer(backup) ? backup : Buffer.from(JSON.stringify(backup))});
  await page.click('#confirmAction .primary');
  await page.waitForFunction(() => document.querySelector('#backupResult').textContent.includes('ολοκληρώθηκε'));
  await page.click('#settings .close');
}

async function historyView(page) {
  await page.click('#customersButton');
  const result = await page.evaluate(() => customers.map(customer => {
    showProfile(customer.id);
    return {id:customer.id,visits:[...document.querySelectorAll('#historyList button')].map(button =>
      [button.className,...[...button.children].map(node => node.textContent)])};
  }));
  await page.click('#home');
  return result;
}

async function editOld(page,before) {
  const expected = structuredClone(before);
  const {customers,pets,appointments} = expected.rows;
  const save = async selector => {
    await page.click(selector+' .primary');
    await page.waitForSelector(selector,{state:'hidden'});
  };
  await page.click('#customersButton');
  await page.getByText(customers[0].name,{exact:true}).first().click();
  await page.click('#editCustomer');
  customers[0].notes = 'TEST customer edit';
  await page.fill('#recordForm [name=notes]',customers[0].notes);
  await save('#recordEditor');
  const pet = pets[0];
  const card = page.locator('#petList .entry',{hasText:pet.name});
  await card.click();
  const combined = 'Περιποίηση: '+pet.grooming.replace('\r\n','\n')+'\nΣυμπεριφορά: '+pet.behavior+'\nΙδιαίτερες ανάγκες: '+pet.needs;
  assert.equal(await page.inputValue('#recordForm [name=grooming]'),combined);
  pet.breed = 'TEST breed edit';
  await page.fill('#recordForm [name=breed]',pet.breed);
  await save('#recordEditor');
  assert.deepEqual(await inspect(page),expected,'Unrelated edits changed old notes or history');
  await card.click();
  pet.grooming = combined+'\nEDIT';
  pet.behavior = pet.needs = '';
  await page.fill('#recordForm [name=grooming]',pet.grooming);
  await save('#recordEditor');
  await page.click('#home');
  for (const visit of [appointments[0],appointments[101]]) {
    await page.evaluate(date => { selected = new Date(date); render(); },visit.date);
    await page.locator('#agenda .card').first().click();
    await page.click('#edit');
    visit.notes += '\nEDIT';
    await page.fill('#booking [name=notes]',visit.notes);
    await save('#editor');
  }
  assert.deepEqual(await inspect(page),expected,'Unexpected changes after editing');
  console.log('PASS offline customer, pet, merged notes, linked and unlinked appointment edits');
}

async function run() {
  const withoutBackup = process.argv.includes('--no-backup');
  if (process.argv.includes('--verify-public')) await verifyPublic();
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:'+server.address().port+'/';
  const profile = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'tgr-upgrade-'));
  const output = fs.mkdtempSync(path.join(os.tmpdir(),'tgr-synthetic-'));
  const record = (name,value) => fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify(value,null,2));
  console.log('Synthetic evidence:',output,'\nBuilds:',old.build,candidate.build);
  const errors = [], events = [], notices = [];
  let context;
  async function launch(offline) {
    context = await chromium.launchPersistentContext(profile.path,{channel:'msedge',headless:true,
      offline,acceptDownloads:!withoutBackup,viewport:{width:390,height:780}});
    context.setDefaultTimeout(12000);
    context.on('weberror',error => errors.push(error.error().message));
    // Independent instrumentation for attempted writes (including aborted transactions).
    await context.exposeBinding('auditIDB',(_,kind) => events.push([kind]));
    await context.addInitScript(() => {
      const {open,deleteDatabase} = IDBFactory.prototype;
      const {transaction} = IDBDatabase.prototype;
      IDBFactory.prototype.open = function(...args) {
        const request = open.apply(this,args);
        request.addEventListener('upgradeneeded',() => window.auditIDB('upgrade'));
        return request;
      };
      IDBFactory.prototype.deleteDatabase = function(...args) {
        window.auditIDB('deleteDatabase');
        return deleteDatabase.apply(this,args);
      };
      IDBDatabase.prototype.transaction = function(...args) {
        if (args[1] && args[1] !== 'readonly') window.auditIDB(args[1]);
        return transaction.apply(this,args);
      };
    });
    const observer = await context.newPage();
    const session = await context.newCDPSession(observer);
    session.on('Storage.indexedDBContentUpdated',info => events.push(['indexedDBContentUpdated',info.objectStoreName]));
    session.on('Storage.indexedDBListUpdated',info => notices.push(info.origin));
    await session.send('Storage.trackIndexedDBForOrigin',{origin:new URL(url).origin});
    if (offline) console.log('Restart before app navigation: list notifications',notices.length);
    return context.pages()[0];
  }
  async function open(page,version,cached=true) {
    const response = await page.goto(url);
    if (cached) assert(response.fromServiceWorker());
    await page.waitForSelector('#create:enabled');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    assert.equal(await page.innerText('header small'),version);
    if (fault === 'offline') assert.equal(await page.evaluate(() => navigator.onLine),false);
  }
  async function checkCache(page,build) {
    const contents = await page.evaluate(async () => {
      const entries = [];
      for (const name of await caches.keys()) {
        const keys = await (await caches.open(name)).keys();
        if (keys.length) entries.push([name,keys.length]);
      }
      return entries;
    });
    assert.deepEqual(contents,[['TheGroomRoom-shell-'+url+'-'+build.build,build.files.size-1]]);
  }
  try {
    const page = await launch(false);
    console.log('Edge',context.browser().version(),url);
    await open(page,oldVersion,false);
    const seed = fixture();
    let backup;
    if (withoutBackup) {
      // Seed the old stores directly, without invoking JSON import or manual export.
      await page.evaluate(async ({records,customers,pets}) => {
        const data = await snapshot((rows,stores) => {
          for (const [name,items] of Object.entries({appointments:records,customers,pets})) {
            for (const item of items) writeRow(rows,stores,name,item);
          }
        });
        applySnapshot(data);
        render();
      },seed);
    } else {
      await restore(page,seed);
      await page.waitForFunction(() => !!localStorage.getItem(exportKey));
      await page.click('#settingsButton');
      const download = page.waitForEvent('download');
      await page.click('#exportAll');
      backup = fs.readFileSync(await (await download).path());
      const exported = JSON.parse(backup.toString('utf8'));
      await page.click('#settings .close');
      assert.deepEqual(exported,{...seed,exportedAt:exported.exportedAt});
      fs.writeFileSync(path.join(output,'backup-v093.json'),backup);
    }
    const before = await inspect(page);
    record('before',before);
    assert.equal(before.version,2);
    assert.deepEqual(before.databases,[{name:before.name,version:2}]);
    assert.deepEqual(before.rows,{appointments:seed.records,customers:seed.customers,pets:seed.pets});
    for (const store of Object.values(before.schema))
      assert.deepEqual(store,{keyPath:'id',autoIncrement:false,indexes:[]});
    const history = await historyView(page);
    assert.equal(history.flatMap(row => row.visits).length,100);
    for (const row of history) assert.equal(row.visits.length,seed.records.filter(a => a.customerId===row.id).length);
    const fields = Object.values(before.rows).flat().reduce((n,row) => n+Object.keys(row).length,0);
    console.log('PASS v0.9.3',withoutBackup ? 'direct seed, downloads disabled' : 'import and download',fields,'fields',digest(before));
    await checkCache(page,old);
    // Positive control: the observer must see the real v0.9.3 restore writes.
    for (const name of Object.keys(before.rows)) assert(events.some(([,store]) => store===name),name);
    for (const kind of ['upgrade','readwrite']) assert(events.some(([event]) => event===kind),kind);
    events.length = 0;
    notices.length = 0;
    async function unchanged(target,stage) {
      const result = await inspect(target);
      record(stage,result);
      assert.deepEqual(result,before,stage);
      assert.equal(digest(result),digest(before));
      assert.deepEqual(events,[],'Unexpected IndexedDB mutation at '+stage);
      console.log('PASS',stage,'identical, no writes, upgrades or deletions. List notifications:',notices.length);
    }
    const other = await context.newPage();
    await open(other,oldVersion);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      await reg.update();
      window.failures = 0;
      reg.addEventListener('updatefound',() => {
        const worker = reg.installing;
        worker.addEventListener('statechange',() => {
          if (worker.state === 'redundant') window.failures++;
        });
      });
    });
    const update = () => page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    for (const problem of ['503','stale','interrupted']) {
      const previous = await page.evaluate(() => window.failures);
      hits = 0;
      release = candidate;
      fault = problem;
      await update();
      await page.waitForFunction(n => window.failures > n,previous);
      assert(hits>0);
      fault = 'offline';
      await context.setOffline(true);
      await open(other,oldVersion);
      await checkCache(other,old);
      await unchanged(other,problem);
      release = old;
      fault = '';
      await context.setOffline(false);
      await update();
    }
    await page.click('#create');
    await page.fill('#booking [name=notes]','TEST DRAFT');
    release = candidate;
    await update();
    await waitForWaiting(page);
    assert.equal(await page.inputValue('#booking [name=notes]'),'TEST DRAFT');
    assert.equal(await other.innerText('header small'),oldVersion);
    await unchanged(page,'waiting');
    await page.click('#editor .close');
    await page.click('#confirmAction .primary');
    await page.close();
    assert(await other.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting));
    const fresh = await context.newPage();
    await waitForActivation(context,fresh,other,url);
    if (withoutBackup) {
      // No previous export marker. Exercise the normal first-load automatic attempt.
      await fresh.addInitScript(() => localStorage.removeItem('TheGroomRoom.jsonAttempt'));
    }
    const blocked = withoutBackup && fresh.waitForEvent('download');
    await open(fresh,newVersion);
    if (blocked) {
      assert(await (await blocked).failure(),'Expected the automatic download to fail');
      console.log('PASS automatic backup download denied');
    }
    await checkCache(fresh,candidate);
    await unchanged(fresh,'after');
    assert.deepEqual(await historyView(fresh),history);
    fault = 'offline';
    await context.setOffline(true);
    await open(fresh,newVersion);
    await checkCache(fresh,candidate);
    await unchanged(fresh,'offline');
    assert.deepEqual(await historyView(fresh),history);
    await context.close();
    const restarted = await launch(true);
    await open(restarted,newVersion);
    await checkCache(restarted,candidate);
    await unchanged(restarted,'restart');
    assert.deepEqual(await historyView(restarted),history);
    assert.deepEqual(events,[]);
    console.log('PASS all 50 customer histories, 100 linked visits, offline browser restart');
    if (withoutBackup) {
      assert.deepEqual(errors,[]);
      console.log('PASS upgrade independent of backup or restore');
      return;
    }
    await editOld(restarted,before);
    assert(events.some(([kind]) => kind==='indexedDBContentUpdated'),'Restart observer inactive');
    assert(events.some(([kind]) => kind==='readwrite'),'Restart write observer inactive');
    const legacy = {format:seed.format,schemaVersion:1,exportedAt:seed.exportedAt,
      records:seed.records.filter(row => !row.petId)};
    await restore(restarted,legacy);
    assert.deepEqual((await inspect(restarted)).rows,{appointments:legacy.records,customers:[],pets:[]});
    await restore(restarted,backup);
    const restored = await inspect(restarted);
    record('restored',restored);
    assert.deepEqual(restored,before);
    assert.deepEqual(await historyView(restarted),history);
    assert.deepEqual(errors,[]);
    console.log('PASS v1 synthetic import and exact v0.9.3 JSON round trip, no page errors');
  } finally {
    await context?.close();
    profile.remove();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
