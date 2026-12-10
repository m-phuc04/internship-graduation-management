const LOGOUT_TRANSITION_GRACE_MS = 3000;

const LOCAL_AUTH_KEYS = [
  'user',
  'accessToken',
  'refreshToken',
  'lastActivityAt',
  'auth_refresh_in_progress',
  'selectedAcademicTermId',
  'lastKnownActiveTermId',
  'selectedTermIsManual',
  'lastSelectedTermId',
];

const AUTH_COOKIE_NAMES = ['accessToken', 'refreshToken', 'token', 'jwt'];

let loggingOut = false;
let logoutStartedAt = 0;
let logoutResetTimer = null;

export const beginLogoutTransition = () => {
  loggingOut = true;
  logoutStartedAt = Date.now();
  if (logoutResetTimer) {
    clearTimeout(logoutResetTimer);
  }
  logoutResetTimer = setTimeout(() => {
    loggingOut = false;
    logoutResetTimer = null;
  }, LOGOUT_TRANSITION_GRACE_MS);
};

export const endLogoutTransition = () => {
  loggingOut = false;
  logoutStartedAt = 0;
  if (logoutResetTimer) {
    clearTimeout(logoutResetTimer);
    logoutResetTimer = null;
  }
};

export const isLogoutTransitionActive = () => {
  if (loggingOut) return true;
  if (logoutStartedAt > 0 && Date.now() - logoutStartedAt < LOGOUT_TRANSITION_GRACE_MS) {
    return true;
  }
  return false;
};

export const isMissingAccessTokenError = (input) => {
  const msg =
    typeof input === 'string'
      ? input
      : input?.response?.data?.message || input?.message || '';
  return /access token không được cung cấp/i.test(String(msg));
};

export const clearClientAuthStorage = () => {
  if (typeof window === 'undefined') return;

  try {
    LOCAL_AUTH_KEYS.forEach((key) => {
      window.localStorage.removeItem(key);
    });
    Object.keys(window.localStorage).forEach((key) => {
      if (key.startsWith('selectedTermId_')) {
        window.localStorage.removeItem(key);
      }
    });
  } catch {
    // Ignore localStorage access errors
  }

  try {
    LOCAL_AUTH_KEYS.forEach((key) => {
      window.sessionStorage.removeItem(key);
    });
  } catch {
    // Ignore sessionStorage access errors
  }

  if (typeof document !== 'undefined') {
    try {
      AUTH_COOKIE_NAMES.forEach((name) => {
        document.cookie = `${name}=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
      });
    } catch {
      // Ignore cookie clear errors
    }
  }
};
