const BALL_FIELDS = {
  id: true,
  matchId: true,
  seq: true,
  overNumber: true,
  deliveryNumber: true,
  legalBallNumber: true,
  batter: true,
  bowler: true,
  batterRuns: true,
  wideRuns: true,
  noBallRuns: true,
  byeRuns: true,
  legByeRuns: true,
  penaltyRuns: true,
  totalRuns: true,
  isLegal: true,
  isWicket: true,
  wicketType: true,
  dismissedBatter: true,
  commentary: true,
  innings: { select: { inningsNumber: true, battingTeam: true, bowlingTeam: true } },
  match: { select: { homeTeam: true, awayTeam: true } },
};

const SAFE_DIAGNOSTIC_CODES = new Set([
  'AI_REQUEST_CANCELLED',
  'AI_INVALID_COMMENTARY',
  'AI_PROVIDER_EMPTY_CONTENT',
  'AI_PROVIDER_HTTP_ERROR',
  'AI_PROVIDER_INVALID_JSON',
  'AI_PROVIDER_NETWORK_ERROR',
  'AI_PROVIDER_TIMEOUT',
]);

function diagnosticReason(error, fallback) {
  return SAFE_DIAGNOSTIC_CODES.has(error?.code) ? error.code : fallback;
}

export function isHighSignalDelivery(ball, { boundaries = true, wickets = true, overCompletions = true } = {}) {
  return (wickets && ball.isWicket) || (boundaries && (ball.batterRuns === 4 || ball.batterRuns === 6)) ||
    (overCompletions && ball.isLegal && Number.isSafeInteger(ball.legalBallNumber) &&
      ball.legalBallNumber > 0 && ball.legalBallNumber % 6 === 0);
}

function fallbackCommentary(ball) {
  const extras = [
    ['wide', ball.wideRuns],
    ['no-ball', ball.noBallRuns],
    ['bye', ball.byeRuns],
    ['leg-bye', ball.legByeRuns],
    ['penalty', ball.penaltyRuns],
  ].filter(([, runs]) => runs > 0).map(([name, runs]) => `${name} ${runs}`);
  const runText = `${ball.totalRuns} team run${ball.totalRuns === 1 ? '' : 's'}`;
  const extraText = extras.length ? `, including ${extras.join(', ')}` : '';
  const wicketText = ball.isWicket
    ? `; wicket: ${ball.dismissedBatter || ball.batter}${ball.wicketType ? ` (${ball.wicketType})` : ''}`
    : '';
  return `Over ${ball.overNumber}, delivery ${ball.deliveryNumber}: ${ball.batter} to ${ball.bowler}: ${runText}${extraText}${wicketText}.`;
}

function oneLineCommentary(value, allowedLines) {
  if (typeof value !== 'string') {
    const error = new Error('AI provider returned invalid commentary');
    error.code = 'AI_INVALID_COMMENTARY';
    throw error;
  }
  const line = value.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, ' ').trim();
  if (!line || line.length > 240 || !allowedLines.includes(line)) {
    const error = new Error('AI provider returned invalid commentary');
    error.code = 'AI_INVALID_COMMENTARY';
    throw error;
  }
  return line;
}

function commentaryOptions(ball, facts) {
  const team = facts.battingTeam;
  const total = `${ball.totalRuns} team run${ball.totalRuns === 1 ? '' : 's'}`;
  const options = [];
  if (ball.isWicket) {
    const dismissal = `${ball.dismissedBatter} is out (${ball.wicketType})`;
    options.push(`${dismissal}; ${total} recorded.`);
    options.push(`Wicket for ${facts.bowlingTeam}: ${dismissal}; ${total} on the delivery.`);
  } else if (ball.wideRuns > 0) {
    const extras = `${ball.wideRuns} wide extra${ball.wideRuns === 1 ? '' : 's'}`;
    options.push(`A wide costs ${team} ${ball.wideRuns === 1 ? 'one extra' : `${ball.wideRuns} extras`} from ${ball.bowler}.`);
    options.push(`${ball.bowler} concedes ${extras} to ${team}; ${total} added.`);
  } else if (ball.noBallRuns > 0) {
    options.push(`No-ball from ${ball.bowler}: ${ball.noBallRuns} extra${ball.noBallRuns === 1 ? '' : 's'}, ${ball.batterRuns} batter run${ball.batterRuns === 1 ? '' : 's'}; ${total}.`);
    options.push(`${team} add ${total}; ${ball.noBallRuns} no-ball extra${ball.noBallRuns === 1 ? '' : 's'} and ${ball.batterRuns} batter run${ball.batterRuns === 1 ? '' : 's'}.`);
  } else if (ball.byeRuns > 0) {
    options.push(`${team} collect ${ball.byeRuns} bye run${ball.byeRuns === 1 ? '' : 's'}; ${total} recorded.`);
    options.push(`${ball.byeRuns} bye run${ball.byeRuns === 1 ? '' : 's'} for ${team}, with no batter runs.`);
  } else if (ball.legByeRuns > 0) {
    options.push(`${team} collect ${ball.legByeRuns} leg-bye run${ball.legByeRuns === 1 ? '' : 's'}; ${total} recorded.`);
    options.push(`${ball.legByeRuns} leg-bye run${ball.legByeRuns === 1 ? '' : 's'} for ${team}, with no batter runs.`);
  } else if (ball.batterRuns === 0) {
    options.push(`Dot ball from ${ball.bowler} to ${ball.batter}; no runs recorded.`);
    options.push(`${ball.batter} to ${ball.bowler}: no runs from the delivery.`);
  } else {
    options.push(`${ball.batter} adds ${ball.batterRuns} batter run${ball.batterRuns === 1 ? '' : 's'} off ${ball.bowler}; ${total} in all.`);
    options.push(`${ball.batterRuns} batter run${ball.batterRuns === 1 ? '' : 's'} for ${ball.batter}; ${total} for ${team}.`);
  }
  return options;
}

export function createCommentaryService(database, {
  provider = null,
  logger = console,
  shouldGenerateAi,
  samplingPolicy = {},
} = {}) {
  const generatingBallIds = new Set();
  const shouldSample = shouldGenerateAi ?? ((ball) => isHighSignalDelivery(ball, samplingPolicy));

  return {
    async generateAndSave(ballId) {
      if (generatingBallIds.has(ballId)) return null;
      generatingBallIds.add(ballId);
      try {
        const ball = await database.ball.findUnique({ where: { id: ballId }, select: BALL_FIELDS });
        if (!ball) throw new Error('Persisted ball was not found');
        if (ball.commentary?.trim()) return null;

        const facts = {
          seq: ball.seq,
          overNumber: ball.overNumber,
          deliveryNumber: ball.deliveryNumber,
          legalBallNumber: ball.legalBallNumber,
          batter: ball.batter,
          bowler: ball.bowler,
          batterRuns: ball.batterRuns,
          wideRuns: ball.wideRuns,
          noBallRuns: ball.noBallRuns,
          byeRuns: ball.byeRuns,
          legByeRuns: ball.legByeRuns,
          penaltyRuns: ball.penaltyRuns,
          totalRuns: ball.totalRuns,
          isLegal: ball.isLegal,
          isWicket: ball.isWicket,
          wicketType: ball.wicketType,
          dismissedBatter: ball.dismissedBatter,
          inningsNumber: ball.innings.inningsNumber,
          battingTeam: ball.innings.battingTeam,
          bowlingTeam: ball.innings.bowlingTeam,
          homeTeam: ball.match.homeTeam,
          awayTeam: ball.match.awayTeam,
        };

        let commentary;
        let source = 'rule-based-fallback';
        if (provider && shouldSample(ball)) {
          try {
            const allowedLines = commentaryOptions(ball, facts);
            commentary = oneLineCommentary(await provider.complete({
              feature: 'commentary',
              priority: 'background',
              systemPrompt: 'Choose the single most natural concise cricket commentary line from allowedLines. Return that line exactly, with no quotes or extra text. Do not add or change any names, runs, extras, wickets, or events.',
              userPrompt: JSON.stringify({ facts, allowedLines }),
              maxTokens: 60,
            }), allowedLines);
            source = 'llm';
          } catch (error) {
            const diagnostic = {
              matchId: ball.matchId,
              seq: ball.seq,
              reason: diagnosticReason(error, 'AI_PROVIDER_ERROR'),
            };
            if (error?.code === 'AI_PROVIDER_HTTP_ERROR' && Number.isInteger(error.status)) diagnostic.providerStatus = error.status;
            logger.error('Ball commentary provider failed; using rule-based fallback', diagnostic);
          }
        }
        commentary ??= fallbackCommentary(ball);

        const saved = await database.ball.updateMany({
          where: { id: ball.id, commentary: null },
          data: { commentary },
        });
        if (saved.count !== 1) return null;
        return { ballId: ball.id, matchId: ball.matchId, seq: ball.seq, commentary, source };
      } finally {
        generatingBallIds.delete(ballId);
      }
    },
  };
}

export function scheduleBallCommentary(commentaryService, eventHub, ball, logger = console) {
  void commentaryService.generateAndSave(ball.id).then((saved) => {
    if (saved) eventHub.publishCommentary(saved);
  }).catch((error) => {
    logger.error('Ball commentary task failed', {
      matchId: ball.matchId,
      seq: ball.seq,
      reason: diagnosticReason(error, 'COMMENTARY_TASK_ERROR'),
    });
  });
}
