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
    const count = activeCount(dayKey(date));
    button.classList.toggle('booked', count > 0);
    button.setAttribute('aria-label', fullDate.format(date) + ' ' + date.getUTCFullYear() + ', ' + count + ' ραντεβού');
    button.setAttribute('aria-pressed', String(+date === +selected));
    if (+date === +now) button.setAttribute('aria-current', 'date');
    button.onclick = () => {
      selected = date;
      render();
      days.children[index].focus({preventScroll: true});
    };
    days.append(button);
  });
}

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
loadAppointments();
