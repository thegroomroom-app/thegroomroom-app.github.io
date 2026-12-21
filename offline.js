(() => {
  const notice = document.querySelector('#offline');
  const showConnection = () => { notice.hidden = navigator.onLine; };
  showConnection();
  window.addEventListener('offline', showConnection);
  window.addEventListener('online', showConnection);
  window.addEventListener('pageshow', showConnection);

  if (!('serviceWorker' in navigator)) return;
  async function checkVersion() {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'});
      if (registration.active && !registration.installing) await registration.update();
    } catch (error) {
      if (navigator.onLine) console.warn('Αποτυχία ελέγχου έκδοσης', error);
    }
  }
  checkVersion();
  window.addEventListener('online', checkVersion);
})();
