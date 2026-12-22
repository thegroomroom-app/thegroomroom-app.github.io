const assert = require('node:assert/strict');

// Called by customers.cjs while the local server is serving the current shell.
module.exports = async function testTabs(browser, url) {
  for (const fallback of [false,true]) {
    const context = await browser.newContext({hasTouch:true,viewport:{width:390,height:700}});
    context.setDefaultTimeout(6000);
    const errors = [];
    context.on('page',page => page.on('pageerror',error => errors.push(error.message)));
    if (fallback) await context.addInitScript(() => { delete window.BroadcastChannel; });
    try {
      const a = await context.newPage();
      await a.goto(url);
      await a.waitForFunction(() => !!navigator.serviceWorker.controller);
      const b = await context.newPage();
      await context.setOffline(true);
      await b.goto(url);
      for (const p of [a,b]) await p.waitForSelector('#create:enabled');
      await b.evaluate(() => { window.tabMarker = 'open'; });
      const data = () => a.evaluate(() => snapshot());
      const hidden = (p,id) => p.waitForSelector(id,{state:'hidden'});
      const waitText = (p,selector,text) => p.locator(selector).filter({hasText:text}).first().waitFor();
      const submit = async (p,id) => {
        await p.click(id+' .primary');
        await hidden(p,id);
      };
      const discard = async (p,id) => {
        await p.click(id+' .close');
        await submit(p,'#confirmAction');
        await hidden(p,id);
      };
      const draft = async (p,name) => {
        await p.click('#create');
        for (const [field,value] of Object.entries({customer:'OWNER '+name,pet:name,duration:'60',start:'10:00'}))
          await p.fill('#booking [name='+field+']',value);
        await p.getByRole('radio',{name:'Μπάνιο'}).click();
      };
      await b.click('#weekView');
      if (!fallback) {
        await b.evaluate(() => {
          window.signals = 0;
          changes.addEventListener('message',() => window.signals++);
        });
      }
      const state = () => b.evaluate(() => [dayKey(selected),weekly,agenda.scrollTop,window.tabMarker]);
      await b.evaluate(() => { agenda.scrollTop = 90; });
      const initial = await state();
      await draft(a,'ALPHA');
      // Commit during a short drag. Wait for the actual message before releasing.
      const session = await context.newCDPSession(b);
      if (!fallback) {
        await b.bringToFront();
        const {y,height} = await b.locator('#agendaViewport').boundingBox();
        for (const [type,x] of [['touchStart',250],['touchMove',210]]) {
          await session.send('Input.dispatchTouchEvent',{type,touchPoints:[{x,y:y+height/2}]});
        }
        await b.waitForFunction(() => !!agendaTrack.style.transform);
      }
      await submit(a,'#editor');
      if (!fallback) {
        await b.waitForFunction(() => window.signals === 1);
        assert(await b.evaluate(() => swipeActive() && !appointments.length && !!agendaTrack.style.transform));
        await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      }
      await waitText(b,'#agenda .card','ALPHA');
      assert.deepEqual(await state(),initial);
      assert(await b.evaluate(() => !swipeActive()));
      await b.waitForSelector('#days [aria-pressed=true][data-count="1"]');
      const original = await data();
      if (fallback) {
        assert(await b.evaluate(() => !!localStorage.getItem(changeKey)));
        // Simulate a missed event (an older application instance).
        await a.evaluate(async () => {
          const [row] = appointments;
          const tx = database.transaction('appointments','readwrite');
          tx.objectStore('appointments').put({...row,pet:'MISSED'});
          await new Promise(resolve => { tx.oncomplete = resolve; });
        });
        await b.evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitText(b,'#agenda .card','MISSED');
        assert.deepEqual(await state(),initial);
        assert.deepEqual(errors,[]);
        console.log('PASS offline storage event fallback and foreground IndexedDB read');
        continue;
      }

      for (const p of [a,b]) {
        await p.click('#agenda .card');
        await p.click('#edit');
      }
      await b.fill('#booking [name=notes]','LOCAL DRAFT');
      await a.fill('#booking [name=notes]','UPDATED');
      await submit(a,'#editor');
      await b.waitForFunction(() => appointments[0].notes === 'UPDATED');
      assert.equal(await b.inputValue('#booking [name=notes]'),'LOCAL DRAFT');
      assert.equal(await b.inputValue('#booking [name=pet]'),'ALPHA');
      await b.click('#booking .primary');
      await waitText(b,'#saveError','άλλη καρτέλα');
      await submit(b,'#saveError');
      assert.equal(await b.inputValue('#booking [name=notes]'),'LOCAL DRAFT');
      assert.equal((await data()).appointments[0].notes,'UPDATED');
      await discard(b,'#editor');
      await b.click('#customersButton');
      await b.fill('#directoryQuery','owner');
      await b.click('#matches .entry');
      for (const [action,status] of [['complete','completed'],['cancel','cancelled']]) {
        await a.click('#agenda .card');
        await a.click('#'+action);
        if (action === 'cancel') await submit(a,'#confirmAction');
        await b.waitForSelector('#historyList .'+status);
      }
      assert.equal(await b.inputValue('#directoryQuery'),'owner');
      console.log('PASS broadcast create, edit, stale appointment, completion, cancellation and history');

      await a.click('#customersButton');
      await a.click('#matches .entry');
      for (const [open,field,display] of [['#editCustomer','name','#profileName'],['#petList .entry','breed','#petList']]) {
        const input = '#recordForm [name='+field+']';
        for (const p of [a,b]) await p.click(open);
        await b.fill(input,'LOCAL '+field);
        await a.fill(input,'REMOTE '+field);
        await submit(a,'#recordEditor');
        await b.waitForFunction(([selector,value]) => document.querySelector(selector).textContent.includes(value),
          [display,'REMOTE '+field]);
        assert.equal(await b.inputValue(input),'LOCAL '+field);
        await b.click('#recordForm .primary');
        await waitText(b,'#recordError','άλλη καρτέλα');
        assert.equal(await b.inputValue(input),'LOCAL '+field);
        await discard(b,'#recordEditor');
      }
      assert.equal((await data()).pets[0].breed,'REMOTE breed');
      await b.click('#editCustomer');
      await b.click('#draftPets .entry');
      await b.fill('#draftPetForm [name=grooming]','UNSAVED');
      await a.click('#settingsButton');
      const upload = () => a.setInputFiles('#backupFile',{name:'test.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({format:'TheGroomRoom',schemaVersion:2,exportedAt:Date.now(),
          records:original.appointments,customers:original.customers,pets:original.pets}))});
      await upload();
      await submit(a,'#confirmAction');
      await b.waitForFunction(() => document.querySelector('#profileName').textContent === 'OWNER ALPHA');
      assert.equal(await b.inputValue('#draftPetForm [name=grooming]'),'UNSAVED');
      await submit(b,'#draftPetEditor');
      await b.click('#recordForm .primary');
      await waitText(b,'#recordError','άλλη καρτέλα');
      await discard(b,'#recordEditor');
      assert.deepEqual(await data(),original);
      await b.waitForSelector('#historyList .scheduled');
      await upload();
      await a.waitForSelector('#confirmAction[open]');
      await b.click('#editCustomer');
      await b.fill('#recordForm [name=notes]','AFTER PREVIEW');
      await submit(b,'#recordEditor');
      await submit(a,'#confirmAction');
      await waitText(a,'#backupResult.failure','άλλη καρτέλα');
      assert.equal((await data()).customers[0].notes,'AFTER PREVIEW');
      console.log('PASS stale customer and pet, nested draft, backup restore and concurrent restore guard');

      await a.click('#settings .close');
      await a.click('#home');
      await b.click('#home');
      await a.click('#agenda .card');
      await a.click('#cancel');
      await submit(a,'#confirmAction');
      await b.waitForSelector('#agenda .cancelled');
      await draft(b,'SECOND');
      await draft(a,'FIRST');
      const draftState = await b.evaluate(() => bookingState());
      await submit(a,'#editor');
      await waitText(b,'#finish.danger','FIRST');
      assert.equal(await b.evaluate(() => bookingState()),draftState);
      await b.click('#booking .primary');
      await b.waitForFunction(() => !saving && editor.open);
      assert.equal(await b.evaluate(() => bookingState()),draftState);
      const final = await data();
      assert.equal(final.appointments.filter(row => row.status !== 'cancelled').length,1);
      assert(!final.pets.some(pet => pet.name === 'SECOND'));
      assert.deepEqual(errors,[]);
      console.log('PASS new appointment fields preserved and double booking rejected without orphan records');
    } finally {
      await context.close();
    }
  }
};
