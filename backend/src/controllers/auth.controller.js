import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getClearSessionCookieOptions,
  getCsrfCookieOptions,
  getSessionCookieOptions,
} from '../config/cookies.js';
import { env } from '../config/env.js';
import {
  authenticateCredentials,
  getCurrentUser,
} from '../services/auth.service.js';
import {
  resolveCsrfToken,
  rotateForLogin,
  rotateForLogout,
} from '../services/csrf.service.js';
import { revokeToken } from '../services/revoked-token.service.js';
import { signSessionToken } from '../services/session-token.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const assertLoginBody = (body) => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(422, 'Datos inválidos', 'VALIDATION_ERROR', [
      {
        field: 'body',
        message: 'El cuerpo debe ser un objeto JSON',
      },
    ]);
  }
};

const getCsrfToken = (req, res) => {
  if (req.cookieDuplicates?.has(CSRF_COOKIE_NAME)) {
    throw new ApiError(403, 'Cookie CSRF duplicada', 'CSRF_TOKEN_INVALID');
  }

  const { rawToken, cookieValue, shouldSetCookie } = resolveCsrfToken({
    currentCookieValue: req.cookies?.[CSRF_COOKIE_NAME],
    jti: req.auth?.jti,
    secret: env.csrfSecret,
  });

  if (shouldSetCookie) {
    res.cookie(CSRF_COOKIE_NAME, cookieValue, getCsrfCookieOptions());
  }

  res.set('Cache-Control', 'no-store');

  res.status(200).json({
    data: {
      csrfToken: rawToken,
    },
  });
};

const login = asyncHandler(async (req, res) => {
  assertLoginBody(req.body);

  const user = await authenticateCredentials(req.body);
  const { token, jti } = signSessionToken({
    userId: user.id,
  });
  const csrf = rotateForLogin({
    jti,
    secret: env.csrfSecret,
  });

  res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
  res.cookie(CSRF_COOKIE_NAME, csrf.cookieValue, getCsrfCookieOptions());

  res.set('Cache-Control', 'no-store');

  res.status(200).json({
    data: {
      user,
      csrfToken: csrf.rawToken,
    },
  });
});

const getMe = asyncHandler(async (req, res) => {
  const user = await getCurrentUser(req.auth.userId);

  if (!user) {
    res.clearCookie(
      SESSION_COOKIE_NAME,
      getClearSessionCookieOptions(),
    );
    throw new ApiError(
      401,
      'Autenticación requerida',
      'AUTH_REQUIRED',
    );
  }

  res.status(200).json({
    data: {
      user,
    },
  });
});

const logout = asyncHandler(async (req, res) => {
  const { jti, expiresAt } = req.auth;
  const csrf = rotateForLogout({
    secret: env.csrfSecret,
  });

  await revokeToken({
    jti,
    expiresAt,
  });

  res.clearCookie(
    SESSION_COOKIE_NAME,
    getClearSessionCookieOptions(),
  );
  res.cookie(
    CSRF_COOKIE_NAME,
    csrf.cookieValue,
    getCsrfCookieOptions(),
  );

  res.status(200).json({
    data: {
      loggedOut: true,
      csrfToken: csrf.rawToken,
    },
  });
});

export { getCsrfToken, getMe, login, logout };
