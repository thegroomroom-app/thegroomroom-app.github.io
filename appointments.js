let appointments = [];
let database;
let saving = false;

async function loadAppointments() {
  const status = document.querySelector('#loadStatus');
  try {
    database = await openCalendar();
    watchChanges();
    applySnapshot(await snapshot());
    status.hidden = true;
    document.querySelector('#create').disabled = false;
    document.querySelector('#settingsButton').disabled = false;
    document.querySelector('#customersButton').disabled = false;
  } catch {
    status.textContent = 'Αδυναμία φόρτωσης ραντεβού. Έλεγξε την πρόσβαση στον τοπικό χώρο και άνοιξε ξανά την εφαρμογή.';
  }
  render();
  autoBackup();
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
const saveError = document.querySelector('#saveError');
const defaultSaveError = saveError.querySelector('p').textContent;
const errorText = document.querySelector('#error');
let current = null;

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

function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts = [];
  if (hours) parts.push(hours === 1 ? '1 ώρα' : hours + ' ώρες');
  if (rest) parts.push(rest === 1 ? '1 λεπτό' : rest + ' λεπτά');
  return parts.join(' ');
}

function appendText(parent, tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  parent.append(node);
}

function appointmentCard(a) {
  const card = document.createElement('button');
  card.className = 'card ' + a.status;
  appendText(card, 'strong', interval(a));
  appendText(card, 'small', statusLabels[a.status]);
  appendText(card, 'span', a.pet + ' · ' + a.customer);
  appendText(card, 'span', a.service);
  card.onclick = () => showDetails(a);
  return card;
}

const saveSms = document.querySelector('#saveSms');

function contactNumber(value) {
  const phone = typeof value === 'string' ? value.replace(/[\s()-]/g, '') : '';
  return /^\+?\d{7,15}$/.test(phone) && /[1-9]/.test(phone) ? phone : '';
}

function updateContact(a, date) {
  const phone = contactNumber(a.phone);
  const time = clockTime(a.start);
  const confirmationText = `Το ραντεβού σας στο The Groom Room έχει προγραμματιστεί για ${date} στις ${time}. Σας περιμένουμε!`;
  const reminderText = `Σας υπενθυμίζουμε το ραντεβού σας στο The Groom Room στις ${date}, ώρα ${time}. Σας περιμένουμε!`;
  for (const [selector, message] of [
    ['#callCustomer', null], ['#confirmSms', confirmationText], ['#remindSms', reminderText]
  ]) {
    const link = details.querySelector(selector);
    if (phone) {
      link.href = message ? `sms:${phone}?body=${encodeURIComponent(message)}` : `tel:${phone}`;
      link.removeAttribute('aria-disabled');
    } else {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
    }
  }
  details.querySelector('#contactNote').textContent = phone
    ? 'Επεξεργασία και αποστολή SMS στην εφαρμογή μηνυμάτων.'
    : 'Για επικοινωνία χρειάζεται έγκυρο τηλέφωνο.';
}

const euroPrice = new Intl.NumberFormat('el-GR', {style: 'currency', currency: 'EUR'});

function showDetails(a) {
  document.querySelector('#restoreConflict').textContent = '';
  current = a;
  const list = details.querySelector('dl');
  list.replaceChildren();
  const date = a.date.split('-').reverse().join('/');
  updateContact(a, date);
  const price = a.price === null ? '—' : euroPrice.format(a.price / 100);
  for (const [label, value] of [
    ['Ημερομηνία', date],
    ['Ώρα', interval(a) + ' · ' + durationLabel(a.duration)],
    ['Κατάσταση', statusLabels[a.status]], ['Κατοικίδιο', a.pet],
    ['Πελάτης', a.customer], ['Τηλέφωνο', a.phone || '—'], ['Υπηρεσία', a.service],
    ['Τιμή', price], ['Σημειώσεις', a.notes || '—']
  ]) {
    appendText(list, 'dt', label);
    appendText(list, 'dd', value);
  }
  document.querySelector('#complete').hidden = a.status !== 'scheduled';
  document.querySelector('#cancel').hidden = a.status === 'cancelled';
  document.querySelector('#restore').hidden = a.status === 'scheduled';
  if (!details.open) {
    details.showModal();
    details.firstElementChild.scrollTop = 0;
  }
}

function ask(title, message, action, proceed, sideBySide = false, backLabel = 'Επιστροφή') {
  confirmation.classList.toggle('sideBySide', sideBySide);
  confirmation.querySelector('h2').textContent = title;
  confirmation.querySelector('p').textContent = message;
  const button = confirmation.querySelector('.primary');
  button.textContent = action;
  button.onclick = () => {
    confirmation.close();
    proceed();
  };
  const back = confirmation.querySelector('.close');
  back.textContent = backLabel;
  confirmation.showModal();
  back.focus();
}

// Capture the populated form once per opening. Successful saves bypass cancel.
function protectChanges(modal, readState, busy, confirmDiscard) {
  const initial = readState();
  modal.oncancel = event => {
    event.preventDefault();
    if (busy()) return;
    if (readState() === initial) modal.close();
    else confirmDiscard(() => modal.close());
  };
}

function overlaps(a, start, duration) {
  return start < a.start + a.duration && a.start < start + duration;
}

function otherBookings(records, date, id) {
  return records.filter(a => a.id !== id && a.date === date && a.status !== 'cancelled');
}

function save(candidate, openSms = false, link = null) {
  const commit = () => persistAppointment(candidate, openSms, link);
  if ((editor.open || candidate.status === 'scheduled') &&
      (candidate.start < opening || candidate.start + candidate.duration > closing)) {
    return ask('Ραντεβού εκτός ωραρίου',
      'Το ραντεβού βρίσκεται εκτός του κανονικού ωραρίου λειτουργίας. Θέλετε να συνεχίσετε;',
      'Συνέχεια', commit, true);
  }
  return commit();
}

async function persistAppointment(candidate, openSms, link) {
  if (saving) return;
  saving = true;
  const modal = editor.open ? editor : details;
  modal.inert = true;
  let conflict;
  let data;
  try {
    candidate.id = current?.id ?? crypto.randomUUID();
    // Ο έλεγχος και η εγγραφή μοιράζονται την ίδια συναλλαγή, ακόμη και με δεύτερη καρτέλα.
    data = await snapshot((rows, stores) => {
      if (candidate.status !== 'cancelled') {
        conflict = otherBookings(rows.appointments, candidate.date, candidate.id)
          .find(a => overlaps(a, candidate.start, candidate.duration));
      }
      if (conflict) {
        if (current) originalIndex(rows.appointments, current);
        return false;
      }
      if (link) saveLink(rows, stores, candidate, link);
      writeRow(rows, stores, 'appointments', candidate, current);
    });
  } catch (error) {
    saveError.querySelector('p').textContent = error instanceof RecordConflict ? conflictMessage : defaultSaveError;
    saveError.showModal();
    return;
  } finally {
    modal.inert = false;
    saving = false;
  }
  applySnapshot(data);
  if (conflict) {
    render();
    if (editor.open) {
      updateSchedule(true);
      finish.scrollIntoView({block: 'center'});
    } else {
      const notice = document.querySelector('#restoreConflict');
      notice.textContent = 'Η ώρα συμπίπτει με το ραντεβού ' + interval(conflict) + ' · ' + conflict.pet + '. Άλλαξε πρώτα την ώρα.';
      notice.scrollIntoView({block: 'nearest'});
    }
    return;
  }
  editor.close();
  details.close();
  selected = new Date(candidate.date + 'T00:00:00Z');
  render();
  if (openSms) {
    updateContact(candidate, candidate.date.split('-').reverse().join('/'));
    details.querySelector('#confirmSms').click();
  }
  autoBackup();
}

function values() {
  const result = Object.fromEntries([...new FormData(booking)].map(([key, value]) =>
    [key, key === 'customer' || key === 'pet' ? value : value.trim()]));
  // An older free-text service remains unchanged until a radio is selected.
  if (!result.service && current) result.service = current.service;
  return result;
}

const originalService = document.querySelector('#originalService');
function showOriginalService() {
  const original = current?.service && !fields.service.value;
  originalService.hidden = !original;
  originalService.textContent = original ? 'Τρέχουσα υπηρεσία · ' + current.service : '';
}

const opening = 8 * 60;
const closing = 22 * 60;
const dayEnd = 24 * 60;
const maxDuration = Number(fields.duration.max);
const slots = document.querySelector('#slots');
const finish = document.querySelector('#finish');
const durations = document.querySelectorAll('#durations button');

function validDuration(duration) {
  return Number.isInteger(duration) && duration > 0 && duration <= maxDuration;
}

function fitsDay(start, duration) {
  return Number.isInteger(start) && start >= 0 && validDuration(duration) && start + duration <= dayEnd;
}

function readStart() {
  const match = fields.start.value.match(/^(\d{2}):?([0-5]\d)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

function showSlotInfo(start, duration, conflicts) {
  const popup = document.querySelector('#slotInfo');
  const reasons = document.querySelector('#slotReasons');
  document.querySelector('#slotTitle').textContent = clockTime(start) + ' · Μη διαθέσιμη';
  reasons.replaceChildren();
  if (!validDuration(duration)) {
    appendText(reasons, 'p', 'Δώσε διάρκεια από 1 λεπτό έως 14 ώρες.');
  } else if (!fitsDay(start, duration)) {
    appendText(reasons, 'p', 'Το ραντεβού πρέπει να τελειώνει έως τις 24:00 της ίδιας ημέρας.');
  }
  for (const a of conflicts) {
    const item = document.createElement('section');
    appendText(item, 'strong', interval(a));
    for (const [label, value] of [['Πελάτης', a.customer], ['Κατοικίδιο', a.pet],
      ['Υπηρεσία', a.service], ['Τηλέφωνο', a.phone]]) {
      if (value) appendText(item, 'div', label + ': ' + value);
    }
    reasons.append(item);
  }
  popup.showModal();
  popup.firstElementChild.scrollTop = 0;
}

function updateSchedule(keepStart = false) {
  const start = readStart();
  const duration = fields.duration.valueAsNumber;
  const valid = validDuration(duration);
  const busy = otherBookings(appointments, fields.date.value, current?.id).sort((a,b) => a.start - b.start);
  const existing = document.querySelector('#existing');
  existing.replaceChildren();
  appendText(existing, 'strong', busy.length ? 'Υπάρχοντα ραντεβού' : 'Δεν υπάρχουν άλλα ραντεβού');
  for (const a of busy) appendText(existing, 'div', interval(a) + ' · ' + a.pet + ' · ' + a.service);

  const conflict = busy.find(a => overlaps(a, start, duration));
  const rejected = valid && Number.isInteger(start) && (!fitsDay(start, duration) || conflict);
  if (rejected && !keepStart) fields.start.value = '';
  const pending = fields.duration.value === '' && !fields.duration.validity.badInput;
  finish.classList.toggle('danger', (!pending && !valid) || Boolean(rejected));
  if (pending) finish.textContent = 'Επίλεξε ή συμπλήρωσε διάρκεια';
  else if (!valid) finish.textContent = 'Δώσε διάρκεια από 1 λεπτό έως 14 ώρες.';
  else if (rejected) finish.textContent = conflict
    ? 'Σύγκρουση με ' + interval(conflict) + ' · ' + conflict.pet + '. Διάλεξε άλλη ώρα.'
    : 'Διάλεξε ώρα ώστε το ραντεβού να τελειώνει έως τις 24:00 της ίδιας ημέρας.';
  else if (!Number.isInteger(start)) finish.textContent = 'Επίλεξε ώρα έναρξης';
  else finish.textContent = interval({start, duration}) + '  ·  ' + durationLabel(duration);

  durations.forEach(button => button.setAttribute('aria-pressed', String(Number(button.value) === duration)));
  for (const button of slots.children) {
    const t = Number(button.value);
    // Until a duration is entered, only check whether the start itself is free.
    const span = pending ? 1 : duration;
    const conflicts = busy.filter(a => overlaps(a, t, span));
    const unavailable = !fitsDay(t, span) || conflicts.length > 0;
    const end = t + duration;
    button.classList.toggle('struck', unavailable || (valid && (end < opening || end > closing)));
    if (unavailable) {
      button.removeAttribute('aria-pressed');
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-label', clockTime(t) + ' · Μη διαθέσιμη, προβολή αιτίας');
      button.onclick = () => showSlotInfo(t, span, conflicts);
    } else {
      button.removeAttribute('aria-haspopup');
      button.removeAttribute('aria-label');
      button.setAttribute('aria-pressed', String(t === start));
      button.onclick = () => setScheduleField(fields.start, clockTime(t));
    }
  }
}

function setScheduleField(field, value) {
  field.value = value;
  field.dispatchEvent(new Event('input', {bubbles: true}));
}

for (const button of durations) {
  button.onclick = () => setScheduleField(fields.duration, button.value);
}
const allHours = document.querySelector('#allHours');
for (let t = 0; t < dayEnd; t += 30) {
  const button = document.createElement('button');
  button.type = 'button';
  button.value = t;
  button.textContent = clockTime(t);
  slots.append(button);
}

function expandHours(expanded) {
  allHours.setAttribute('aria-expanded', String(expanded));
  allHours.textContent = expanded ? 'Μόνο 08:00–22:00' : 'Όλες οι ώρες';
  for (const button of slots.children) {
    const time = Number(button.value);
    button.hidden = !expanded && (time < opening || time >= closing);
  }
}
allHours.onclick = () => expandHours(allHours.getAttribute('aria-expanded') !== 'true');

fields.start.onfocus = () => fields.start.select();
fields.start.onchange = () => {
  if (Number.isInteger(readStart())) fields.start.value = clockTime(readStart());
};

function openEditor(a, freeStart, customer, pet) {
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
  if (!a) {
    const preferred = freeStart ?? 9 * 60;
    if (!otherBookings(appointments, fields.date.value).some(item => overlaps(item, preferred, 1))) {
      fields.start.value = clockTime(preferred);
    }
  }
  showOriginalService();
  const start = readStart();
  expandHours(start < opening || start >= closing);
  chooseDate(new Date(fields.date.value));
  saveSms.hidden = Boolean(a);
  saveSms.disabled = true;
  initLink(a, customer, pet);
  protectChanges(editor, bookingState, () => saving, discard =>
    ask('Απόρριψη αλλαγών;', 'Οι αλλαγές στη φόρμα θα χαθούν.', 'Απόρριψη', discard));
  editor.showModal();
  booking.scrollTop = 0;
  editor.querySelector('.close').focus();
}

function invalid(field, message) {
  errorText.textContent = message;
  field.setAttribute('aria-invalid', 'true');
  (field.closest('#services') || field).after(errorText);
  field.focus();
  field.scrollIntoView({block: 'center'});
}

booking.oninput = event => {
  if (event.target.name === 'service') showOriginalService();
  saveSms.disabled = Boolean(current) || !contactNumber(fields.phone.value);
  booking.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  errorText.textContent = '';
  if (event.target === fields.start && /^\d{4}$/.test(fields.start.value)) {
    fields.start.value = fields.start.value.slice(0, 2) + ':' + fields.start.value.slice(2);
  }
  if (event.target === fields.start || event.target === fields.duration) updateSchedule();
};

booking.onsubmit = event => {
  event.preventDefault();
  if (saving || !editor.open) return;
  const a = values();
  const openSms = event.submitter === saveSms;
  if (openSms && (current || !contactNumber(a.phone))) return;
  for (const field of booking.querySelectorAll('[required]')) {
    if (!a[field.name]?.trim() || !field.validity.valid) {
      return invalid(field, 'Συμπλήρωσε σωστά το πεδίο «' + field.labels[0].firstChild.textContent + '».');
    }
  }
  if (!a.service) return invalid(fields.service[0], 'Επίλεξε υπηρεσία.');
  a.start = readStart();
  a.duration = Number(a.duration);
  if (!fitsDay(a.start, a.duration)) return invalid(fields.start, 'Δώσε έγκυρη ώρα σε μορφή ΩΩ:ΛΛ με λήξη έως τις 24:00 της ίδιας ημέρας.');
  if (a.price && !/^\d+([.,]\d{1,2})?$/.test(a.price)) {
    return invalid(fields.price, 'Δώσε μη αρνητική τιμή με έως δύο δεκαδικά ψηφία.');
  }
  a.price = a.price ? Math.round(Number(a.price.replace(',', '.')) * 100) : null;
  a.status = current?.status ?? 'scheduled';
  submitLinked(a, openSms);
};

details.oncancel = event => {
  if (saving) event.preventDefault();
};

for (const button of document.querySelectorAll('.close')) {
  button.onclick = () => {
    const modal = button.closest('dialog');
    if (modal === editor || modal.id === 'recordEditor' || modal.id === 'draftPetEditor') modal.requestClose();
    else modal.close();
  };
}
document.querySelector('#create').onclick = () => openEditor(null);
document.querySelector('#edit').onclick = () => openEditor(current);
document.querySelector('#complete').onclick = () => save({...current, status: 'completed'});
document.querySelector('#restore').onclick = () => save({...current, status: 'scheduled'});
document.querySelector('#cancel').onclick = () => ask('Ακύρωση ραντεβού;',
  current.pet + ' · ' + interval(current), 'Ναι, ακύρωση', () => save({...current, status: 'cancelled'}));
