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
function render() {
  const start = shift(selected, -((selected.getUTCDay() + 6) % 7));
  const now = today();
  document.querySelector('#range').textContent = rangeLabel(start, shift(start, 6));
  document.querySelector('#date').textContent = fullDate.format(selected);
  renderAgenda(dayKey(selected));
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
document.querySelector('#home').onclick = () => window.scrollTo(0, 0);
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
