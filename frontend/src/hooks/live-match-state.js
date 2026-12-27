export function calculateRunRate(totalRuns, legalBalls) {
  return legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

export function rebuildInningsRows(inningsRows, balls) {
  return inningsRows.map((row) => {
    const persisted = balls.filter((ball) => ball.inningsId === row.inningsId);
    const totalRuns = persisted.reduce((total, ball) => total + ball.totalRuns, 0);
    const legalBalls = persisted.filter((ball) => ball.isLegal).length;
    const latestBall = persisted.at(-1);
    return {
      ...row,
      totalRuns,
      wickets: persisted.filter((ball) => ball.isWicket).length,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      runRate: calculateRunRate(totalRuns, legalBalls),
      latestBall: latestBall ? { id: latestBall.id, seq: latestBall.seq, batter: latestBall.batter, bowler: latestBall.bowler } : null,
    };
  });
}

export function formatRunRate(runRate) {
  const value = Number(runRate);
  return Number.isFinite(value) && value >= 0 ? value.toFixed(2) : '0.00';
}

export function applyBallEvent(data, ball) {
  if (data.balls.some((existing) => existing.seq === ball.seq)) return { data, refreshScoreboard: false };
  const balls = [...data.balls, ball].sort((left, right) => left.seq - right.seq);
  const existingInnings = data.innings.find((inning) => inning.inningsId === ball.inningsId);
  if (!existingInnings) return { data: { ...data, balls }, refreshScoreboard: true };

  const totalRuns = existingInnings.totalRuns + ball.totalRuns;
  const legalBalls = existingInnings.legalBalls + Number(ball.isLegal);
  const innings = data.innings.map((inning) => inning.inningsId !== ball.inningsId ? inning : {
    ...inning,
    totalRuns,
    wickets: inning.wickets + Number(ball.isWicket),
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: calculateRunRate(totalRuns, legalBalls),
    status: ball.inningsStatus ?? inning.status,
    latestBall: { id: ball.id, seq: ball.seq, batter: ball.batter, bowler: ball.bowler },
  });
  return {
    data: { ...data, balls, innings },
    refreshScoreboard: ball.inningsStatus === 'COMPLETED',
  };
}
