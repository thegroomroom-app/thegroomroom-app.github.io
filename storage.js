const schemaVersion = 2;
const collections = ['appointments', 'customers', 'pets'];
const changeKey = 'TheGroomRoom.changed';
let changes;
class RecordConflict extends Error {}
const conflictMessage = 'Η εγγραφή άλλαξε ή αφαιρέθηκε σε άλλη καρτέλα. Οι αλλαγές σου δεν αποθηκεύτηκαν. Έλεγξε τα στοιχεία σου και άνοιξε ξανά την εγγραφή.';

function watchChanges() {
  try {
    changes = new BroadcastChannel(changeKey);
    changes.onmessage = requestRefresh;
  } catch {
    // Storage events and foreground reads also work without BroadcastChannel.
  }
  window.addEventListener('storage', event => {
    if (event.key === changeKey) requestRefresh();
  });
  window.addEventListener('focus', requestRefresh);
  window.addEventListener('pageshow', event => {
    if (event.persisted) requestRefresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) requestRefresh();
  });
}

function announceChange() {
  try {
    if (changes) return changes.postMessage('changed');
  } catch { /* Fall back to an opaque storage event. */ }
  try {
    localStorage.setItem(changeKey, crypto.randomUUID());
  } catch { /* Storage may be disabled. Refresh on return instead. */ }
}

function openCalendar() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('TheGroomRoom', schemaVersion);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of collections) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, {keyPath: 'id'});
      }
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Η βάση χρησιμοποιείται σε άλλη καρτέλα.'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// Read one consistent snapshot. Apply synchronous changes before the transaction closes.
function snapshot(change) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(collections, change ? 'readwrite' : 'readonly');
    const stores = {};
    const data = {};
    let remaining = collections.length;
    let failure;
    tx.onabort = () => reject(failure || tx.error);
    let changed = false;
    tx.oncomplete = () => {
      if (changed) announceChange();
      resolve(data);
    };
    for (const name of collections) {
      stores[name] = tx.objectStore(name);
      const read = stores[name].getAll();
      read.onsuccess = () => {
        data[name] = read.result;
        if (--remaining || !change) return;
        try {
          // A rejected time slot completes without writing anything.
          changed = change(data, stores) !== false;
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
  });
}

function originalIndex(rows, original) {
  const index = rows.findIndex(item => item.id === original.id);
  if (JSON.stringify(rows[index]) !== JSON.stringify(original)) throw new RecordConflict();
  return index;
}

function writeRow(data, stores, name, row, original) {
  const rows = data[name];
  if (original) {
    const index = originalIndex(rows, original);
    stores[name].put(row);
    rows[index] = row;
  } else {
    stores[name].add(row);
    rows.push(row);
  }
}
