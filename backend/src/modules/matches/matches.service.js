export function createMatchesService(database) {
  return {
    listMatches() {
      return database.match.findMany({
        select: { id: true, homeTeam: true, awayTeam: true, venue: true, status: true, createdAt: true, updatedAt: true },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      });
    },
    findMatch(matchId) {
      return database.match.findUnique({ where: { id: matchId }, select: { id: true } });
    },
    async getScoreboard(matchId) {
      const match = await database.match.findUnique({
        where: { id: matchId },
        select: { id: true, homeTeam: true, awayTeam: true, venue: true, status: true },
      });
      if (!match) return null;

      const inningsRows = await database.innings.findMany({
        where: { matchId },
        orderBy: { inningsNumber: 'asc' },
        select: { id: true, inningsNumber: true, battingTeam: true, bowlingTeam: true, status: true },
      });
      const innings = await Promise.all(inningsRows.map(async (row) => {
        const [totals, wickets, legalBalls, latestBall] = await Promise.all([
          database.ball.aggregate({ where: { inningsId: row.id }, _sum: { totalRuns: true } }),
          database.ball.count({ where: { inningsId: row.id, isWicket: true } }),
          database.ball.count({ where: { inningsId: row.id, isLegal: true } }),
          database.ball.findFirst({
            where: { inningsId: row.id },
            orderBy: { seq: 'desc' },
            select: { id: true, seq: true, batter: true, bowler: true },
          }),
        ]);
        const totalRuns = totals._sum.totalRuns ?? 0;
        const runRate = legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2));
        return {
          inningsNumber: row.inningsNumber,
          inningsId: row.id,
          battingTeam: row.battingTeam,
          bowlingTeam: row.bowlingTeam,
          status: row.status,
          totalRuns,
          wickets,
          legalBalls,
          overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
          runRate,
          latestBall,
        };
      }));
      return { match, innings };
    },
    async listBallsAfter(matchId, since) {
      const balls = await database.ball.findMany({
        where: { matchId, seq: { gt: since } },
        orderBy: { seq: 'asc' },
        include: { innings: { select: { inningsNumber: true } } },
      });
      return balls.map(({ innings, ...ball }) => ({ ...ball, inningsNumber: innings.inningsNumber }));
    },
  };
}
