export async function startBackend({
  database,
  initializeDemo,
  createPersistence,
  makeSimulator,
  listen,
  exit = (code) => process.exit(code),
  logger = console,
}) {
  let simulator;
  let server;
  let shutdownPromise;
  let connected = false;

  try {
    await database.$connect();
    connected = true;
    await initializeDemo(database);
    const persistNextDelivery = createPersistence(database);
    simulator = makeSimulator({ persistNextDelivery, logger });
    simulator.start();
    server = await listen();
  } catch (error) {
    logger.error('Backend startup failed:', error);
    if (simulator) await simulator.stop();
    if (connected) await database.$disconnect();
    exit(1);
    throw error;
  }

  async function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      if (simulator) await simulator.stop();
      if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      if (connected) {
        connected = false;
        await database.$disconnect();
      }
    })();
    return shutdownPromise;
  }

  return { server, simulator, shutdown };
}
