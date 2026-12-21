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

function validRecords(records) {
  if (!Array.isArray(records)) return false;
  const ids = new Set();
  const text = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
  return records.every(a => {
    if (!a || typeof a !== 'object' || Object.keys(a).length !== 11 ||
        typeof a.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a.id) ||
        ids.has(a.id)) return false;
    ids.add(a.id);
    return validDate(a.date) && Number.isInteger(a.start) && a.start >= 0 &&
      Number.isInteger(a.duration) && a.duration > 0 && a.start + a.duration <= 1440 &&
      text(a.customer, 100) && text(a.pet, 80) && text(a.service, 120) &&
      text(a.phone, 30) && /^\+?\d{7,15}$/.test(a.phone.replace(/[\s()-]/g, '')) &&
      (a.price === null || (Number.isSafeInteger(a.price) && a.price >= 0 && a.price <= 99999999999900)) &&
      typeof a.notes === 'string' && a.notes.length <= 1500 &&
      ['scheduled', 'completed', 'cancelled'].includes(a.status);
  });
}

async function readBackup(file) {
  if (!file.size || file.size > maxBytes) throw new Error('size');
  const backup = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()));
  if (backup?.format !== 'TheGroomRoom' || backup.schemaVersion !== schemaVersion || !Number.isSafeInteger(backup.exportedAt) ||
      backup.exportedAt <= 0 || !Number.isFinite(+new Date(backup.exportedAt)) ||
      !validRecords(backup.records)) throw new Error('schema');
  return backup;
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

  const records = await transact(database, 'readonly', store => store.getAll());
  if (automatic && !records.length) return;
  if (!validRecords(records)) throw new Error('records');
  // Η getAll επιστρέφει σταθερή σειρά κλειδιών. Η ώρα εξαγωγής δεν συμμετέχει.
  const bytes = new TextEncoder().encode(JSON.stringify(records));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
  if (previous?.fingerprint === fingerprint) return;

  const payload = {format: 'TheGroomRoom', schemaVersion, exportedAt: now, records};
  const file = new Blob([JSON.stringify(payload)], {type: 'application/json'});
  if (file.size > maxBytes) throw new Error('size');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'TheGroomRoom-' + day + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  // Ο browser δεν επιστρέφει αποτέλεσμα αποθήκευσης.
  localStorage.setItem(exportKey, JSON.stringify({day, fingerprint}));
  if (!automatic) report('Ζητήθηκε λήψη για ' + records.length + ' ραντεβού. Έλεγξε τις Λήψεις.');
}

async function replaceAll(records) {
  // Η εκκαθάριση και όλες οι προσθήκες πρέπει να ολοκληρωθούν μαζί.
  await transact(database, 'readwrite', store => {
    try {
      const clear = store.clear();
      for (const record of records) store.add(record);
      return clear;
    } catch (error) {
      store.transaction.abort();
      throw error;
    }
  });
  appointments = records;
  current = null;
  render();
  autoBackup();
  backupFile.value = '';
  report('Η επαναφορά ολοκληρώθηκε. Ραντεβού: ' + records.length + '.');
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
  const count = await transact(database, 'readonly', store => store.count());
  report('');
  ask('Αντικατάσταση όλων;', 'Αντίγραφο: ' + localStamp(backup.exportedAt) +
    '\nΤα υπάρχοντα ραντεβού (' + count + ') θα αντικατασταθούν από ' + backup.records.length +
    ' ραντεβού. Δεν υπάρχει αναίρεση. Αν χρειάζεσαι αντίγραφο των τωρινών στοιχείων, επίλεξε Επιστροφή.',
    'Αντικατάσταση όλων', () => perform(() => replaceAll(backup.records), 'Η επαναφορά απέτυχε. Τα προηγούμενα ραντεβού διατηρήθηκαν.'));
}

async function perform(action, errorMessage) {
  if (controls.disabled) return;
  controls.disabled = true;
  settings.querySelector('.close').disabled = true;
  report('Παρακαλώ περίμενε…');
  try { await action(); }
  catch { report(errorMessage, true); }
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
  settings.scrollTop = 0;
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
