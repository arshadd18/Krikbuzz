import { formatRunRate } from '../hooks/live-match-state.js';

function inningsLabel(innings) {
  if (innings.status === 'IN_PROGRESS') return 'LIVE INNINGS';
  return `INNINGS ${innings.inningsNumber}`;
}

export default function Scoreboard({ match, innings }) {
  const active = innings.find((row) => row.status === 'IN_PROGRESS') || innings.at(-1);
  const status = match?.status || 'STATUS UNAVAILABLE';
  return (
    <section className="scoreboard panel" id="score" aria-label="Live scoreboard">
      <div className="scoreboard-topline">
        <div className="match-kicker">{status === 'LIVE' && <span className="live-dot" />}{status} <span className="kicker-divider">/</span> {match?.venue || 'Match centre'}</div>
        <span className="match-id">MATCH {match?.id || '—'}</span>
      </div>
      <div className="scoreboard-teams">
        <div className="team-block home-team"><span className="team-monogram">{match?.homeTeam?.slice(0, 3).toUpperCase() || '—'}</span><span>{match?.homeTeam || 'Loading team'}</span></div>
        <div className="vs">VS</div>
        <div className="team-block away-team"><span className="team-monogram">{match?.awayTeam?.slice(0, 3).toUpperCase() || '—'}</span><span>{match?.awayTeam || 'Loading team'}</span></div>
      </div>
      {active ? (
        <>
          <div className="innings-line"><span>{inningsLabel(active)}</span><span>{active.battingTeam} batting</span></div>
          <div className="score-line"><strong>{active.totalRuns}<span>/</span>{active.wickets}</strong><span className="overs">{active.overs} <small>OVERS</small></span></div>
          <div className="scoreboard-bottom">
            <div className="player-stat"><span className="stat-label">LATEST BATTER</span><strong>{active.latestBall?.batter || 'Awaiting first delivery'}</strong></div>
            <div className="player-stat"><span className="stat-label">LATEST BOWLER</span><strong>{active.latestBall?.bowler || 'Awaiting first delivery'}</strong></div>
            <div className="player-stat"><span className="stat-label">RUN RATE</span><strong>{formatRunRate(active.runRate)}</strong></div>
            <div className="player-stat venue-stat"><span className="stat-label">INNINGS</span><strong>{active.inningsNumber} · {active.status === 'IN_PROGRESS' ? 'In progress' : active.status.toLowerCase()}</strong></div>
          </div>
          {innings.length > 1 && <div className="innings-strip">{innings.filter((row) => row.inningsNumber !== active.inningsNumber).map((row) => <span key={row.inningsId}>{row.battingTeam} {row.totalRuns}/{row.wickets} <small>({row.overs})</small></span>)}</div>}
        </>
      ) : <div className="empty-score">No innings data has been recorded for this match yet.</div>}
    </section>
  );
}
