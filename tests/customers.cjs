const {chromium} = require('playwright');
const waitForWaitingWorker = require('./waiting.cjs');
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

async function testDialogs(browser, url) {
  release = current;
  const page = await browser.newPage();
  try {
    await page.goto(url);
    await page.waitForSelector('#create:enabled');
    for (const [width,height] of [[1280,720],[320,480],[568,320]]) {
      await page.setViewportSize({width,height});
      const issues = await page.evaluate(() => {
        const failures = [];
        const radius = getComputedStyle(document.documentElement).getPropertyValue('--dialog-radius').trim();
        for (const modal of document.querySelectorAll('dialog')) {
          const check = (ok,reason) => { if (!ok) failures.push(modal.id + ': ' + reason); };
          const body = modal.querySelector(':scope > .dialogBody:only-child');
          check(body,'missing inner container');
          if (!body) continue;
          modal.showModal();
          const style = getComputedStyle(modal);
          check(parseFloat(radius) > 0 && ['TopLeft','TopRight','BottomLeft','BottomRight']
            .every(corner => style['border'+corner+'Radius'] === radius),'unequal corners');
          // Force overflow even in short prompts and verify the last control is reachable.
          const spacer = document.createElement('div');
          spacer.style.height = '110vh';
          const end = document.createElement('button');
          end.type = 'button';
          end.textContent = 'TEST';
          body.append(spacer,end);
          body.scrollTop = body.scrollHeight;
          const box = modal.getBoundingClientRect();
          const inner = body.getBoundingClientRect();
          const last = end.getBoundingClientRect();
          check(box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,'viewport');
          check(inner.right < box.right && inner.top > box.top && inner.bottom < box.bottom,'scrollbar inset');
          check(getComputedStyle(body).overflowY === 'auto' && body.scrollTop > 0,'inner scroll');
          check(modal.scrollHeight <= modal.clientHeight + 1 && !modal.scrollTop,'frame scroll');
          check(last.top >= inner.top && last.bottom <= inner.bottom + 1,'last control clipped');
          check(body.scrollWidth <= body.clientWidth + 1,'horizontal overflow');
          spacer.remove();
          end.remove();
          modal.close();
        }
        return failures;
      });
      assert.deepEqual(issues,[],width+'x'+height+' '+issues.join(', '));
    }
    console.log('PASS all dialog frames, inset scrolling and last control on desktop, narrow and landscape screens');
  } finally {
    await page.close();
  }
}

async function testRecordChanges(browser, url) {
  release = current;
  const context = await browser.newContext({viewport:{width:360,height:740}});
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = selector => page.click(selector);
  const escape = () => page.keyboard.press('Escape');
  const data = () => page.evaluate(() => snapshot());
  const values = () => page.evaluate(() => Object.fromEntries(new FormData(recordForm)));
  const fill = async row => {
    for (const [key,value] of Object.entries(row)) await page.fill('#recordForm [name='+key+']',value);
  };
  async function closed() {
    await page.waitForSelector('#recordEditor',{state:'hidden'});
    assert(await page.isHidden('#confirmAction'));
  }
  async function prompt() {
    await page.waitForSelector('#confirmAction[open]');
    assert.equal(await page.innerText('#confirmAction h2'),'Μη αποθηκευμένες αλλαγές');
    assert.equal(await page.innerText('#confirmAction p'),
      'Οι αλλαγές που πραγματοποίησες δεν έχουν αποθηκευτεί. Θέλεις να τις απορρίψεις;');
    assert.equal(await page.innerText('#confirmAction .close'),'Συνέχεια επεξεργασίας');
    assert.equal(await page.innerText('#confirmAction .primary'),'Απόρριψη αλλαγών');
    assert(await page.evaluate(() => document.activeElement === confirmation.querySelector('.close')));
  }
  try {
    await page.goto(url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await click('#customersButton');
    for (const pet of [false,true]) {
      for (const editing of [false,true]) {
        const open = pet ? (editing ? '#petList .entry' : '#newPet') : (editing ? '#editCustomer' : '#newCustomer');
        const suffix = editing ? 'EDIT' : 'NEW';
        const row = pet
          ? {name:'  LoUna  '+suffix+' ',breed:'BREED '+suffix,grooming:'G '+suffix+'\nB\nN'}
          : {name:'  MaRiA  '+suffix+' ',phone:editing ? '00000001' : '00000000',notes:'NOTES '+suffix};
        const before = await data();
        await click(open);
        const initial = await values();
        if (pet) await checkPetFields(page,'#recordForm');
        await click('#recordEditor .close');
        await closed();
        await click(open);
        await escape();
        await closed();

        await click(open);
        await fill(row);
        assert.equal(await page.getByText(/Χρήση ελληνικών/).count(),0);
        await fill(initial);
        await escape();
        await closed();

        await click(open);
        await fill(row);
        await click('#recordEditor .close');
        await prompt();
        await click('#confirmAction .close');
        assert.deepEqual(await values(),row);
        await escape();
        await prompt();
        await escape();
        await page.waitForSelector('#confirmAction',{state:'hidden'});
        assert.deepEqual(await values(),row);
        await page.evaluate(() => recordEditor.requestClose());
        await prompt();
        await click('#confirmAction .primary');
        await closed();
        assert.deepEqual(await data(),before);

        await click(open);
        assert.deepEqual(await values(),initial);
        await fill(row);
        // Abort a real transaction after the write succeeds, then retry normally.
        await page.evaluate(method => {
          const proto = IDBObjectStore.prototype;
          const write = proto[method];
          proto[method] = function(...args) {
            proto[method] = write;
            const request = write.apply(this,args);
            request.addEventListener('success',() => this.transaction.abort());
            return request;
          };
        }, editing ? 'put' : 'add');
        await click('#recordForm .primary');
        await page.waitForSelector('#recordError:not(:empty)');
        assert.deepEqual(await data(),before);
        assert.deepEqual(await values(),row);
        await escape();
        await prompt();
        await click('#confirmAction .close');
        assert.deepEqual(await values(),row);
        await click('#recordForm .primary');
        await closed();
        const saved = (await data())[pet ? 'pets' : 'customers'];
        assert.equal(saved.length,1);
        for (const [key,value] of Object.entries(row)) assert.equal(saved[0][key],value);
        console.log('PASS offline record guard, revert, discard, abort and retry:',pet ? 'pet' : 'customer',suffix);
      }
    }
    await click('#backList');
    for (const key of ['ΜΑΡΙΑ','Λούνα','luna']) {
      await page.fill('#directoryQuery',key);
      assert.equal(await page.locator('#matches .entry').count(),1,key);
    }
    // The shared dialog must restore its original labels for other actions.
    await click('#home');
    await click('#create');
    await page.fill('#booking [name=notes]','TEST');
    await escape();
    await page.waitForSelector('#confirmAction[open]');
    assert.equal(await page.innerText('#confirmAction h2'),'Απόρριψη αλλαγών;');
    assert.equal(await page.innerText('#confirmAction .close'),'Επιστροφή');
    await click('#confirmAction .primary');
    assert(await page.isHidden('#editor'));
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}

async function checkPetFields(page, selector) {
  const form = page.locator(selector);
  assert.deepEqual(await form.evaluate(f => [...new FormData(f).keys()]),['name','breed','grooming']);
  assert.deepEqual(await form.locator(':required').evaluateAll(fields => fields.map(f => f.name)),['name']);
  assert.equal(await form.locator('textarea:visible').getAttribute('placeholder'),
    'Περιποίηση, συμπεριφορά, ιδιαίτερες ανάγκες...');
  assert.equal(await form.locator('.notice').count(),0);
  assert(await form.evaluate(f => f.scrollHeight <= f.clientHeight + 1));
}

async function testCustomerPets(browser, url) {
  release = current;
  const context = await browser.newContext({viewport:{width:320,height:480},hasTouch:true});
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  const tap = selector => page.tap(selector);
  const data = () => page.evaluate(() => snapshot());
  const close = () => page.keyboard.press('Escape');
  const save = () => tap('#recordForm .primary');
  const discard = () => tap('#confirmAction .primary');
  const first = '#draftPets .entry';
  const add = '#addDraftPet';
  async function change(selector, values) {
    await tap(selector);
    await checkPetFields(page,'#draftPetForm');
    for (const [field,value] of Object.entries(values)) {
      await page.fill('#draftPetForm [name='+field+']',value);
    }
    await tap('#draftPetForm .primary');
    assert(await page.isHidden('#draftPetEditor'));
  }
  try {
    await page.goto(url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await tap('#customersButton');
    const empty = await data();
    await tap('#newCustomer');
    await change(add,{name:'TEMP'});
    await tap('#draftPets .danger');
    await discard();
    assert.equal(await page.innerText('#draftPetCount'),'Κατοικίδια (0)');
    await close();
    assert(await page.isHidden('#recordEditor'));

    await tap('#newCustomer');
    await page.fill('#recordForm [name=name]','TEST OWNER');
    await page.fill('#recordForm [name=notes]','NOTE');
    const pet = {name:' Max ',breed:'TEST BREED',grooming:'G\nB\nN'};
    await change(add,pet);
    await change(add,{name:'TEMP'});
    await change('#draftPets .petRow:last-child .entry',{name:'TEST TWO'});
    assert.equal(await page.innerText('#draftPetCount'),'Κατοικίδια (2)');
    assert.equal(await page.locator('#draftPets svg').count(),2);
    assert(await page.evaluate(() => recordEditor.scrollWidth <= recordEditor.clientWidth));
    await tap(first);
    await page.fill('#draftPetForm [name=breed]','CANCEL');
    await tap('#draftPetEditor .close');
    await tap('#confirmAction .close');
    assert.equal(await page.inputValue('#draftPetForm [name=breed]'),'CANCEL');
    await close();
    await discard();
    assert.match(await page.innerText(first),/TEST BREED/);
    assert.deepEqual(await data(),empty);

    // Fail after both pet inserts have succeeded, before transaction completion.
    await page.evaluate(() => {
      const proto = IDBObjectStore.prototype;
      const insert = proto.add;
      let count = 0;
      proto.add = function(...args) {
        const request = insert.apply(this,args);
        if (this.name === 'pets' && ++count === 2) {
          proto.add = insert;
          request.addEventListener('success',() => this.transaction.abort());
        }
        return request;
      };
    });
    await save();
    await page.waitForSelector('#recordError:not(:empty)');
    assert.deepEqual(await data(),empty);
    await close();
    await tap('#confirmAction .close');
    assert.equal(await page.inputValue('#recordForm [name=notes]'),'NOTE');
    await save();
    await page.waitForSelector('#recordEditor',{state:'hidden'});
    const created = await data();
    assert.equal(created.customers.length,1);
    assert.equal(created.pets.length,2);
    const owner = created.customers[0].id;
    assert(created.pets.every(p => p.customerId === owner));
    const max = created.pets.find(p => p.name === pet.name);
    assert.deepEqual(max,{...pet,id:max.id,customerId:owner,behavior:'',needs:''});
    assert(created.pets.some(p => p.name === 'TEST TWO'));
    console.log('PASS offline customer drafts, nested cancel, removal, atomic rollback and retry');

    await page.locator('#petList .petRow',{hasText:'Max'}).locator('.bookPet').tap();
    await page.fill('#booking [name=start]','11:00');
    await page.fill('#booking [name=duration]','60');
    await page.getByRole('radio',{name:'Μπάνιο'}).tap();
    await tap('#booking .primary');
    await page.waitForSelector('#editor',{state:'hidden'});
    const before = await data();
    assert.equal(before.appointments[0].petId,max.id);
    const edit = '#draftPets .entry:has-text("Max")';
    await tap('#editCustomer');
    assert.equal(await page.locator('#draftPets .danger').count(),0);
    await change(edit,{name:'TEMP'});
    await close();
    await tap('#confirmAction .close');
    await change('#draftPets .entry:has-text("TEMP")',{name:pet.name});
    await close();
    assert(await page.isHidden('#recordEditor'));
    await tap('#editCustomer');
    await change(edit,{name:'RENAMED'});
    await change(add,{name:'TEST THREE'});
    await tap('#recordEditor .close');
    await discard();
    assert.deepEqual(await data(),before);
    await tap('#editCustomer');
    await page.fill('#recordForm [name=name]','EDIT OWNER');
    await change(edit,{name:'RENAMED'});
    await change(add,{name:'TEST THREE'});
    assert.deepEqual(await data(),before);
    await save();
    await page.waitForSelector('#recordEditor',{state:'hidden'});
    const after = await data();
    assert.deepEqual(after.customers,[{...created.customers[0],name:'EDIT OWNER'}]);
    assert.deepEqual(after.appointments,before.appointments);
    assert.equal(after.pets.length,3);
    assert.deepEqual(after.pets.find(p => p.id === max.id),{...max,name:'RENAMED'});
    assert(after.pets.some(p => p.name === 'TEST THREE' && p.customerId === owner));
    assert.deepEqual(errors,[]);
    console.log('PASS pet-only guard, revert, discard, combined edit, UUID and history');
  } finally {
    await context.close();
  }
}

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
  await waitForWaitingWorker(previous);
  const page = await context.newPage();
  await require('./activation.cjs')(context,page,previous,url);
  await context.setOffline(true);
  assert((await page.goto(url)).fromServiceWorker());
  await page.waitForSelector('#create:enabled');
  assert.equal(await page.innerText('header small'),'v0.9.4');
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

async function testHours(browser, url) {
  const context = await browser.newContext({viewport:{width:320,height:640},hasTouch:true});
  context.setDefaultTimeout(8000);
  const previous = await context.newPage();
  release = new Map([...current.keys()].map(f => [f, execFileSync('git',['show','cc56aa1:' + f],{cwd:root})]));
  await previous.goto(url);
  await previous.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal(await previous.innerText('header small'),'v0.9.1');
  async function draft(page, pet, start, duration='60') {
    await page.click('#create');
    for (const [key,value] of Object.entries({customer:'TEST '+pet,pet,start,duration}))
      await page.fill('#booking [name='+key+']',value);
    await page.getByRole('radio',{name:'Γενικό'}).check();
  }
  const submit = '#booking .primary';
  const proceed = '#confirmAction .primary';
  const back = '#confirmAction .close';
  const saved = page => page.waitForSelector('#editor',{state:'hidden'});
  await draft(previous,'OLD','08:00');
  await previous.click(submit);
  await saved(previous);
  const before = await previous.evaluate(() => snapshot());
  release = current;
  await previous.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await waitForWaitingWorker(previous);
  const p = await context.newPage();
  await require('./activation.cjs')(context,p,previous,url);
  await context.setOffline(true);
  assert((await p.goto(url)).fromServiceWorker());
  await p.waitForSelector('#create:enabled');
  const data = () => p.evaluate(() => snapshot());
  assert.deepEqual(await data(),before);
  assert.equal(await p.innerText('header small'),'v0.9.4');
  const bounds = async () => {
    const times = await p.locator('.timeline time').allTextContents();
    return [times[0],times.at(-1)];
  };
  assert.deepEqual(await bounds(),['08:00','22:00']);
  await draft(p,'END','21:00');
  assert.equal(await p.locator('#slots button:visible').count(),28);
  const marked = () => p.locator('#slots [aria-pressed].struck:visible').allTextContents();
  assert.deepEqual(await marked(),['21:30']);
  await p.tap('#durations [value="120"]');
  assert.deepEqual(await marked(),['20:30','21:00','21:30']);
  await p.tap('#slots [value="1290"]');
  assert.equal(await p.innerText('#slots .struck[aria-pressed=true]'),'21:30');
  assert(await p.isHidden('#confirmAction'));
  await p.tap('#durations [value="60"]');
  await p.tap('#slots [value="1260"]');
  assert.deepEqual(await marked(),['21:30']);
  assert.equal(await p.innerText('#slots [aria-pressed=true]'),'21:00');
  await p.click(submit);
  await saved(p);
  const normal = await data();
  assert.equal(normal.appointments.length,2);
  console.log('PASS offline v0.9.1 upgrade, unchanged records, normal timeline and inclusive 22:00 end');

  await draft(p,'EARLY','07:00');
  await p.tap('#allHours');
  assert.equal(await p.locator('#slots button:visible').count(),48);
  await p.tap('#slots [value="420"]');
  await p.tap(submit);
  assert.equal(await p.innerText('#question'),'Ραντεβού εκτός ωραρίου');
  assert.equal(await p.innerText('#confirmAction p'),'Το ραντεβού βρίσκεται εκτός του κανονικού ωραρίου λειτουργίας. Θέλετε να συνεχίσετε;');
  assert.equal(await p.innerText(back),'Επιστροφή');
  assert.equal(await p.innerText(proceed),'Συνέχεια');
  const left = await p.locator(back).boundingBox(), right = await p.locator(proceed).boundingBox();
  assert(left.x + left.width <= right.x && right.x + right.width <= 320);
  await p.tap(back);
  assert.deepEqual(await data(),normal);
  assert.equal(await p.inputValue('[name=start]'),'07:00');
  await p.tap(submit);
  await p.tap(proceed);
  await saved(p);
  assert.deepEqual(await bounds(),['07:00','22:00']);
  await p.locator('.timeline .card',{hasText:'END'}).click();
  await p.click('#edit');
  await p.fill('[name=start]','21:30');
  await p.click(submit);
  await p.click(proceed);
  await saved(p);
  assert.deepEqual(await bounds(),['07:00','23:00']);
  console.log('PASS early booking, back without writes, adjacent slots and edit across closing time');

  const intercept = () => {
    window.smsLinks = [];
    document.querySelector('#confirmSms').addEventListener('click',e => {
      e.preventDefault();
      window.smsLinks.push(decodeURIComponent(e.currentTarget.href));
    });
  };
  await p.evaluate(intercept);
  await draft(p,'LATE','23:30','60');
  await p.fill('#booking [name=phone]','+12025550101');
  await p.click('#saveSms');
  assert(await p.isHidden('#confirmAction'));
  assert(await p.isVisible('#editor'));
  assert.equal((await data()).appointments.length,3);
  await p.fill('[name=start]','23:00');
  await p.click('#saveSms');
  await p.click(back);
  assert.deepEqual(await p.evaluate(() => window.smsLinks),[]);
  await p.click('#saveSms');
  await p.click(proceed);
  await saved(p);
  const links = await p.evaluate(() => window.smsLinks);
  assert.equal(links.length,1);
  assert.match(links[0],/^sms:\+12025550101.*23:00/);
  const snapshotAfter = await data();
  assert.equal(snapshotAfter.appointments.length,4);
  assert((await p.reload()).fromServiceWorker());
  await p.waitForSelector('#create:enabled');
  assert.deepEqual(await data(),snapshotAfter);
  assert.deepEqual(await bounds(),['07:00','24:00']);
  const times = ['07:00 – 08:00','08:00 – 09:00','21:30 – 22:30','23:00 – 24:00'];
  assert.deepEqual(await p.locator('.timeline .card strong').allTextContents(),times);
  assert(await p.locator('.timeline .card').evaluateAll(cards => cards.every(c =>
    c.offsetHeight === 64 && c.offsetTop >= 0 && c.offsetTop+c.offsetHeight <= c.parentElement.clientHeight)));
  await p.click('#weekView');
  assert.deepEqual(await p.locator('#agenda .card strong').allTextContents(),times);
  await p.click('#dayView');
  console.log('PASS midnight boundary, SMS link only on confirmation, offline reload, full day and week intervals');

  await p.evaluate(intercept);
  await draft(p,'CONFLICT','00:00');
  await p.fill('#booking [name=phone]','+12025550102');
  await p.click('#saveSms');
  await p.waitForSelector('#confirmAction[open]');
  const other = await context.newPage();
  await other.goto(url);
  await draft(other,'OTHER','00:15');
  await other.click(submit);
  await other.click(proceed);
  await saved(other);
  const concurrent = await data();
  assert.equal(concurrent.appointments.length,5);
  await p.click(proceed);
  await p.waitForSelector('#finish.danger');
  assert.match(await p.innerText('#finish'),/OTHER/);
  assert(await p.isVisible('#editor'));
  assert.deepEqual(await data(),concurrent);
  assert.deepEqual(await p.evaluate(() => window.smsLinks),[]);
  assert.deepEqual(await bounds(),['00:00','24:00']);
  await context.close();
  console.log('PASS concurrent out-of-hours conflict blocks appointment, linked records and SMS');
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
    await waitForWaitingWorker(p);
    const fresh = await context.newPage();
    await require('./activation.cjs')(context,fresh,p,url);
    p = fresh;
    await context.setOffline(true);
    assert((await p.goto(url)).fromServiceWorker());
    await p.waitForSelector('#create:enabled');
    assert.equal(await p.innerText('header small'),'v0.9.4');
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
    assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
    await form('#recordForm',{name:'Μαρία Παπαδοπούλου',phone:'+1 202 555 0100',notes:'TEST'});
    assert.equal(await p.getAttribute('#profileCall','href'),'tel:+12025550100');
    assert(await p.isHidden('#historyPet'));
    for (const name of ['Λούνα','Μόκα']) {
      await click('#newPet');
      await fill('#recordForm [name=name]','Louna');
      assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
      await form('#recordForm',{name,breed:'TEST',grooming:'G\nB\nN'});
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
    assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
    assert.equal(await p.inputValue('#booking [name=customer]'),'Antonis');
    await fill('#booking [name=customer]','moka');
    const height = (await p.locator('#suggestions button').boundingBox()).height;
    assert(height >= 44 && height <= 56);
    await click('#suggestions button');
    assert.equal(await p.inputValue('#booking [name=customer]'),'Μαρία Παπαδοπούλου');
    assert.equal(await p.inputValue('#booking [name=phone]'),'+1 202 555 0100');
    await p.locator('#petChoices button',{hasText:'Μόκα'}).click();
    await fits();
    await form('#booking',{duration:'60',start:'12:00',service:'Καλλωπισμός',price:'0'});
    console.log('PASS customer, two pets, phone, Greeklish search, autocomplete and direct booking');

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
    assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
    await form('#recordForm',{name:'TEST CURRENT',phone:''});
    await p.locator('#petList button',{hasText:'Λούνα'}).click();
    await fill('#recordForm [name=name]','Louna');
    assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
    await form('#recordForm',{name:'TEST PET'});
    assert.equal(await p.inputValue('#historyPet'),petId);
    assert.equal(await count('#historyList button'),2);
    await click('#backList');
    await click('#matches button');
    assert.equal(await p.inputValue('#historyPet'),'');
    assert.equal(await count('#historyList button'),3);
    console.log('PASS total, compact search, quick booking, pet filter and historical prices');
    assert.deepEqual((await data()).appointments,linked.appointments);
    await click('#bookCustomer');
    await click('#petChoices button:last-of-type');
    await form('#booking',{duration:'60',start:'13:00',pet:'TEST THIRD',service:'Γενικό'});
    assert.equal((await data()).pets.length,3);
    await click('#home');
    await click('#create');
    const customerName = '  NeW  TEST ', petName = '  TeSt-D ';
    await fill('#booking [name=customer]',customerName);
    await fill('#booking [name=pet]',petName);
    assert.equal(await p.getByText(/Χρήση ελληνικών/).count(),0);
    await form('#booking',{duration:'60',start:'14:00',service:'Μπάνιο'});
    const saved = await data();
    const visit = saved.appointments.find(a => a.start === 840);
    assert.equal(visit.customer,customerName);
    assert.equal(visit.pet,petName);
    assert.equal(saved.customers.find(c => c.id === visit.customerId).name,customerName);
    assert.equal(saved.pets.find(pet => pet.id === visit.petId).name,petName);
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
    const splitBackup = structuredClone(modern);
    const oldPet = splitBackup.pets.find(pet => pet.id === petId);
    Object.assign(oldPet,{grooming:'G1\r\nG2',behavior:'B',needs:'N'});
    await restore(splitBackup);
    await click('#settings .close');
    await click('#customersButton');
    await p.locator('#matches button',{hasText:'TEST CURRENT'}).click();
    const combined = 'Περιποίηση: G1\nG2\nΣυμπεριφορά: B\nΙδιαίτερες ανάγκες: N';
    const card = p.locator('#petList .entry',{hasText:'TEST PET'});
    assert.equal((await card.locator('span').textContent()).replace(/\r\n/g,'\n'),'Σημειώσεις · '+combined);
    await card.click();
    assert.equal(await p.inputValue('#recordForm [name=grooming]'),combined);
    await form('#recordForm',{breed:'EDIT'});
    assert.deepEqual((await data()).pets.find(pet => pet.id === petId),{...oldPet,breed:'EDIT'});
    await click('#editCustomer');
    await p.locator('#draftPets .entry',{hasText:'TEST PET'}).click();
    assert.equal(await p.inputValue('#draftPetForm [name=grooming]'),combined);
    const edited = combined+'\nNEW';
    await form('#draftPetForm',{grooming:edited});
    await click('#recordEditor .close');
    await click('#confirmAction .close');
    assert.equal((await data()).pets.find(pet => pet.id === petId).needs,'N');
    await form('#recordForm',{});
    const merged = await data();
    assert.deepEqual(merged.pets.find(pet => pet.id === petId),
      {...oldPet,breed:'EDIT',grooming:edited,behavior:'',needs:''});
    assert.deepEqual(merged.appointments,saved.appointments);
    await card.click();
    assert.equal(await p.inputValue('#recordForm [name=grooming]'),edited);
    await click('#recordEditor .close');
    await click('#home');
    await click('#settingsButton');
    console.log('PASS split v2 notes, unchanged legacy strings, merged editing and history');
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
    await testDialogs(browser,url);
    await testRecordChanges(browser,url);
    await testCustomerPets(browser,url);
    await require('./tabs.cjs')(browser,url);
    await testServices(browser,url);
    await testHours(browser,url);
  } finally {
    await browser.close();
  }
}
test().catch(error => {console.error(error);process.exitCode=1;}).finally(() => server.close());
