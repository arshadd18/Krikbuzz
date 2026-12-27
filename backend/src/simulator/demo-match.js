export async function ensureDemoMatch(database) {
  await database.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      homeTeam: 'India',
      awayTeam: 'Australia',
      status: 'LIVE',
    },
  });

  return database.innings.upsert({
    where: { matchId_inningsNumber: { matchId: 'demo', inningsNumber: 1 } },
    update: {},
    create: {
      matchId: 'demo',
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      status: 'IN_PROGRESS',
    },
  });
}
