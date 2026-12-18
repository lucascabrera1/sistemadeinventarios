import { env } from './env.js';

const CSRF_COOKIE_NAME = env.isProduction
  ? '__Host-app_csrf'
  : 'app_csrf';

const getCsrfCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: env.isProduction,
  path: '/',
});

const getClearCsrfCookieOptions = () => ({
  ...getCsrfCookieOptions(),
  maxAge: 0,
});

const getSessionCookieName = (isProduction) =>
  isProduction ? '__Host-app_session' : 'app_session';

const buildSessionCookieOptions = ({ isProduction, maxAge }) => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: isProduction,
  path: '/',
  ...(maxAge === undefined ? {} : { maxAge }),
});

const SESSION_COOKIE_NAME = getSessionCookieName(env.isProduction);

const getSessionCookieOptions = () =>
  buildSessionCookieOptions({
    isProduction: env.isProduction,
    maxAge: env.jwtTtlSeconds * 1000,
  });

const getClearSessionCookieOptions = () =>
  buildSessionCookieOptions({
    isProduction: env.isProduction,
    maxAge: 0,
  });

export {
  buildSessionCookieOptions,
  CSRF_COOKIE_NAME,
  getClearCsrfCookieOptions,
  getClearSessionCookieOptions,
  getCsrfCookieOptions,
  getSessionCookieName,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
};
