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

function renderAgenda(start) {
  agenda.replaceChildren();
  if (!document.querySelector('#loadStatus').hidden) return;
  for (let i = 0; i < (weekly ? 7 : 1); i++) {
    const date = weekly ? shift(start, i) : selected;
    const key = dayKey(date);
    const records = appointments.filter(a => a.date === key).sort((a,b) => a.start - b.start);
    const active = records.filter(a => a.status !== 'cancelled');
    const section = document.createElement('section');
    section.className = weekly ? 'summary' : 'daily';
    if (+date === +selected) section.classList.add('selected');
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
    agenda.append(section);
  }
}

// Ίδια κλίμακα για ώρες, κενά και ραντεβού, με ακρίβεια λεπτού.
function renderTimeline(section, active) {
  const timeline = document.createElement('div');
  timeline.className = 'timeline';
  const scale = 100 / (closing - opening);
  function place(node, start, end) {
    node.style.top = (start - opening) * scale + '%';
    node.style.height = (end - start) * scale + '%';
    timeline.append(node);
  }
  for (let t = opening; t <= closing; t += 60) {
    const label = document.createElement('time');
    label.textContent = clockTime(t);
    label.style.top = (t - opening) * scale + '%';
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
      button.onclick = () => openEditor(null, start, end);
      place(button, start, next);
      t = next;
    }
  }

  const extra = [];
  let cursor = opening;
  for (const a of active) {
    const start = Math.max(opening, a.start);
    const end = Math.min(closing, a.start + a.duration);
    if (end <= start) {
      extra.push(a);
      continue;
    }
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
  freeSpace(cursor, closing);
  section.append(timeline);
  if (extra.length) appendText(section, 'h3', 'Λεπτομέρειες ραντεβού');
  extra.forEach(a => section.append(appointmentCard(a)));
}

function render() {
  const start = shift(selected, -((selected.getUTCDay() + 6) % 7));
  const now = today();
  document.querySelector('#range').textContent = rangeLabel(start, shift(start, 6));
  renderAgenda(start);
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
  button.classList.toggle('booked', count > 0);
  button.setAttribute('aria-label', fullDate.format(date) + ' ' + date.getUTCFullYear() + ', ' + count + ' ραντεβού');
  button.setAttribute('aria-pressed', String(+date === +choice));
  if (+date === +now) button.setAttribute('aria-current', 'date');
}

const picker = document.querySelector('#picker');
const dateChoice = document.querySelector('#dateChoice');
const monthGrid = document.querySelector('#monthGrid');
const monthName = new Intl.DateTimeFormat('el-GR', {month: 'long', year: 'numeric', timeZone: 'UTC'});
let monthStart;

function showMonth(offset) {
  monthStart.setUTCMonth(monthStart.getUTCMonth() + offset, 1);
  document.querySelector('#monthTitle').textContent = monthName.format(monthStart);
  document.querySelector('#backMonth').disabled = monthStart.getUTCFullYear() === 1 && monthStart.getUTCMonth() === 0;
  document.querySelector('#forwardMonth').disabled = monthStart.getUTCFullYear() === 9999 && monthStart.getUTCMonth() === 11;
  monthGrid.replaceChildren();
  labels.forEach(label => appendText(monthGrid, 'span', label));
  const now = today();
  const choice = new Date(fields.date.value);
  for (let date = monthStart; date.getUTCMonth() === monthStart.getUTCMonth(); date = shift(date, 1)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = date.getUTCDate();
    if (date === monthStart) button.style.gridColumnStart = (date.getUTCDay() + 6) % 7 + 1;
    markDate(button, date, choice, now);
    button.onclick = () => chooseDate(date);
    monthGrid.append(button);
  }
}

function chooseDate(date) {
  fields.date.value = dayKey(date);
  dateChoice.textContent = fullDate.format(date) + ' ' + date.getUTCFullYear();
  picker.hidden = true;
  dateChoice.setAttribute('aria-expanded', 'false');
  updateSchedule();
}

dateChoice.onclick = () => {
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

document.querySelector('#prev').onclick = () => { selected = shift(selected, -7); render(); };
document.querySelector('#next').onclick = () => { selected = shift(selected, 7); render(); };
document.querySelector('#today').onclick = () => { selected = today(); render(); };
document.querySelector('#home').onclick = () => { agenda.scrollTop = 0; };
const dialog = document.querySelector('dialog');
document.querySelectorAll('[data-feature]').forEach(button => {
  button.onclick = () => {
    document.querySelector('#feature').textContent = button.dataset.feature;
    dialog.showModal();
  };
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) render();
});
render();
document.addEventListener('DOMContentLoaded', loadAppointments);
