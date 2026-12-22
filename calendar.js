const days = document.querySelector('#days');
const labels = ['Δευ', 'Τρι', 'Τετ', 'Πεμ', 'Παρ', 'Σαβ', 'Κυρ'];
const months = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'];
const fullDate = new Intl.DateTimeFormat('el-GR', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'
});
const athens = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens' });

function today() {
  return new Date(athens.format(new Date()) + 'T00:00:00Z');
}

function shift(date, count) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + count);
  return result;
}

function rangeLabel(start, end) {
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  let first = String(start.getUTCDate());
  if (start.getUTCMonth() !== end.getUTCMonth()) first += ' ' + months[start.getUTCMonth()];
  if (!sameYear) first += ' ' + start.getUTCFullYear();
  return first + ' – ' + end.getUTCDate() + ' ' + months[end.getUTCMonth()] + ' ' + end.getUTCFullYear();
}

let selected = today();
const agenda = document.querySelector('#agenda');
const dayView = document.querySelector('#dayView');
const weekView = document.querySelector('#weekView');
let weekly = false;

function switchView(showWeek) {
  weekly = showWeek;
  dayView.setAttribute('aria-pressed', String(!weekly));
  weekView.setAttribute('aria-pressed', String(weekly));
  render();
  agenda.scrollTop = 0;
}

dayView.onclick = () => switchView(false);
weekView.onclick = () => switchView(true);

function weekStart(date) {
  return shift(date, -((date.getUTCDay() + 6) % 7));
}

function renderAgenda(page, choice) {
  page.replaceChildren();
  if (!document.querySelector('#loadStatus').hidden) return;
  const start = weekStart(choice);
  for (let i = 0; i < (weekly ? 7 : 1); i++) {
    const date = weekly ? shift(start, i) : choice;
    const key = dayKey(date);
    const records = appointments.filter(a => a.date === key).sort((a,b) => a.start - b.start);
    const active = records.filter(a => a.status !== 'cancelled');
    const section = document.createElement('section');
    section.className = weekly ? 'summary' : 'daily';
    if (+date === +choice) section.classList.add('selected');
    const heading = document.createElement(weekly ? 'button' : 'div');
    heading.className = 'heading';
    appendText(heading, 'strong', fullDate.format(date));
    appendText(heading, 'span', active.length + ' ραντεβού');
    section.append(heading);
    if (weekly) {
      heading.onclick = () => {
        selected = date;
        switchView(false);
        dayView.scrollIntoView({block: 'nearest'});
      };
      if (!active.length) appendText(section, 'p', 'Ελεύθερη ημέρα');
      records.forEach(a => section.append(appointmentCard(a)));
    } else {
      renderTimeline(section, active);
      const cancelled = records.filter(a => a.status === 'cancelled');
      if (cancelled.length) appendText(section, 'h3', 'Ακυρωμένα ραντεβού');
      cancelled.forEach(a => section.append(appointmentCard(a)));
    }
    page.append(section);
  }
}

// Ίδια κλίμακα για ώρες, κενά και ραντεβού, με ακρίβεια λεπτού.
function renderTimeline(section, active) {
  const timeline = document.createElement('div');
  timeline.className = 'timeline';
  let from = opening;
  let until = closing;
  for (const a of active) {
    from = Math.min(from, Math.floor(a.start / 60) * 60);
    until = Math.max(until, Math.ceil((a.start + a.duration) / 60) * 60);
  }
  timeline.style.setProperty('--hours', (until - from) / 60);
  const scale = 100 / (until - from);
  function place(node, start, end) {
    node.style.top = (start - from) * scale + '%';
    node.style.height = (end - start) * scale + '%';
    timeline.append(node);
  }
  for (let t = from; t <= until; t += 60) {
    const label = document.createElement('time');
    label.textContent = clockTime(t);
    label.style.top = (t - from) * scale + '%';
    timeline.append(label);
  }

  function freeSpace(from, end) {
    for (let t = from; t < end;) {
      const next = Math.min(end, t + 30 - t % 30);
      const start = t;
      const button = document.createElement('button');
      button.className = 'free';
      button.setAttribute('aria-label', 'Νέο ραντεβού στις ' + clockTime(start) + ', διαθέσιμο έως ' + clockTime(end));
      if (next - start >= 15) button.textContent = '+ ' + clockTime(start);
      button.onclick = () => openEditor(null, start);
      place(button, start, next);
      t = next;
    }
  }

  const extra = [];
  let cursor = from;
  for (const a of active) {
    const start = a.start;
    const end = start + a.duration;
    freeSpace(cursor, start);
    const card = appointmentCard(a);
    card.setAttribute('aria-label', [interval(a), a.pet, a.customer, a.service, statusLabels[a.status]].join(', '));
    if (end - start < 50) card.classList.add('short');
    // Πολύ σύντομα ή παλαιότερα επικαλυπτόμενα ραντεβού χρειάζονται και πλήρες κουμπί.
    if (end - start < 50 || active.some(other => other !== a && overlaps(other, start, end - start))) {
      extra.push(a);
    }
    place(card, start, end);
    cursor = Math.max(cursor, end);
  }
  freeSpace(cursor, until);
  section.append(timeline);
  if (extra.length) appendText(section, 'h3', 'Λεπτομέρειες ραντεβού');
  extra.forEach(a => section.append(appointmentCard(a)));
}

function render() {
  resetSwipe();
  renderAgenda(agenda, selected);
  renderWeekBar();
}

function renderWeekBar() {
  const start = weekStart(selected);
  const now = today();
  document.querySelector('#range').textContent = rangeLabel(start, shift(start, 6));
  days.replaceChildren();
  labels.forEach((label, index) => {
    const date = shift(start, index);
    const button = document.createElement('button');
    const number = document.createElement('strong');
    number.textContent = date.getUTCDate();
    button.append(label, number);
    markDate(button, date, selected, now);
    button.onclick = () => {
      selected = date;
      render();
      days.children[index].focus({preventScroll: true});
      if (weekly) agenda.querySelector('.selected')?.scrollIntoView({block: 'nearest'});
    };
    days.append(button);
  });
}

function markDate(button, date, choice, now) {
  const count = activeCount(dayKey(date));
  if ([0, 6].includes(date.getUTCDay())) button.classList.add('weekend');
  if (count) button.dataset.count = count;
  button.setAttribute('aria-label', fullDate.format(date) + ' ' + date.getUTCFullYear() + ', ' + count + ' ραντεβού');
  button.setAttribute('aria-pressed', String(+date === +choice));
  if (+date === +now) button.setAttribute('aria-current', 'date');
}

const picker = document.querySelector('#picker');
const dateChoice = document.querySelector('#dateChoice');
const monthGrid = document.querySelector('#monthGrid');
const monthName = new Intl.DateTimeFormat('el-GR', {month: 'long', year: 'numeric', timeZone: 'UTC'});
let monthStart;

function shiftedMonth(offset) {
  const date = new Date(monthStart);
  date.setUTCMonth(date.getUTCMonth() + offset, 1);
  return date;
}

function showMonth(offset) {
  resetSwipe();
  monthStart = shiftedMonth(offset);
  renderMonthTitle();
  renderMonthGrid(monthGrid, monthStart);
}

function renderMonthTitle() {
  document.querySelector('#monthTitle').textContent = monthName.format(monthStart);
  document.querySelector('#backMonth').disabled = monthStart.getUTCFullYear() === 1 && monthStart.getUTCMonth() === 0;
  document.querySelector('#forwardMonth').disabled = monthStart.getUTCFullYear() === 9999 && monthStart.getUTCMonth() === 11;
}

function renderMonthGrid(grid, first) {
  grid.replaceChildren();
  labels.forEach(label => appendText(grid, 'span', label));
  const now = today();
  const choice = new Date(fields.date.value);
  for (let date = first; date.getUTCMonth() === first.getUTCMonth(); date = shift(date, 1)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = date.getUTCDate();
    if (date === first) button.style.gridColumnStart = (date.getUTCDay() + 6) % 7 + 1;
    markDate(button, date, choice, now);
    button.onclick = () => chooseDate(date);
    grid.append(button);
  }
}

function chooseDate(date, keepStart = false) {
  resetSwipe();
  fields.date.value = dayKey(date);
  dateChoice.textContent = fullDate.format(date) + ' ' + date.getUTCFullYear();
  picker.hidden = true;
  dateChoice.setAttribute('aria-expanded', 'false');
  updateSchedule(keepStart);
}

dateChoice.onclick = () => {
  resetSwipe();
  picker.hidden = !picker.hidden;
  dateChoice.setAttribute('aria-expanded', String(!picker.hidden));
  if (!picker.hidden) {
    monthStart = new Date(fields.date.value);
    showMonth(0);
  }
};
document.querySelector('#backMonth').onclick = () => showMonth(-1);
document.querySelector('#forwardMonth').onclick = () => showMonth(1);
document.querySelector('#pickToday').onclick = () => chooseDate(today());

function moveSelection(offset) {
  selected = shift(selected, offset);
  render();
}

document.querySelector('#prev').onclick = () => moveSelection(-7);
document.querySelector('#next').onclick = () => moveSelection(7);
document.querySelector('#today').onclick = () => { selected = today(); render(); };

// Drag only the current page. Build a destination only after a committed release.
function enableCalendarSwipe() {
  const viewport = document.querySelector('#agendaViewport');
  const monthViewport = document.querySelector('#monthViewport');
  const agendaTrack = document.querySelector('#agendaTrack');
  const monthTrack = document.querySelector('#monthTrack');
  const bookingViewport = document.querySelector('#bookingViewport');
  const bookingTrack = document.querySelector('#bookingTrack');
  const translate = x => 'translate3d(' + x + 'px,0,0)';
  const edge = 32;
  let start, animation, incoming, heightAnimation;

  function reset() {
    const active = !!start;
    if (animation) {
      animation.onfinish = null;
      animation.cancel();
    }
    heightAnimation?.cancel();
    incoming?.remove();
    if (start) start.track.style.transform = '';
    start = animation = incoming = heightAnimation = null;
    if (active) queueMicrotask(resumeRefresh);
  }

  function settle(side = 0) {
    if (!start || animation) return;
    if (!start.dragging || document.hidden) return reset();
    const {month, track, width, offset, scrollTop} = start;
    if (month && side && document.querySelector(side < 0 ? '#backMonth' : '#forwardMonth').disabled)
      side = 0;
    const to = -side * width;
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 :
      Math.min(260, 145 + Math.abs(to - offset) * 0.32);
    const timing = {duration, easing:'cubic-bezier(.22,.7,.25,1)', fill:'forwards'};
    if (track === bookingTrack && side) {
      const next = shift(new Date(fields.date.value), side);
      if (next.getUTCFullYear() < 1 || next.getUTCFullYear() > 9999) return settle();
      // Reuse the live fields. Switch sides only while fully outside the viewport.
      const exit = -side * (width + 4);
      animation = track.animate([
        {transform: translate(offset), easing:'ease-in'},
        {transform: translate(exit), offset:0.4},
        {transform: translate(-exit), offset:0.4, easing:timing.easing},
        {transform: translate(0)}
      ], {...timing, easing:'linear'});
      animation.onfinish = () => {
        chooseDate(next, true);
        booking.scrollTop = scrollTop;
      };
      return;
    }
    let date;
    if (side) {
      date = month ? shiftedMonth(side) : shift(selected, side * (weekly ? 7 : 1));
      incoming = document.createElement('div');
      incoming.className = month ? 'monthPage' : 'agendaPage';
      incoming.inert = true;
      incoming.style.left = side * 100 + '%';
      if (month) renderMonthGrid(incoming, date);
      else renderAgenda(incoming, date);
      track.append(incoming);
      if (month) {
        // Months may have four, five or six rows.
        heightAnimation = track.animate([
          {height: monthGrid.getBoundingClientRect().height + 'px'},
          {height: incoming.getBoundingClientRect().height + 'px'}
        ], timing);
      } else incoming.scrollTop = scrollTop;
      // Enter at the viewport edge, without popping into the space exposed by the drag.
      incoming.animate([{transform: translate(-offset)}, {transform: translate(0)}], timing);
    }
    animation = track.animate([{transform: translate(offset)}, {transform: translate(to)}], timing);
    animation.onfinish = () => {
      if (incoming) {
        const top = incoming.scrollTop;
        (month ? monthGrid : agenda).replaceChildren(...incoming.children);
        if (month) {
          monthStart = date;
          renderMonthTitle();
        } else {
          agenda.scrollTop = top;
          selected = date;
          renderWeekBar();
        }
      }
      reset();
    };
  }

  document.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) return settle();
    if (animation) return;
    if (start) reset(); // A previous contact may have ended outside the window.
    const month = monthViewport.contains(event.target) && editor.open && !picker.hidden;
    const formDay = editor.open && picker.hidden && bookingViewport.contains(event.target) &&
      !event.target.closest('input:not([type=radio]), textarea, select, [contenteditable], #suggestions') &&
      !document.querySelector('dialog[open]:not(#editor)');
    if (!month && !formDay && (!event.target.closest('#agendaViewport, #days') ||
        document.querySelector('dialog[open]'))) return;
    const {clientX: x, clientY: y, identifier} = event.touches[0];
    if (x <= edge || x >= innerWidth - edge || y >= innerHeight - edge) return;
    const surface = formDay ? bookingViewport : month ? monthViewport : viewport;
    const scroller = month || formDay ? booking : agenda;
    start = {x, y, identifier, month, scroller, scrollTop: scroller.scrollTop,
      track: formDay ? bookingTrack : month ? monthTrack : agendaTrack,
      width: surface.getBoundingClientRect().width, offset: 0};
  }, {passive: true});

  function trackMovement(event) {
    if (!start || animation) return;
    const touch = event.touches[0];
    const dx = touch.clientX - start.x;
    const dy = Math.abs(touch.clientY - start.y);
    if (start.scroller.scrollTop !== start.scrollTop) return settle();
    if (!start.dragging) {
      if (dy > 10 && dy >= Math.abs(dx)) return reset();
      if (Math.abs(dx) < 12 || Math.abs(dx) < 2 * dy) return;
      start.dragging = true;
    }
    if (event.cancelable) event.preventDefault();
    start.offset = Math.max(-start.width, Math.min(start.width, dx));
    start.track.style.transform = translate(start.offset);
  }
  for (const surface of [viewport, days, monthViewport, bookingViewport]) {
    surface.addEventListener('touchmove', trackMovement, {passive: false});
  }
  document.addEventListener('touchcancel', () => settle(), {passive: true});
  document.addEventListener('touchend', event => {
    if (!start || animation) return;
    const touch = event.changedTouches[0];
    const blocked = start.scroller === booking
      ? !editor.open || start.month === picker.hidden || document.querySelector('dialog[open]:not(#editor)')
      : document.querySelector('dialog[open]');
    if (!start.dragging || event.touches.length || touch.identifier !== start.identifier ||
        start.scroller.scrollTop !== start.scrollTop || blocked) return settle();
    if (event.cancelable) event.preventDefault();
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    settle(Math.abs(dx) >= 56 && Math.abs(dx) >= 2 * Math.abs(dy) ? -Math.sign(dx) : 0);
  }, {passive: false});
  editor.addEventListener('close', reset);
  window.addEventListener('blur', reset);
  window.addEventListener('resize', reset);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset();
  });
  return {reset, active: () => !!start};
}
const {reset: resetSwipe, active: swipeActive} = enableCalendarSwipe();

// Coalesce foreground events and commits. Never replace a live swipe track or
// change the original record behind a pending confirmation.
let refreshPending = false;
let refreshing = false;
let lastDay = dayKey(today());
function requestRefresh() {
  refreshPending = true;
  resumeRefresh();
}

function refreshBlocked() {
  return swipeActive() || (details.open && confirmation.open);
}

function resumeRefresh() {
  if (!refreshPending || refreshing || refreshBlocked()) return;
  refreshing = true;
  setTimeout(async () => {
    try {
      if (refreshBlocked()) return;
      refreshPending = false;
      const data = await snapshot();
      if (refreshBlocked()) {
        refreshPending = true;
        return;
      }
      const day = dayKey(today());
      if (day !== lastDay || collections.some(key =>
        JSON.stringify(data[key]) !== JSON.stringify(displayedData[key]))) {
        refreshViews(data);
        lastDay = day;
      }
    } catch (error) {
      console.warn('Αποτυχία ανανέωσης δεδομένων', error);
    } finally {
      refreshing = false;
      resumeRefresh();
    }
  }, 0);
}
confirmation.addEventListener('close', resumeRefresh);

function refreshViews(data) {
  const positions = [agenda, directory, booking, byId('existing'), details.firstElementChild, suggestions]
    .map(node => [node,node.scrollTop]);
  applySnapshot(data);
  render();
  if (editor.open) {
    // Keep current as the optimistic-lock baseline, including after a restore.
    updateSchedule(true);
    if (!picker.hidden) renderMonthGrid(monthGrid, monthStart);
    if (suggestions.childElementCount) {
      const query = current ? linkQuery : fields.customer;
      customerResults(suggestions, query.value, selectCustomer);
    }
  } else if (details.open && !saving) {
    const latest = appointments.find(a => a.id === current.id);
    if (!latest) details.close();
    else if (JSON.stringify(latest) !== JSON.stringify(current)) showDetails(latest);
  }
  for (const [node,top] of positions) node.scrollTop = top;
}

render();
document.addEventListener('DOMContentLoaded', loadAppointments);
