const settings = document.querySelector('#settings');
const controls = document.querySelector('#backupControls');
const passphrase = document.querySelector('#passphrase');
const repeatPass = document.querySelector('#repeatPass');
const backupFile = document.querySelector('#backupFile');
const backupResult = document.querySelector('#backupResult');
const exportKey = 'TheGroomRoom.lastExport';
const encoder = new TextEncoder();
const signature = encoder.encode('TGR1');
const maxBytes = 32 * 1024 * 1024;

function localStamp(time) {
  return new Date(time).toLocaleString('el-GR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Athens'
  });
}

function updateReminder() {
  let last = 0;
  try { last = Number(localStorage.getItem(exportKey)); } catch { /* Η ημερομηνία είναι προαιρετική. */ }
  if (!Number.isFinite(+new Date(last))) last = 0;
  const due = !last || Date.now() - last >= 7 * 86400000;
  document.querySelector('#lastExport').textContent = 'Τελευταία εξαγωγή: ' +
    (last ? localStamp(last) : 'Καμία σε αυτή τη συσκευή');
  const reminder = document.querySelector('#reminder');
  reminder.hidden = !due || !appointments.length;
  reminder.textContent = last ? 'Πέρασαν 7 ημέρες ή περισσότερες. Δημιούργησε νέο αντίγραφο στις Ρυθμίσεις.' :
    'Δημιούργησε το πρώτο αντίγραφο ασφαλείας στις Ρυθμίσεις.';
  document.querySelector('#backupHint').hidden = reminder.hidden;
}

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password),
    'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt},
    material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']
  );
}

async function encryptedFile(records, password, exportedAt) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({schemaVersion, exportedAt, records}));
  const key = await deriveKey(password, salt);
  const bytes = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: signature}, key, payload);
  return new Blob([signature, salt, iv, bytes], {type: 'application/octet-stream'});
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

async function readBackup(file, password) {
  if (file.size <= 48 || file.size > maxBytes) throw new Error('size');
  const data = new Uint8Array(await file.arrayBuffer());
  if (!signature.every((byte, i) => data[i] === byte)) throw new Error('format');
  const key = await deriveKey(password, data.slice(4, 20));
  const plain = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: data.slice(20, 32), additionalData: signature
  }, key, data.subarray(32));
  const backup = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(plain));
  if (backup.schemaVersion !== schemaVersion || !Number.isSafeInteger(backup.exportedAt) ||
      backup.exportedAt <= 0 || !Number.isFinite(+new Date(backup.exportedAt)) ||
      !validRecords(backup.records)) throw new Error('schema');
  return backup;
}

function report(message, failed = false) {
  backupResult.classList.toggle('failure', failed);
  backupResult.textContent = message;
  if (message) backupResult.scrollIntoView({block: 'nearest'});
}

function clearPasswords() {
  passphrase.value = '';
  repeatPass.value = '';
}

async function exportAll() {
  const password = passphrase.value;
  if (password.trim().length < 12) return report('Διάλεξε κωδικό με τουλάχιστον 12 χαρακτήρες.', true);
  if (password !== repeatPass.value) return report('Οι δύο κωδικοί δεν ταιριάζουν.', true);
  const records = await transact(database, 'readonly', store => store.getAll());
  if (!validRecords(records)) return report('Υπάρχουν μη έγκυρες εγγραφές. Η εξαγωγή διακόπηκε.', true);
  const now = Date.now();
  const file = await encryptedFile(records, password, now);
  if (file.size > maxBytes) return report('Το αντίγραφο υπερβαίνει το όριο των 32 MiB.', true);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'TheGroomRoom-' + athens.format(new Date(now)) + '.backup';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  clearPasswords();
  let note = '';
  try { localStorage.setItem(exportKey, String(now)); }
  catch { note = ' Δεν αποθηκεύτηκε η ημερομηνία εξαγωγής.'; }
  updateReminder();
  report('Ξεκίνησε η λήψη για ' + records.length + ' ραντεβού. Έλεγξε το αρχείο στις λήψεις.' + note);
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
  backupFile.value = '';
  report('Η επαναφορά ολοκληρώθηκε. Ραντεβού: ' + records.length + '.');
}

async function previewRestore() {
  const file = backupFile.files[0];
  if (!file || !passphrase.value) return report('Επίλεξε αρχείο και συμπλήρωσε τον κωδικό του.', true);
  let backup;
  try {
    backup = await readBackup(file, passphrase.value);
  } catch {
    return report('Έλεγξε τον κωδικό. Το αρχείο μπορεί να είναι κατεστραμμένο ή ασύμβατο. Δεν άλλαξε κανένα ραντεβού.', true);
  }
  clearPasswords();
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
  clearPasswords();
  backupFile.value = '';
  report('');
};
document.querySelector('#settingsButton').onclick = () => {
  updateReminder();
  settings.showModal();
  settings.scrollTop = 0;
};
document.querySelector('#exportAll').onclick = () => perform(exportAll, 'Η εξαγωγή απέτυχε. Δοκίμασε ξανά.');
document.querySelector('#restoreAll').onclick = () => perform(previewRestore, 'Η ανάγνωση απέτυχε. Δοκίμασε ξανά.');
setInterval(updateReminder, 60000);
updateReminder();
