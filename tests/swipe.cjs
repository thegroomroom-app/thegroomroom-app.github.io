const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = {js:'text/javascript', css:'text/css', html:'text/html; charset=utf-8',
  png:'image/png', webmanifest:'application/manifest+json'};
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!/^(?:[\w-]+\.(?:html|css|js|webmanifest)|icons\/[\w-]+\.png)$/.test(name))
    return res.writeHead(404).end();
  fs.readFile(path.join(root, name), (error, bytes) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':mime[name.split('.').pop()]});
    res.end(bytes);
  });
});

async function test() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const context = await browser.newContext({hasTouch:true, isMobile:true, reducedMotion:'no-preference',
      viewport:{width:390,height:844}});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForSelector('#create:enabled');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.evaluate(() => {
      selected = new Date('2023-12-31T00:00:00Z');
      appointments = ['2023-12-31','2024-01-01','2024-01-01','2024-01-01'].map((date,i) => ({
        id:crypto.randomUUID(),date,start:480+i*60,duration:60,customer:'TEST',pet:'PET-'+i,
        phone:'',price:null,notes:'',service:'TEST',status:['scheduled','scheduled','completed','cancelled'][i]
      }));
      render();
    });
    const session = await context.newCDPSession(page);
    const send = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent',{type,touchPoints});
    async function swipe(x,y,endX,endY=y) {
      await send('touchStart',{x,y});
      for (let i=1;i<=5;i++)
        await send('touchMove',{x:x+(endX-x)*i/5,y:y+(endY-y)*i/5});
      await send('touchEnd');
    }
    const centerY = async selector => {
      const box = await page.locator(selector).first().boundingBox();
      return Math.round(box.y + box.height/2);
    };
    async function idle() {
      await page.waitForFunction(() => ['#agendaTrack','#monthTrack','#bookingTrack'].every(selector => {
        const track = document.querySelector(selector);
        return !track.style.transform && !track.querySelector('[inert]') && !track.getAnimations().length;
      }), null, {timeout:2500});
    }
    async function check(date, count) {
      await idle();
      assert.equal(await page.evaluate(() => dayKey(selected)),date);
      const button = page.locator('#days [aria-pressed=true]');
      assert.equal(await button.locator('strong').innerText(),String(Number(date.slice(-2))));
      assert.equal(await button.getAttribute('data-count'),count ? String(count) : null);
      assert.equal(await page.locator('dialog[open]').count(),0);
    }
    // Sample geometry while the finger is down, before any touchEnd or date change.
    async function geometry() {
      return page.evaluate(() => {
        const rect = node => node.getBoundingClientRect().toJSON();
        const frame = rect(document.querySelector('#agendaViewport'));
        const fixed = ['header','#days','.views','#create','nav'].map(s => rect(document.querySelector(s)));
        const pages = [...document.querySelectorAll('.agendaPage')].map(node => ({
          box:rect(node), heading:rect(node.querySelector('.heading')),
          cards:[...node.querySelectorAll('.card')].map(c => ({box:rect(c),text:c.textContent}))
        }));
        return {frame,fixed,pages,date:dayKey(selected)};
      });
    }
    const close = (actual,expected) => assert(Math.abs(actual-expected)<1, actual+' vs '+expected);
    async function dragPreview(y, sign, pet, cancel = false) {
      const before = await geometry();
      const x = sign < 0 ? 315 : 75;
      const {frame} = before;
      await send('touchStart',{x,y});
      for (const distance of cancel ? [20,42] : [75,205]) {
        await send('touchMove',{x:x+sign*distance,y});
        const mid = await geometry();
        assert.equal(mid.date,before.date);
        assert.deepEqual(mid.fixed,before.fixed);
        assert.equal(mid.pages.length,1, 'No neighboring agenda during drag');
        const [current] = mid.pages;
        close(current.heading.x,before.pages[0].heading.x+sign*distance);
        assert.deepEqual(current.cards.map(c => c.text),before.pages[0].cards.map(c => c.text));
        if (pet) assert(!current.cards.some(c => c.text.includes(pet)));
      }
      await send('touchEnd');
      const slide = await page.evaluate(async () => {
        const track = document.querySelector('#agendaTrack');
        const animation = track.getAnimations()[0];
        if (!animation) return null;
        const offsets = [];
        while (animation.playState === 'running') {
          offsets.push(new DOMMatrix(getComputedStyle(track).transform).m41);
          await new Promise(requestAnimationFrame);
        }
        return offsets;
      });
      const lo = cancel ? 0 : 205, hi = cancel ? 42 : frame.width;
      assert(slide?.some(n => n*sign > lo && n*sign < hi), 'Expected intermediate animation frame');
    }
    async function watchForm() {
      await page.evaluate(() => {
        // A browser Back gesture can move the page even when scrollLeft stays zero.
        history.pushState(null, '', '#form');
        const nodes = [editor, booking, dateChoice, ...booking.querySelectorAll('.bar,#bookingViewport')];
        const bounds = node => {
          const {left,right} = node.getBoundingClientRect();
          return [left,right];
        };
        const original = nodes.map(bounds);
        window.formIssues = new Set();
        function sample() {
          const [left,right] = bounds(editor);
          if ([editor,booking].some(node => node.scrollLeft || node.scrollWidth > node.clientWidth)) formIssues.add('horizontal overflow');
          nodes.forEach((node,i) => {
            const [x,end] = bounds(node);
            if (x < left || end > right || x !== original[i][0] || end !== original[i][1])
              formIssues.add(node.id || node.className);
          });
          window.sampleFrame = requestAnimationFrame(sample);
        }
        sample();
      });
    }
    async function checkForm() {
      await idle();
      assert.equal(await page.evaluate(() => location.hash),'#form');
      assert.deepEqual(await page.evaluate(() => [...formIssues]),[]);
      assert.equal(await page.evaluate(() => getComputedStyle(monthGrid.parentElement).transform),'none');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#bookingTrack')).transform),'none');
    }
    async function dragBooking(dx, expectedDate) {
      const startX = dx < 0 ? 305 : 85;
      const y = await centerY('#durations');
      const fixed = () => page.evaluate(() => ['#editor','#editTitle','#editor .bar .close','#dateChoice','#bookingViewport']
        .map(s => document.querySelector(s).getBoundingClientRect().toJSON()));
      const baseline = await fixed();
      const state = await page.evaluate(() => JSON.parse(bookingState()));
      const label = await page.innerText('#dateChoice');
      const originalX = (await page.locator('#slots').boundingBox()).x;
      await send('touchStart',{x:startX,y});
      for (const delta of [dx/2,dx]) {
        await send('touchMove',{x:startX+delta,y});
        close((await page.locator('#slots').boundingBox()).x,originalX+delta);
        assert.deepEqual(await fixed(),baseline);
        assert.equal(await page.innerText('#dateChoice'),label);
        assert.equal(await page.locator('#bookingViewport > *').count(),1);
        assert.deepEqual(await page.evaluate(() => JSON.parse(bookingState())),state);
      }
      await send('touchEnd');
      const frames = await page.evaluate(async () => {
        const track = document.querySelector('#bookingTrack');
        const samples = [];
        while (track.getAnimations().length) {
          samples.push([new DOMMatrix(getComputedStyle(track).transform).m41,
            dateChoice.textContent,fields.date.value,
            [editor,document.querySelector('#editTitle'),editor.querySelector('.bar .close'),dateChoice,track.parentElement]
              .map(n => n.getBoundingClientRect().toJSON())]);
          await new Promise(requestAnimationFrame);
        }
        return samples;
      });
      assert(frames.length > 1);
      for (const [,text,value,rects] of frames) {
        assert.equal(text,label);
        assert.equal(value,state[0].date);
        assert.deepEqual(rects,baseline);
      }
      if (expectedDate === state[0].date)
        assert(frames.some(([x]) => Math.abs(x) > 0 && Math.abs(x) < Math.abs(dx)));
      else assert(frames.some(([x]) => x*dx < 0));
      await checkForm();
      close((await page.locator('#slots').boundingBox()).x,originalX);
      // The refreshed list of existing bookings can change the body height.
      const after = await fixed();
      assert.deepEqual(after.slice(0,4),baseline.slice(0,4));
      for (const key of ['top','left','width']) close(after[4][key],baseline[4][key]);
      assert.equal((await page.innerText('#dateChoice')) === label, expectedDate === state[0].date);
      state[0].date = expectedDate;
      assert.deepEqual(await page.evaluate(() => JSON.parse(bookingState())),state);
    }
    async function testMonth(editing) {
      if (editing) {
        await page.click('#agenda .card');
        await page.click('#edit');
      } else await page.click('#create');
      const state = await page.evaluate(() => bookingState());
      await watchForm();
      await dragBooking(180,'2023-12-30');
      await dragBooking(-180,'2023-12-31');
      await checkForm();
      assert.equal(await page.locator('#picker').isVisible(),false);
      await page.click('#dateChoice');
      const grid = page.locator('#monthGrid');
      const title = page.locator('#monthTitle');
      const december = await title.innerText();
      const y = await centerY('#monthGrid');
      const first = grid.locator('button').first();
      const initialX = (await grid.boundingBox()).x;
      await swipe(85,await centerY('#dateChoice'),305);
      await swipe(300,await centerY('#durations'),90);
      await checkForm();
      assert.equal(await page.evaluate(() => bookingState()),state);
      assert.equal(await title.innerText(),december);
      await send('touchStart',{x:95,y});
      await send('touchMove',{x:255,y});
      close((await grid.boundingBox()).x,initialX+160);
      await send('touchCancel');
      await checkForm();
      close((await grid.boundingBox()).x,initialX);
      assert.equal(await title.innerText(),december);
      await swipe(24,y,230);
      await idle();
      assert.equal(await title.innerText(),december);
      for (const distance of [42,190]) {
        await send('touchStart',{x:300,y});
        // Even a long drag must return if the final displacement is short.
        for (const delta of distance < 56 ? [25,130,distance] : [25,distance]) {
          await send('touchMove',{x:300-delta,y});
          close((await grid.boundingBox()).x,initialX-delta);
          assert.equal(await page.locator('#monthTrack > *').count(),1);
          assert.equal(await title.innerText(),december);
          assert.equal(await grid.locator('[aria-pressed=true]').innerText(),'31');
        }
        await send('touchEnd');
        const animated = await page.evaluate(async () => {
          const track = document.querySelector('#monthTrack');
          const animation = track.getAnimations()[0];
          if (!animation) return false;
          while (animation.playState === 'running') {
            const progress = animation.effect.getComputedTiming().progress;
            if (progress > 0 && progress < 1) return true;
            await new Promise(requestAnimationFrame);
          }
          return false;
        });
        assert(animated, 'Month grid should animate after release');
        await checkForm();
        close((await grid.boundingBox()).x,initialX);
        assert.equal(await page.evaluate(() => bookingState()),state);
        if (distance < 56) assert.equal(await title.innerText(),december);
      }
      assert.match(await title.innerText(),/2024/);
      assert.equal(await first.getAttribute('data-count'),'2');
      assert.equal(await grid.locator('[aria-pressed=true]').count(),0);
      await swipe(80,await centerY('#monthGrid'),300);
      await checkForm();
      assert.equal(await title.innerText(),december);
      assert.equal(await grid.locator('[aria-pressed=true]').innerText(),'31');
      assert.equal(await page.evaluate(() => bookingState()),state);
      await page.click('#forwardMonth');
      await first.tap();
      assert.equal(await page.inputValue('#booking [name=date]'),'2024-01-01');
      await swipe(300,410,80);
      await checkForm();
      assert.equal(await page.inputValue('#booking [name=date]'),'2024-01-02');
      await swipe(200,600,190,360);
      await page.waitForFunction(() => booking.scrollTop > 0, null, {timeout:2000});
      await checkForm();
      await page.evaluate(() => cancelAnimationFrame(sampleFrame));
      await page.click('#editor .close');
      await page.click('#confirmAction .primary');
      await check('2023-12-31',1);
    }
    await check('2023-12-31',1);
    const cardY = await centerY('.timeline .card');
    await page.touchscreen.tap(200,cardY);
    await page.waitForSelector('#details[open]');
    await swipe(300,400,90);
    assert.equal(await page.evaluate(() => dayKey(selected)),'2023-12-31');
    await page.click('#details .close');
    await page.click('#create');
    const stored = await page.evaluate(() => snapshot());
    for (const [name,value] of Object.entries({duration:'60',customer:'TEST DRAFT',phone:'0000000000',
      pet:'TEST PET',price:'23,50',notes:'TEST NOTES'})) await page.fill('#booking [name='+name+']',value);
    await page.getByRole('radio',{name:'Γενικό'}).check();
    await page.evaluate(() => { booking.scrollTop = 0; });
    await watchForm();
    await swipe(300,await centerY('#dateChoice'),80);
    await checkForm();
    assert.equal(await page.inputValue('#booking [name=date]'),'2023-12-31');
    const draft = await page.evaluate(() => bookingState());
    const bodyY = await centerY('#durations');
    await send('touchStart',{x:305,y:bodyY});
    await send('touchMove',{x:95,y:bodyY});
    await send('touchCancel');
    await checkForm();
    assert.equal(await page.evaluate(() => bookingState()),draft);
    await dragBooking(-40,'2023-12-31');
    await dragBooking(-180,'2024-01-01');
    assert.match(await page.innerText('#finish'),/Σύγκρουση/);
    assert.match(await page.innerText('#existing'),/PET-1/);
    assert.equal(await page.getAttribute('#slots [value="540"]','aria-haspopup'),'dialog');
    await dragBooking(180,'2023-12-31');
    assert.doesNotMatch(await page.innerText('#finish'),/Σύγκρουση/);
    const notes = page.locator('#booking [name=notes]');
    await notes.scrollIntoViewIfNeeded();
    await swipe(300,await centerY('#booking [name=notes]'),85);
    await checkForm();
    assert.equal(await page.evaluate(() => bookingState()),draft);
    await notes.fill('TEST EDIT');
    assert.equal(await notes.inputValue(),'TEST EDIT');
    assert.deepEqual(await page.evaluate(() => snapshot()),stored);
    await page.evaluate(() => cancelAnimationFrame(sampleFrame));
    await page.click('#editor .close');
    await page.click('#confirmAction .primary');
    console.log('PASS booking body only, fixed date until landing, snap-back, fields, conflict and no writes');
    await check('2023-12-31',1);
    await testMonth(false);
    await testMonth(true);
    console.log('PASS stable form bounds, no horizontal overflow or browser Back, touch cancellation and vertical scroll');
    console.log('PASS offline month drag, no preview, return, year crossing, unchanged new/edit forms and explicit date tap');
    await dragPreview(cardY,-1,null,true);
    await check('2023-12-31',1);
    await dragPreview(cardY,-1,'PET-1');
    await check('2024-01-01',2);
    assert.match(await page.innerText('#range'),/2024/);
    assert.equal(await page.locator('.timeline .card').count(),2);
    await dragPreview(await centerY('.timeline .free'),1,'PET-0');
    await check('2023-12-31',1);
    await page.tap('.timeline .card');
    await page.waitForSelector('#details[open]', {timeout:2000});
    await page.click('#details .close');
    console.log('PASS offline day drag without neighbors, fixed controls, animated return and landing, counts, taps and dialogs');

    await page.click('#weekView');
    await dragPreview(await centerY('.summary'),-1,'PET-1');
    await check('2024-01-07',0);
    assert.equal(await page.locator('.summary').count(),7);
    assert.equal(await page.locator('#days button').first().getAttribute('data-count'),'2');
    await dragPreview(await centerY('#days'),1,null,true);
    await check('2024-01-07',0);
    await swipe(80,await centerY('#days'),310);
    await check('2023-12-31',1);
    await page.click('#dayView');
    await page.evaluate(() => { selected = new Date('2024-02-28T00:00:00Z'); render(); });
    await swipe(300,400,80);
    await check('2024-02-29',0);
    await swipe(300,400,80);
    await check('2024-03-01',0);
    await swipe(80,400,300);
    await check('2024-02-29',0);
    console.log('PASS weekly drag without neighbors, animated return and landing, weekday preserved, leap day and month boundary');

    await page.evaluate(() => { agenda.scrollTop = 175; });
    const original = await geometry();
    await send('touchStart',{x:195,y:450});
    for (const x of [85,195,305]) {
      await send('touchMove',{x,y:450});
      const mid = await geometry();
      assert.equal(mid.pages.length,1);
      close(mid.pages[0].heading.x,original.pages[0].heading.x+x-195);
      close(mid.pages[0].heading.y,original.pages[0].heading.y);
    }
    await send('touchEnd');
    await check('2024-02-28',0);
    assert.equal(await page.evaluate(() => agenda.scrollTop),175);
    await page.evaluate(() => { agenda.scrollTop = 0; });
    await swipe(300,400,80);
    await check('2024-02-29',0);
    console.log('PASS drag reversal with nonzero scroll and unchanged vertical position on landing');

    await swipe(24,await centerY('#days'),230);
    await check('2024-02-29',0);
    await swipe(366,420,140);
    await check('2024-02-29',0);
    await swipe(240,420,205);
    await send('touchStart',{x:290,y:420});
    await send('touchMove',{x:100,y:420});
    await send('touchCancel');
    await send('touchStart',{x:290,y:420},{x:290,y:490});
    await send('touchMove',{x:100,y:420},{x:100,y:490});
    await send('touchEnd');
    await check('2024-02-29',0);
    await swipe(230,600,200,370);
    await page.waitForFunction(() => agenda.scrollTop > 0);
    await check('2024-02-29',0);
    await page.click('#next');
    await check('2024-03-07',0);
    await page.click('#prev');
    await check('2024-02-29',0);
    assert.deepEqual(errors,[]);
    console.log('PASS edges, short drag, cancellation, multi-touch, native vertical scroll and arrows');
  } finally {
    await browser.close();
  }
}

test().catch(error => {console.error(error); process.exitCode = 1;}).finally(() => server.close());
