module.exports = async function waitForActivation(context, fresh, other, url) {
  // Observe from the blank tab so closing the last client cannot discard the listener.
  const session = await context.newCDPSession(fresh);
  const activated = Promise.withResolvers();
  let waitingId;
  session.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    for (const worker of versions) {
      if (worker.scriptURL !== url + 'sw.js') continue;
      if (worker.status === 'installed') waitingId ??= worker.versionId;
      if (worker.versionId === waitingId && worker.status === 'activated') activated.resolve();
    }
  });
  const timeout = setTimeout(() => activated.reject(
    new Error(`Waiting worker ${waitingId ?? 'unknown'} did not activate within 15s`)
  ), 15000);
  try {
    await session.send('ServiceWorker.enable');
    await other.close();
    await activated.promise;
  } finally {
    clearTimeout(timeout);
    await session.detach();
  }
};
