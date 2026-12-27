export function createSimulator({
  persistNextDelivery,
  intervalMs = 3000,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  logger = console,
}) {
  if (typeof persistNextDelivery !== 'function') throw new TypeError('persistNextDelivery must be a function');
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new RangeError('intervalMs must be positive');
  if (typeof setIntervalFn !== 'function' || typeof clearIntervalFn !== 'function') throw new TypeError('Timer functions must be functions');
  if (!logger || typeof logger.error !== 'function') throw new TypeError('logger must provide an error function');

  let intervalHandle = null;
  let running = false;
  let tickInProgress = null;

  async function tick() {
    if (!running || tickInProgress) return;
    tickInProgress = (async () => {
      try {
        await persistNextDelivery();
      } catch (error) {
        logger.error('Simulator delivery failed', error);
      } finally {
        tickInProgress = null;
      }
    })();
    await tickInProgress;
  }

  return {
    start() {
      if (running) return false;
      running = true;
      intervalHandle = setIntervalFn(() => { void tick(); }, intervalMs);
      return true;
    },
    async stop() {
      if (running) {
        running = false;
        clearIntervalFn(intervalHandle);
        intervalHandle = null;
      }
      if (tickInProgress) await tickInProgress;
    },
  };
}
