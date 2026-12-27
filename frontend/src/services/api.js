const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim();
export const API_BASE_URL = configuredApiBase ? configuredApiBase.replace(/\/+$/, '') : '';

function websocketBase() {
  const configured = import.meta.env.VITE_WS_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (API_BASE_URL) {
    const url = new URL(API_BASE_URL, window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.origin;
  }
  return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
}

export const WS_BASE_URL = websocketBase();
export const AUTH_STORAGE_KEY = 'krikbuzz.auth.v1';

export function readSavedAuth() {
  try {
    const value = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
    return value && typeof value.token === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function saveAuth(auth) {
  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
}

export function clearAuth() {
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}

async function request(path, { method = 'GET', body, authenticated = true, signal } = {}) {
  const savedAuth = authenticated ? readSavedAuth() : null;
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (savedAuth?.token) headers.authorization = `Bearer ${savedAuth.token}`;

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch {
    throw new Error('Could not reach the Krikbuzz backend. Check that it is running.');
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) {
    if (response.status === 401 && savedAuth?.token) {
      window.dispatchEvent(new CustomEvent('krikbuzz:auth-expired'));
    }
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.details = payload.details;
    throw error;
  }
  return payload;
}

export const api = {
  listMatches: () => request('/api/matches'),
  getScoreboard: (matchId) => request(`/api/matches/${encodeURIComponent(matchId)}/scoreboard`),
  getBalls: (matchId, since = 0) => request(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),
  getLeaderboard: (matchId) => request(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
  getChat: (matchId, limit = 50, offset = 0) => request(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}&offset=${offset}`),
  submitPrediction: (matchId, prediction) => request(`/api/matches/${encodeURIComponent(matchId)}/predictions`, { method: 'POST', body: prediction }),
  sendChat: (matchId, text) => request(`/api/matches/${encodeURIComponent(matchId)}/chat`, { method: 'POST', body: { text } }),
  askMatch: (matchId, question) => request(`/api/matches/${encodeURIComponent(matchId)}/ask`, { method: 'POST', body: { question }, authenticated: false }),
  login: (email, password) => request('/api/auth/login', { method: 'POST', body: { email, password }, authenticated: false }),
  signup: (name, email, password) => request('/api/auth/signup', { method: 'POST', body: { name, email, password }, authenticated: false }),
  socketUrl: (matchId, since) => `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`,
};
