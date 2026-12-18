import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const JWT_ALGORITHM = 'HS256';
const SESSION_TOKEN_TYPE = 'session';
const JTI_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const ALLOWED_SESSION_CLAIMS = new Set(['sub', 'jti', 'typ', 'iat', 'exp']);

const invalidSessionError = () =>
  new ApiError(401, 'Sesión inválida', 'AUTH_TOKEN_INVALID');

const expiredSessionError = () =>
  new ApiError(401, 'Sesión expirada', 'AUTH_TOKEN_EXPIRED');

const signSessionError = () =>
  new ApiError(500, 'No se pudo crear la sesión', 'SESSION_TOKEN_SIGN_FAILED');

const createJti = () => randomUUID();

const isValidJti = (jti) =>
  typeof jti === 'string' && JTI_PATTERN.test(jti);

const normalizeUserId = (userId) => {
  const normalizedUserId =
    typeof userId === 'string' ? userId : String(userId ?? '');

  if (!OBJECT_ID_PATTERN.test(normalizedUserId)) {
    throw signSessionError();
  }

  return normalizedUserId;
};

const signSessionToken = ({ userId, jti = createJti() } = {}) => {
  const normalizedUserId = normalizeUserId(userId);

  if (!isValidJti(jti)) {
    throw signSessionError();
  }

  let token;

  try {
    token = jwt.sign(
      {
        sub: normalizedUserId,
        jti,
        typ: SESSION_TOKEN_TYPE,
      },
      env.jwtSecret,
      {
        algorithm: JWT_ALGORITHM,
        expiresIn: env.jwtTtlSeconds,
      },
    );
  } catch {
    throw signSessionError();
  }

  return { token, jti };
};

const normalizePayload = (payload, nowSeconds) => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw invalidSessionError();
  }

  const claimNames = Object.keys(payload);

  if (
    claimNames.length !== ALLOWED_SESSION_CLAIMS.size ||
    claimNames.some((claim) => !ALLOWED_SESSION_CLAIMS.has(claim))
  ) {
    throw invalidSessionError();
  }

  const { sub, jti, typ, iat, exp } = payload;

  if (typeof sub !== 'string' || !OBJECT_ID_PATTERN.test(sub)) {
    throw invalidSessionError();
  }

  if (!isValidJti(jti)) {
    throw invalidSessionError();
  }

  if (typ !== SESSION_TOKEN_TYPE) {
    throw invalidSessionError();
  }

  if (!Number.isInteger(iat) || !Number.isInteger(exp)) {
    throw invalidSessionError();
  }

  if (iat <= 0 || exp <= iat || iat > nowSeconds) {
    throw invalidSessionError();
  }

  if (exp <= nowSeconds) {
    throw expiredSessionError();
  }

  return {
    userId: sub,
    jti,
    issuedAt: new Date(iat * 1000),
    expiresAt: new Date(exp * 1000),
  };
};

const verifySessionToken = (token) => {
  if (typeof token !== 'string' || token.length === 0) {
    throw invalidSessionError();
  }

  let payload;

  try {
    payload = jwt.verify(token, env.jwtSecret, {
      algorithms: [JWT_ALGORITHM],
    });
  } catch (error) {
    if (error?.name === 'TokenExpiredError') {
      throw expiredSessionError();
    }

    throw invalidSessionError();
  }

  return normalizePayload(payload, Math.floor(Date.now() / 1000));
};

export {
  createJti,
  JTI_PATTERN,
  JWT_ALGORITHM,
  SESSION_TOKEN_TYPE,
  signSessionToken,
  verifySessionToken,
};
