import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import {
  createJti,
  JTI_PATTERN,
  JWT_ALGORITHM,
  SESSION_TOKEN_TYPE,
  signSessionToken,
  verifySessionToken,
} from '../src/services/session-token.service.js';
import { ApiError } from '../src/utils/ApiError.js';

const USER_ID = '507f1f77bcf86cd799439011';
const JTI = '123e4567-e89b-12d3-a456-426614174000';
const OTHER_SECRET = Buffer.alloc(32, 9).toString('base64url');

const isApiError = (code, statusCode = 401) => (error) =>
  error instanceof ApiError &&
  error.statusCode === statusCode &&
  error.code === code;

const signPayload = (payload, options = {}) =>
  jwt.sign(payload, env.jwtSecret, {
    algorithm: JWT_ALGORITHM,
    expiresIn: 60,
    ...options,
  });

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

const signRawPayload = (payload) => {
  const header = encode({ alg: JWT_ALGORITHM, typ: 'JWT' });
  const body = encode(payload);
  const signature = createHmac('sha256', env.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');

  return `${header}.${body}.${signature}`;
};

describe('createJti', () => {
  it('genera identificadores URL-safe únicos', () => {
    const first = createJti();
    const second = createJti();

    assert.match(first, JTI_PATTERN);
    assert.match(second, JTI_PATTERN);
    assert.notEqual(first, second);
  });
});

describe('signSessionToken', () => {
  it('firma con HS256 y claims estrictos', () => {
    const { token, jti } = signSessionToken({ userId: USER_ID });
    const decoded = jwt.decode(token, { complete: true });

    assert.equal(decoded.header.alg, JWT_ALGORITHM);
    assert.equal(decoded.payload.sub, USER_ID);
    assert.equal(decoded.payload.jti, jti);
    assert.equal(decoded.payload.typ, SESSION_TOKEN_TYPE);
    assert.equal(Number.isInteger(decoded.payload.iat), true);
    assert.equal(Number.isInteger(decoded.payload.exp), true);
    assert.equal(
      decoded.payload.exp - decoded.payload.iat,
      env.jwtTtlSeconds,
    );
    assert.deepEqual(Object.keys(decoded.payload).sort(), [
      'exp',
      'iat',
      'jti',
      'sub',
      'typ',
    ]);
    assert.equal(Object.hasOwn(decoded.payload, 'email'), false);
    assert.equal(Object.hasOwn(decoded.payload, 'role'), false);
    assert.equal(Object.hasOwn(decoded.payload, 'passwordHash'), false);
  });

  it('acepta un jti proporcionado', () => {
    const { token } = signSessionToken({ userId: USER_ID, jti: JTI });

    assert.equal(jwt.decode(token).jti, JTI);
  });

  it('rechaza userId o jti inválidos', () => {
    assert.throws(
      () => signSessionToken({ userId: 'invalido' }),
      isApiError('SESSION_TOKEN_SIGN_FAILED', 500),
    );
    assert.throws(
      () => signSessionToken({ userId: USER_ID, jti: 'corto' }),
      isApiError('SESSION_TOKEN_SIGN_FAILED', 500),
    );
  });
});

describe('verifySessionToken', () => {
  it('acepta exactamente los cinco claims permitidos', () => {
    const { token } = signSessionToken({ userId: USER_ID, jti: JTI });

    assert.doesNotThrow(() => verifySessionToken(token));
  });

  it('rechaza tokens con claims adicionales', () => {
    const extraClaims = [
      { role: 'admin' },
      { email: 'usuario@example.com' },
      { extra: true },
    ];

    for (const claims of extraClaims) {
      const token = signPayload({
        sub: USER_ID,
        jti: JTI,
        typ: SESSION_TOKEN_TYPE,
        ...claims,
      });

      assert.throws(
        () => verifySessionToken(token),
        isApiError('AUTH_TOKEN_INVALID'),
      );
    }
  });

  it('devuelve los datos normalizados de la sesión', () => {
    const { token } = signSessionToken({ userId: USER_ID, jti: JTI });
    const session = verifySessionToken(token);

    assert.equal(session.userId, USER_ID);
    assert.equal(session.jti, JTI);
    assert.ok(session.issuedAt instanceof Date);
    assert.ok(session.expiresAt instanceof Date);
    assert.ok(session.expiresAt > session.issuedAt);
  });

  it('rechaza tokens ausentes, alterados o firmados con otro secreto', () => {
    const { token } = signSessionToken({ userId: USER_ID, jti: JTI });
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const wrongSecretToken = jwt.sign(
      { sub: USER_ID, jti: JTI, typ: SESSION_TOKEN_TYPE },
      OTHER_SECRET,
      { algorithm: JWT_ALGORITHM, expiresIn: 60 },
    );

    for (const value of [undefined, null, '', 'no-es-un-jwt', tampered]) {
      assert.throws(
        () => verifySessionToken(value),
        isApiError('AUTH_TOKEN_INVALID'),
      );
    }

    assert.throws(
      () => verifySessionToken(wrongSecretToken),
      isApiError('AUTH_TOKEN_INVALID'),
    );
  });

  it('rechaza tokens expirados con un código específico', () => {
    const token = jwt.sign(
      { sub: USER_ID, jti: JTI, typ: SESSION_TOKEN_TYPE },
      env.jwtSecret,
      { algorithm: JWT_ALGORITHM, expiresIn: -1 },
    );

    assert.throws(
      () => verifySessionToken(token),
      isApiError('AUTH_TOKEN_EXPIRED'),
    );
  });

  it('rechaza algoritmos distintos de HS256', () => {
    const token = jwt.sign(
      { sub: USER_ID, jti: JTI, typ: SESSION_TOKEN_TYPE },
      env.jwtSecret,
      { algorithm: 'HS512', expiresIn: 60 },
    );

    assert.throws(
      () => verifySessionToken(token),
      isApiError('AUTH_TOKEN_INVALID'),
    );
  });

  it('rechaza claims ausentes, inválidos o con tipos incorrectos', () => {
    const invalidPayloads = [
      { jti: JTI, typ: SESSION_TOKEN_TYPE },
      { sub: USER_ID, typ: SESSION_TOKEN_TYPE },
      { sub: USER_ID, jti: JTI },
      { sub: 123, jti: JTI, typ: SESSION_TOKEN_TYPE },
      { sub: USER_ID, jti: 123, typ: SESSION_TOKEN_TYPE },
      { sub: USER_ID, jti: JTI, typ: 'otro' },
    ];

    for (const payload of invalidPayloads) {
      assert.throws(
        () => verifySessionToken(signPayload(payload)),
        isApiError('AUTH_TOKEN_INVALID'),
      );
    }
  });

  it('rechaza tokens sin iat/exp o con fechas incorrectas', () => {
    const withoutDates = jwt.sign(
      { sub: USER_ID, jti: JTI, typ: SESSION_TOKEN_TYPE },
      env.jwtSecret,
      { algorithm: JWT_ALGORITHM, noTimestamp: true },
    );
    const now = Math.floor(Date.now() / 1000);
    const withInvalidDateTypes = signRawPayload({
      sub: USER_ID,
      jti: JTI,
      typ: SESSION_TOKEN_TYPE,
      iat: 'ahora',
      exp: now + 60,
    });
    const withFutureIat = jwt.sign(
      {
        sub: USER_ID,
        jti: JTI,
        typ: SESSION_TOKEN_TYPE,
        iat: now + 60,
        exp: now + 120,
      },
      env.jwtSecret,
      { algorithm: JWT_ALGORITHM, noTimestamp: true },
    );
    const withInvalidRange = jwt.sign(
      {
        sub: USER_ID,
        jti: JTI,
        typ: SESSION_TOKEN_TYPE,
        iat: now + 60,
        exp: now + 60,
      },
      env.jwtSecret,
      { algorithm: JWT_ALGORITHM, noTimestamp: true },
    );

    for (const token of [
      withoutDates,
      withInvalidDateTypes,
      withFutureIat,
      withInvalidRange,
    ]) {
      assert.throws(
        () => verifySessionToken(token),
        isApiError('AUTH_TOKEN_INVALID'),
      );
    }
  });
});
