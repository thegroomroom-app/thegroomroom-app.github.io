const settings = document.querySelector('#settings');
const controls = document.querySelector('#backupControls');
const backupFile = document.querySelector('#backupFile');
const backupResult = document.querySelector('#backupResult');
const exportKey = 'TheGroomRoom.jsonAttempt';
const maxBytes = 32 * 1024 * 1024;

function localStamp(time) {
  return new Date(time).toLocaleString('el-GR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Athens'
  });
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && dayKey(date) === value;
}

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const text = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;

function validSnapshot({appointments: records, customers, pets}, legacy = false) {
  if (![records, customers, pets].every(Array.isArray)) return false;
  const owners = new Set();
  const links = new Map();
  for (const c of customers) {
    if (!c || Object.keys(c).length !== 4 || !uuid(c.id) || owners.has(c.id) ||
        !text(c.name, 100) || typeof c.phone !== 'string' || c.phone.length > 30 ||
        typeof c.notes !== 'string') return false;
    owners.add(c.id);
  }
  for (const p of pets) {
    if (!p || Object.keys(p).length !== 7 || !uuid(p.id) || links.has(p.id) ||
        !owners.has(p.customerId) || !text(p.name, 80) ||
        !['breed','grooming','behavior','needs'].every(k => typeof p[k] === 'string')) return false;
    links.set(p.id, p.customerId);
  }
  const ids = new Set();
  return records.every(a => {
    if (!a || !uuid(a.id) || ids.has(a.id)) return false;
    const linked = Object.hasOwn(a, 'customerId') || Object.hasOwn(a, 'petId');
    if (Object.keys(a).length !== (linked ? 13 : 11)) return false;
    if (linked && (legacy || !owners.has(a.customerId) || links.get(a.petId) !== a.customerId)) return false;
    ids.add(a.id);
    return validDate(a.date) && Number.isInteger(a.start) && a.start >= 0 &&
      Number.isInteger(a.duration) && a.duration > 0 && a.start + a.duration <= 1440 &&
      text(a.customer, 100) && text(a.pet, 80) && text(a.service, 120) &&
      typeof a.phone === 'string' && a.phone.length <= 30 &&
      (a.price === null || (Number.isSafeInteger(a.price) && a.price >= 0 && a.price <= 99999999999900)) &&
      typeof a.notes === 'string' && a.notes.length <= 1500 &&
      ['scheduled', 'completed', 'cancelled'].includes(a.status);
  });
}

async function readBackup(file) {
  if (!file.size || file.size > maxBytes) throw new Error('size');
  const backup = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()));
  if (backup?.format !== 'TheGroomRoom' || ![1, schemaVersion].includes(backup.schemaVersion) ||
      !Number.isSafeInteger(backup.exportedAt) || backup.exportedAt <= 0 ||
      !Number.isFinite(+new Date(backup.exportedAt))) throw new Error('schema');
  const legacy = backup.schemaVersion === 1;
  if (legacy && ('customers' in backup || 'pets' in backup)) throw new Error('schema');
  const data = {appointments: backup.records, customers: legacy ? [] : backup.customers,
    pets: legacy ? [] : backup.pets};
  if (!validSnapshot(data, legacy)) throw new Error('records');
  return {data, exportedAt: backup.exportedAt, legacy};
}

function report(message, failed = false) {
  backupResult.classList.toggle('failure', failed);
  backupResult.textContent = message;
  if (message) backupResult.scrollIntoView({block: 'nearest'});
}

function requestBackup(automatic = false) {
  // Το κλείδωμα αποτρέπει ταυτόχρονες λήψεις από δύο καρτέλες.
  const attempt = () => exportAll(automatic);
  return navigator.locks ? navigator.locks.request(exportKey, attempt) : attempt();
}

function autoBackup() {
  if (!database || document.hidden || !document.querySelector('#loadStatus').hidden) return;
  requestBackup(true).catch(() => {
    backupResult.classList.add('failure');
    backupResult.textContent = 'Δεν έγινε αυτόματη εξαγωγή. Δοκίμασε χειροκίνητα.';
  });
}

async function exportAll(automatic) {
  const now = Date.now();
  const day = athens.format(new Date(now));
  const previous = automatic ? JSON.parse(localStorage.getItem(exportKey)) : null;
  if (previous?.day === day) return;

  const data = await snapshot();
  const {appointments: records, customers, pets} = data;
  if (automatic && !records.length && !customers.length) return;
  if (!validSnapshot(data)) throw new Error('records');
  // Η getAll επιστρέφει σταθερή σειρά κλειδιών. Η ώρα εξαγωγής δεν συμμετέχει.
  const bytes = new TextEncoder().encode(JSON.stringify(customers.length ? [records, customers, pets] : records));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
  if (previous?.fingerprint === fingerprint) return;

  const payload = {format: 'TheGroomRoom', schemaVersion, exportedAt: now, records, customers, pets};
  const file = new Blob([JSON.stringify(payload)], {type: 'application/json'});
  if (file.size > maxBytes) throw new Error('size');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'TheGroomRoom-' + day + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  // Ο browser δεν επιστρέφει αποτέλεσμα αποθήκευσης.
  localStorage.setItem(exportKey, JSON.stringify({day, fingerprint}));
  if (!automatic) report('Ζητήθηκε λήψη για ' + totals(data) + '. Έλεγξε τις Λήψεις.');
}

function totals(data) {
  return data.appointments.length + ' ραντεβού, ' + data.customers.length + ' πελάτες, ' + data.pets.length + ' κατοικίδια';
}

async function replaceAll(data, before) {
  // Η εκκαθάριση και όλες οι προσθήκες πρέπει να ολοκληρωθούν μαζί.
  await snapshot((rows, stores) => {
    if (collections.some(name => JSON.stringify(rows[name]) !== JSON.stringify(before[name]))) {
      throw new RecordConflict();
    }
    for (const name of collections) {
      stores[name].clear();
      for (const record of data[name]) stores[name].add(record);
    }
  });
  profileId = null;
  directoryQuery.value = '';
  applySnapshot(data);
  current = null;
  render();
  autoBackup();
  backupFile.value = '';
  report('Η επαναφορά ολοκληρώθηκε. ' + totals(data) + '.');
}

async function previewRestore() {
  const file = backupFile.files[0];
  if (!file) return;
  backupFile.value = '';
  let backup;
  try {
    backup = await readBackup(file);
  } catch {
    return report('Μη έγκυρο ή ασύμβατο αντίγραφο. Επίλεξε αρχείο JSON του The Groom Room. Δεν άλλαξε κανένα ραντεβού.', true);
  }
  const before = await snapshot();
  report('');
  ask('Αντικατάσταση όλων;', 'Αντίγραφο: ' + localStamp(backup.exportedAt) +
    '\nΤώρα: ' + totals(before) + '\nΜετά: ' + totals(backup.data) +
    (backup.legacy ? '\nΠαλαιό JSON χωρίς πελατολόγιο. Θα αφαιρεθούν όλες οι υπάρχουσες καρτέλες.' : '') +
    '\nΔεν υπάρχει αναίρεση. Για να κρατήσεις πρώτα αντίγραφο, επίλεξε Επιστροφή.',
    'Αντικατάσταση όλων', () => perform(() => replaceAll(backup.data, before), 'Η επαναφορά απέτυχε. Τα προηγούμενα δεδομένα διατηρήθηκαν.'));
}

async function perform(action, errorMessage) {
  if (controls.disabled) return;
  controls.disabled = true;
  settings.querySelector('.close').disabled = true;
  report('Παρακαλώ περίμενε…');
  try { await action(); }
  catch (error) {
    report(error instanceof RecordConflict ?
      'Τα δεδομένα άλλαξαν σε άλλη καρτέλα. Δεν έγινε επαναφορά. Επίλεξε ξανά το αντίγραφο και έλεγξε τα νέα πλήθη.' : errorMessage, true);
  }
  finally {
    controls.disabled = false;
    settings.querySelector('.close').disabled = false;
  }
}

settings.oncancel = event => {
  if (controls.disabled) event.preventDefault();
};
settings.onclose = () => {
  backupFile.value = '';
  report('');
};
document.querySelector('#settingsButton').onclick = () => {
  settings.showModal();
  settings.firstElementChild.scrollTop = 0;
};
document.querySelector('#exportAll').onclick = () => perform(requestBackup, 'Έλεγξε τις Λήψεις. Αν λείπει το αρχείο, δοκίμασε ξανά.');
backupFile.onchange = () => perform(previewRestore, 'Η ανάγνωση απέτυχε. Δοκίμασε ξανά.');
document.addEventListener('visibilitychange', autoBackup);
let activeDay = athens.format(new Date());
document.addEventListener('click', event => {
  const day = athens.format(new Date());
  if (day !== activeDay) {
    activeDay = day;
    if (!settings.open && !editor.open && !details.open && !confirmation.open && event.target.id !== 'exportAll') autoBackup();
  }
});
