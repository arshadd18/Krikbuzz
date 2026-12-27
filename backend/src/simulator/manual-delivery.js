let persistNextDemoDelivery;

export function registerDemoDeliveryPersistence(persistNextDelivery) {
  if (typeof persistNextDelivery !== 'function') throw new TypeError('persistNextDelivery must be a function');
  persistNextDemoDelivery = persistNextDelivery;
}

export function persistManualDemoDelivery() {
  if (!persistNextDemoDelivery) {
    const error = new Error('The demo simulator is not ready');
    error.status = 503;
    throw error;
  }
  return persistNextDemoDelivery();
}
