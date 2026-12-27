export default function TopBar({ auth, socketStatus, onOpenAuth, onLogout }) {
  return (
    <header className="topbar">
      <a className="brand" href="#top" aria-label="Krikbuzz Live home">
        <span className="brand-mark">K</span>
        <span>krikbuzz<span className="brand-live">/live</span></span>
      </a>
      <nav className="desktop-nav" aria-label="Main navigation">
        <a href="#score">Match centre</a>
        <a href="#predictions">Predictions</a>
        <a href="#chat">Fan chat</a>
      </nav>
      <div className="topbar-actions">
        <span className={`connection-pill ${socketStatus === 'live' ? 'is-live' : ''}`}><i />{socketStatus === 'live' ? 'LIVE FEED' : socketStatus.toUpperCase()}</span>
        {auth?.user ? (
          <button className="user-chip" onClick={onLogout} title="Sign out">
            <span className="avatar">{auth.user.name?.slice(0, 1).toUpperCase()}</span>
            <span className="user-name">{auth.user.name}</span>
            <span className="logout-label">Sign out</span>
          </button>
        ) : <button className="button button-outline button-small" onClick={onOpenAuth}>Sign in</button>}
      </div>
    </header>
  );
}
