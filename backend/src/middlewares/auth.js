import {
  getClearSessionCookieOptions,
  SESSION_COOKIE_NAME,
} from '../config/cookies.js';
import User from '../models/User.js';
import { isTokenRevoked } from '../services/revoked-token.service.js';
import { verifySessionToken } from '../services/session-token.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const INVALID_SESSION_CODES = new Set([
  'AUTH_TOKEN_INVALID',
  'AUTH_TOKEN_EXPIRED',
]);

const clearSessionCookie = (res) => {
  res.clearCookie(SESSION_COOKIE_NAME, getClearSessionCookieOptions());
};

const authRequiredError = () =>
  new ApiError(401, 'Autenticación requerida', 'AUTH_REQUIRED');

const authenticateOptional = asyncHandler(async (req, res, next) => {
  req.auth = null;

  if (req.cookieDuplicates?.has(SESSION_COOKIE_NAME)) {
    clearSessionCookie(res);
    return next();
  }

  if (!Object.hasOwn(req.cookies ?? {}, SESSION_COOKIE_NAME)) {
    return next();
  }

  const token = req.cookies[SESSION_COOKIE_NAME];
  let session;

  try {
    session = verifySessionToken(token);
  } catch (error) {
    if (error instanceof ApiError && INVALID_SESSION_CODES.has(error.code)) {
      clearSessionCookie(res);
      return next();
    }

    throw error;
  }

  if (await isTokenRevoked({ jti: session.jti })) {
    clearSessionCookie(res);
    return next();
  }

  const user = await User.findById(session.userId)
    .select('_id active role')
    .lean();

  if (!user || user.active !== true) {
    clearSessionCookie(res);
    return next();
  }

  req.auth = {
    userId: String(user._id),
    jti: session.jti,
    role: user.role,
    issuedAt: session.issuedAt,
    expiresAt: session.expiresAt,
  };

  return next();
});

const requireAuth = (req, _res, next) => {
  if (!req.auth) {
    return next(authRequiredError());
  }

  return next();
};

const requireGuest = (req, _res, next) => {
  if (req.auth) {
    return next(
      new ApiError(
        409,
        'La sesión ya está iniciada',
        'AUTH_ALREADY_AUTHENTICATED',
      ),
    );
  }

  return next();
};

const authorizeRoles = (...allowedRoles) => {
  const roles = new Set(allowedRoles);

  if (roles.size === 0) {
    throw new Error('authorizeRoles requiere al menos un rol');
  }

  return (req, _res, next) => {
    if (!req.auth) {
      return next(authRequiredError());
    }

    if (!roles.has(req.auth.role)) {
      return next(new ApiError(403, 'Acceso denegado', 'AUTH_FORBIDDEN'));
    }

    return next();
  };
};

export {
  authenticateOptional,
  authorizeRoles,
  requireAuth,
  requireGuest,
};
