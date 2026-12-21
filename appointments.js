let appointments = [];
let database;
let saving = false;

async function loadAppointments() {
  const status = document.querySelector('#loadStatus');
  try {
    database = await openCalendar();
    appointments = await transact(database, 'readonly', store => store.getAll());
    status.hidden = true;
    document.querySelector('#create').disabled = false;
    document.querySelector('#settingsButton').disabled = false;
  } catch {
    status.textContent = 'Αδυναμία φόρτωσης ραντεβού. Έλεγξε την πρόσβαση στον τοπικό χώρο και άνοιξε ξανά την εφαρμογή.';
  }
  render();
}
const statusLabels = {
  scheduled: 'Προγραμματισμένο',
  completed: 'Ολοκληρωμένο',
  cancelled: 'Ακυρωμένο'
};
const editor = document.querySelector('#editor');
const booking = document.querySelector('#booking');
const fields = booking.elements;
const details = document.querySelector('#details');
const confirmation = document.querySelector('#confirmAction');
const errorText = document.querySelector('#error');
let current = null;
let initialValues;

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function activeCount(date) {
  return appointments.filter(a => a.date === date && a.status !== 'cancelled').length;
}

function clockTime(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function interval(a) {
  return clockTime(a.start) + ' – ' + clockTime(a.start + a.duration);
}

function appendText(parent, tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  parent.append(node);
}

function renderAgenda(date) {
  const ready = document.querySelector('#loadStatus').hidden;
  document.querySelector('.heading span').hidden = !ready;
  if (!ready) {
    document.querySelector('.empty').hidden = true;
    return;
  }
  const list = document.querySelector('#agenda');
  const records = appointments.filter(a => a.date === date).sort((a, b) => a.start - b.start);
  const count = activeCount(date);
  if (typeof updateReminder === 'function') updateReminder();
  const cancelled = records.length - count;
  document.querySelector('.heading span').textContent = count + ' ραντεβού';
  document.querySelector('.empty').hidden = records.length > 0;
  list.replaceChildren();
  if (cancelled) appendText(list, 'p', 'Εκτός συνόλου: ' + cancelled + ' ακυρωμένα');
  for (const a of records) {
    const card = document.createElement('button');
    card.className = 'card ' + a.status;
    appendText(card, 'strong', interval(a));
    appendText(card, 'small', statusLabels[a.status]);
    appendText(card, 'span', a.pet + ' · ' + a.customer);
    appendText(card, 'span', a.service);
    card.onclick = () => showDetails(a);
    list.append(card);
  }
}

function showDetails(a) {
  current = a;
  const list = details.querySelector('dl');
  list.replaceChildren();
  const price = a.price === null ? '—' :
    (a.price / 100).toLocaleString('el-GR', {style: 'currency', currency: 'EUR'});
  for (const [label, value] of [
    ['Ημερομηνία', a.date.split('-').reverse().join('/')],
    ['Ώρα', interval(a) + ' · ' + a.duration + ' λεπτά'],
    ['Κατάσταση', statusLabels[a.status]], ['Κατοικίδιο', a.pet],
    ['Πελάτης', a.customer], ['Τηλέφωνο', a.phone], ['Υπηρεσία', a.service],
    ['Τιμή', price], ['Σημειώσεις', a.notes || '—']
  ]) {
    appendText(list, 'dt', label);
    appendText(list, 'dd', value);
  }
  document.querySelector('#complete').hidden = a.status !== 'scheduled';
  document.querySelector('#cancel').hidden = a.status === 'cancelled';
  document.querySelector('#restore').hidden = a.status === 'scheduled';
  details.showModal();
  details.scrollTop = 0;
}

function ask(title, message, action, proceed) {
  confirmation.querySelector('h2').textContent = title;
  confirmation.querySelector('p').textContent = message;
  const button = confirmation.querySelector('.primary');
  button.textContent = action;
  button.onclick = () => {
    confirmation.close();
    proceed();
  };
  confirmation.showModal();
  confirmation.querySelector('.close').focus();
}

function save(candidate) {
  async function commitChange() {
    if (saving) return;
    saving = true;
    const modal = editor.open ? editor : details;
    modal.inert = true;
    try {
      candidate.id = current?.id ?? crypto.randomUUID();
      await transact(database, 'readwrite', store =>
        current ? store.put(candidate) : store.add(candidate));
    } catch {
      document.querySelector('#saveError').showModal();
      return;
    } finally {
      modal.inert = false;
      saving = false;
    }
    if (current) Object.assign(current, candidate);
    else appointments.push(candidate);
    editor.close();
    details.close();
    selected = new Date(candidate.date + 'T00:00:00Z');
    render();
  }

  const conflicts = appointments.filter(a => a !== current && a.date === candidate.date &&
    a.status !== 'cancelled' && candidate.status !== 'cancelled' &&
    candidate.start < a.start + a.duration && a.start < candidate.start + candidate.duration);
  if (conflicts.length) {
    ask('Επικάλυψη ωρών', conflicts.map(a => interval(a) + ' · ' + a.pet).join('\n'),
      'Αποθήκευση παρ’ όλα αυτά', commitChange);
  } else commitChange();
}

function values() {
  return Object.fromEntries([...new FormData(booking)].map(([key, value]) => [key, value.trim()]));
}

function updateFinish() {
  const start = fields.start.valueAsNumber / 60000;
  const duration = fields.duration.valueAsNumber;
  const valid = Number.isInteger(start) && Number.isInteger(duration) && duration > 0 && start + duration <= 1440;
  document.querySelector('#finish').textContent = valid ? 'Λήξη ' + clockTime(start + duration) : '';
}

function openEditor(a) {
  current = a;
  details.close();
  booking.reset();
  errorText.textContent = '';
  booking.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  document.querySelector('#editTitle').textContent = a ? 'Επεξεργασία' : 'Νέο ραντεβού';
  fields.date.value = dayKey(selected);
  if (a) {
    for (const key of ['date', 'duration', 'customer', 'phone', 'pet', 'service', 'notes']) {
      fields[key].value = a[key];
    }
    fields.start.value = clockTime(a.start);
    fields.price.value = a.price === null ? '' : (a.price / 100).toFixed(2).replace('.', ',');
  }
  initialValues = JSON.stringify(values());
  updateFinish();
  editor.showModal();
  editor.scrollTop = 0;
  editor.querySelector('.close').focus();
}

function invalid(field, message) {
  errorText.textContent = message;
  field.setAttribute('aria-invalid', 'true');
  field.after(errorText);
  field.focus();
  field.scrollIntoView({block: 'center'});
}

booking.oninput = () => {
  booking.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  errorText.textContent = '';
  updateFinish();
};

booking.onsubmit = event => {
  event.preventDefault();
  const a = values();
  for (const field of booking.querySelectorAll('[required]')) {
    if (!a[field.name] || !field.validity.valid) {
      return invalid(field, 'Συμπλήρωσε σωστά το πεδίο «' + field.labels[0].firstChild.textContent + '».');
    }
  }
  a.start = fields.start.valueAsNumber / 60000;
  a.duration = Number(a.duration);
  if (a.start + a.duration > 1440) return invalid(fields.duration, 'Η λήξη πρέπει να είναι έως τα μεσάνυχτα.');
  if (!/^\+?\d{7,15}$/.test(a.phone.replace(/[\s()-]/g, ''))) {
    return invalid(fields.phone, 'Δώσε 7 έως 15 ψηφία με προαιρετικό + στην αρχή.');
  }
  if (a.price && !/^\d+([.,]\d{1,2})?$/.test(a.price)) {
    return invalid(fields.price, 'Δώσε μη αρνητική τιμή με έως δύο δεκαδικά ψηφία.');
  }
  a.price = a.price ? Math.round(Number(a.price.replace(',', '.')) * 100) : null;
  a.status = current?.status ?? 'scheduled';
  save(a);
};

details.oncancel = event => {
  if (saving) event.preventDefault();
};

editor.oncancel = event => {
  event.preventDefault();
  if (saving) return;
  if (JSON.stringify(values()) === initialValues) editor.close();
  else ask('Απόρριψη αλλαγών;', 'Οι αλλαγές στη φόρμα θα χαθούν.', 'Απόρριψη', () => editor.close());
};

for (const button of document.querySelectorAll('.close')) {
  button.onclick = () => {
    const modal = button.closest('dialog');
    if (modal === editor) editor.requestClose();
    else modal.close();
  };
}
document.querySelector('#create').onclick = () => openEditor(null);
document.querySelector('#edit').onclick = () => openEditor(current);
document.querySelector('#complete').onclick = () => save({...current, status: 'completed'});
document.querySelector('#restore').onclick = () => save({...current, status: 'scheduled'});
document.querySelector('#cancel').onclick = () => ask('Ακύρωση ραντεβού;',
  current.pet + ' · ' + interval(current), 'Ναι, ακύρωση', () => save({...current, status: 'cancelled'}));
