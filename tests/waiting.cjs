module.exports = async function waitForWaitingWorker(page) {
  // Resolve ready once so waitForFunction polls a boolean, never a Promise.
  const registration = await page.evaluateHandle(() => navigator.serviceWorker.ready);
  try {
    await page.waitForFunction(reg => reg.waiting?.state === 'installed', registration, {timeout: 15000});
  } finally {
    await registration.dispose();
  }
};
