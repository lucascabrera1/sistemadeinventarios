import { CSRF_COOKIE_NAME } from '../config/cookies.js';
import { env } from '../config/env.js';
import { validateAnonymousCsrf } from '../services/csrf.service.js';
import { ApiError } from '../utils/ApiError.js';
import { createJtiBinding, verifyCsrfCookie } from '../utils/csrf.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const getRequestOrigin = (req) => {
  const origin = req.get('origin');

  if (typeof origin === 'string') {
    return origin;
  }

  const referer = req.get('referer');

  if (typeof referer !== 'string' || referer.length === 0) {
    return null;
  }

  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
};

const assertAllowedOrigin = (req) => {
  const requestOrigin = getRequestOrigin(req);

  if (requestOrigin === null || requestOrigin !== env.corsOrigin) {
    throw new ApiError(403, 'Origen no permitido', 'CSRF_ORIGIN_INVALID');
  }
};

const assertNoDuplicateCsrfCookie = (req) => {
  if (req.cookieDuplicates?.has(CSRF_COOKIE_NAME)) {
    throw new ApiError(403, 'Cookie CSRF duplicada', 'CSRF_TOKEN_INVALID');
  }
};

const getHeaderToken = (req) => req.get('x-csrf-token');

const requireAnonymousCsrf = (req, _res, next) => {
  if (!UNSAFE_METHODS.has(req.method)) {
    return next();
  }

  try {
    assertAllowedOrigin(req);
    assertNoDuplicateCsrfCookie(req);

    const cookieValue = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = getHeaderToken(req);

    if (!cookieValue || !headerToken) {
      throw new ApiError(403, 'Token CSRF faltante', 'CSRF_TOKEN_MISSING');
    }

    const isValid = validateAnonymousCsrf({
      cookieValue,
      headerToken,
      secret: env.csrfSecret,
    });

    if (!isValid) {
      throw new ApiError(403, 'Token CSRF inválido', 'CSRF_TOKEN_INVALID');
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

const requireAuthenticatedCsrf = (req, _res, next) => {
  if (!UNSAFE_METHODS.has(req.method)) {
    return next();
  }

  try {
    assertAllowedOrigin(req);
    assertNoDuplicateCsrfCookie(req);

    const cookieValue = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = getHeaderToken(req);

    if (!cookieValue || !headerToken) {
      throw new ApiError(403, 'Token CSRF faltante', 'CSRF_TOKEN_MISSING');
    }

    const jti = req.auth?.jti;

    if (!jti) {
      throw new ApiError(401, 'Autenticación requerida', 'AUTH_REQUIRED');
    }

    let expectedBinding;

    try {
      expectedBinding = createJtiBinding(jti);
    } catch {
      throw new ApiError(401, 'Autenticación requerida', 'AUTH_REQUIRED');
    }

    const isValid = verifyCsrfCookie({
      cookieValue,
      headerToken,
      expectedBinding,
      secret: env.csrfSecret,
    });

    if (!isValid) {
      throw new ApiError(403, 'Token CSRF inválido', 'CSRF_TOKEN_INVALID');
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

const requireCsrf = (req, res, next) => {
  if (req.auth?.jti) {
    return requireAuthenticatedCsrf(req, res, next);
  }

  return requireAnonymousCsrf(req, res, next);
};

export {
  requireAnonymousCsrf,
  requireAuthenticatedCsrf,
  requireCsrf,
};
