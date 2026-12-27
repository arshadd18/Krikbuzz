function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function createSimulationService(matchesService, { simulateNextDelivery } = {}) {
  if (!matchesService || typeof matchesService.findMatch !== 'function') throw new TypeError('matchesService must provide findMatch');
  if (typeof simulateNextDelivery !== 'function') throw new TypeError('simulateNextDelivery must be a function');

  return {
    async simulateMatch(matchId) {
      const match = await matchesService.findMatch(matchId);
      if (!match) throw httpError(404, 'Match not found');
      if (matchId !== 'demo') throw httpError(409, 'Manual simulation is only available for the demo match');
      return simulateNextDelivery();
    },
  };
}
