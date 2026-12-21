const schemaVersion = 2;
const collections = ['appointments', 'customers', 'pets'];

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
    tx.oncomplete = () => resolve(data);
    for (const name of collections) {
      stores[name] = tx.objectStore(name);
      const read = stores[name].getAll();
      read.onsuccess = () => {
        data[name] = read.result;
        if (--remaining || !change) return;
        try {
          change(data, stores);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
  });
}

function writeRow(data, stores, name, row, original) {
  const rows = data[name];
  if (original) {
    const index = rows.findIndex(item => item.id === original.id);
    if (JSON.stringify(rows[index]) !== JSON.stringify(original)) throw new Error('Stale record');
    stores[name].put(row);
    rows[index] = row;
  } else {
    stores[name].add(row);
    rows.push(row);
  }
}
