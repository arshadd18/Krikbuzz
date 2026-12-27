function extrasText(ball) {
  return [
    ball.wideRuns > 0 && `Wd ${ball.wideRuns}`,
    ball.noBallRuns > 0 && `Nb ${ball.noBallRuns}`,
    ball.byeRuns > 0 && `B ${ball.byeRuns}`,
    ball.legByeRuns > 0 && `Lb ${ball.legByeRuns}`,
    ball.penaltyRuns > 0 && `P ${ball.penaltyRuns}`,
  ].filter(Boolean).join(' · ');
}

export default function BallFeed({ balls, loading }) {
  const latest = [...balls].sort((left, right) => right.seq - left.seq).slice(0, 32);
  return (
    <section className="panel feed-panel" id="feed">
      <div className="section-heading"><div><p className="eyebrow">EVERY DELIVERY, LIVE</p><h2>Ball-by-ball</h2></div><span className="count-pill">{balls.length} BALLS</span></div>
      {loading ? <div className="empty-state">Loading the scorebook…</div> : latest.length === 0 ? <div className="empty-state">The first delivery will appear here.</div> : (
        <ol className="ball-list">
          {latest.map((ball) => (
            <li className={`ball-row ${ball.isWicket ? 'ball-wicket' : ''}`} key={ball.id || ball.seq}>
              <span className="ball-over">{ball.overNumber}.{ball.deliveryNumber}</span>
              <span className={`run-chip ${ball.isWicket ? 'run-chip-wicket' : ball.totalRuns >= 4 ? 'run-chip-boundary' : ''}`}>{ball.isWicket ? 'W' : ball.totalRuns}</span>
              <div className="ball-description">
                <div className="ball-title">{ball.isWicket ? `${ball.dismissedBatter || ball.batter} · ${ball.wicketType || 'Wicket'}` : ball.totalRuns === 0 ? 'Dot ball' : `${ball.totalRuns} team run${ball.totalRuns === 1 ? '' : 's'}`}</div>
                {extrasText(ball) && <div className="ball-extra">{extrasText(ball)}</div>}
                {ball.commentary && <p className="ball-commentary">{ball.commentary}</p>}
              </div>
              <span className="ball-seq">#{ball.seq}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
