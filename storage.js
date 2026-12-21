const schemaVersion = 1;

function openCalendar() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('TheGroomRoom', schemaVersion);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('appointments', {keyPath: 'id'});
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

function transact(db, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('appointments', mode);
    transaction.onabort = () => reject(transaction.error);
    const request = operation(transaction.objectStore('appointments'));
    transaction.oncomplete = () => resolve(request.result);
  });
}
