import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import {
  afterEach,
  beforeEach,
  describe,
  it,
} from 'node:test';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import { requireAuth } from '../src/middlewares/auth.js';
import RevokedToken from '../src/models/RevokedToken.js';
import User from '../src/models/User.js';
import {
  signSessionToken,
  verifySessionToken,
} from '../src/services/session-token.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';

const USER_ID = '507f1f77bcf86cd799439011';

const testRouter = express.Router();

testRouter.get('/logout-test/protected', requireAuth, (req, res) => {
  res.status(200).json({
    data: {
      userId: req.auth.userId,
    },
  });
});

const testApp = createApp({ extraApiRoutes: testRouter });

const activeUser = {
  _id: USER_ID,
  active: true,
  role: 'admin',
};

let revokedJtis;
let updateOneCalls;
let updateOneError;
let updateOneHandler;
let originalFindById;
let originalExists;
let originalUpdateOne;

const createLeanQuery = ({ result, error } = {}) => ({
  select() {
    return this;
  },
  lean() {
    if (error) {
      return Promise.reject(error);
    }

    return Promise.resolve(result);
  },
});

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookieValue = (setCookieHeader, cookieName) =>
  setCookieHeader.slice(cookieName.length + 1).split(';')[0];

const getCookiePair = (setCookieHeader) => setCookieHeader.split(';')[0];

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

const expectSessionCleared = (response) => {
  const clearCookie = getSetCookie(response, SESSION_COOKIE_NAME);

  assert.ok(clearCookie, 'Debe limpiar la cookie de sesión');
  assert.match(clearCookie, new RegExp(`^${SESSION_COOKIE_NAME}=;`));
  assert.match(clearCookie, /Max-Age=0/i);
  assert.match(clearCookie, /HttpOnly/i);
  assert.match(clearCookie, /SameSite=Strict/i);
  assert.match(clearCookie, /Path=\//i);
};

const getCsrf = async ({ sessionToken } = {}) => {
  const requestBuilder = request(testApp).get('/api/auth/csrf');

  if (sessionToken) {
    requestBuilder.set('Cookie', sessionCookie(sessionToken));
  }

  const response = await requestBuilder;
  const setCookie = getSetCookie(response, CSRF_COOKIE_NAME);

  assert.equal(response.status, 200);
  assert.ok(setCookie, 'Debe emitir la cookie CSRF');

  return {
    cookiePair: getCookiePair(setCookie),
    cookieValue: getCookieValue(setCookie, CSRF_COOKIE_NAME),
    token: response.body.data.csrfToken,
  };
};

const postLogout = ({
  sessionToken,
  csrf,
  headerToken = csrf?.token,
} = {}) => {
  const cookieParts = [];

  if (csrf) {
    cookieParts.push(csrf.cookiePair);
  }

  if (sessionToken) {
    cookieParts.push(sessionCookie(sessionToken));
  }

  const requestBuilder = request(testApp)
    .post('/api/auth/logout')
    .set('Origin', env.corsOrigin);

  if (cookieParts.length > 0) {
    requestBuilder.set('Cookie', cookieParts.join('; '));
  }

  if (headerToken !== undefined) {
    requestBuilder.set('X-CSRF-Token', headerToken);
  }

  return requestBuilder.send({});
};

const mutateLastCharacter = (value) =>
  `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;

const withSilencedErrors = async (operation) => {
  const originalConsoleError = console.error;

  console.error = () => {};

  try {
    return await operation();
  } finally {
    console.error = originalConsoleError;
  }
};

beforeEach(() => {
  revokedJtis = new Set();
  updateOneCalls = [];
  updateOneError = null;
  updateOneHandler = null;
  originalFindById = User.findById;
  originalExists = RevokedToken.exists;
  originalUpdateOne = RevokedToken.updateOne;

  User.findById = () => createLeanQuery({ result: activeUser });

  RevokedToken.exists = async (filter) =>
    revokedJtis.has(filter.jti) ? { _id: 'revoked' } : null;

  RevokedToken.updateOne = async (filter, update, options) => {
    updateOneCalls.push({ filter, update, options });

    if (updateOneHandler) {
      return updateOneHandler({ filter, update, options });
    }

    if (updateOneError) {
      throw updateOneError;
    }

    revokedJtis.add(filter.jti);

    return {
      matchedCount: 1,
      upsertedCount: 1,
    };
  };
});

afterEach(() => {
  User.findById = originalFindById;
  RevokedToken.exists = originalExists;
  RevokedToken.updateOne = originalUpdateOne;
});

describe('POST /api/auth/logout', () => {
  it('revoca la sesión, limpia la cookie y rota CSRF', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const session = verifySessionToken(token);
    const csrf = await getCsrf({ sessionToken: token });

    const response = await postLogout({
      sessionToken: token,
      csrf,
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.data.loggedOut, true);
    assert.equal(typeof response.body.data.csrfToken, 'string');
    assert.equal(updateOneCalls.length, 1);
    assert.deepEqual(updateOneCalls[0].filter, {
      jti: session.jti,
    });
    assert.equal(
      updateOneCalls[0].update.$max.expiresAt.getTime(),
      session.expiresAt.getTime(),
    );
    assert.deepEqual(updateOneCalls[0].options, { upsert: true });
    assert.equal(revokedJtis.has(session.jti), true);

    expectSessionCleared(response);

    const rotatedCsrfSetCookie = getSetCookie(
      response,
      CSRF_COOKIE_NAME,
    );

    assert.ok(rotatedCsrfSetCookie);

    const rotatedCsrfCookieValue = getCookieValue(
      rotatedCsrfSetCookie,
      CSRF_COOKIE_NAME,
    );
    const rotatedCsrf = parseCsrfCookie(rotatedCsrfCookieValue);

    assert.equal(rotatedCsrf.prefix, 'anon');
    assert.equal(
      rotatedCsrf.rawToken,
      response.body.data.csrfToken,
    );
    assert.notEqual(rotatedCsrfCookieValue, csrf.cookieValue);
    assert.match(rotatedCsrfSetCookie, /HttpOnly/i);
    assert.match(rotatedCsrfSetCookie, /SameSite=Strict/i);
    assert.match(rotatedCsrfSetCookie, /Path=\//i);
    assert.doesNotMatch(rotatedCsrfSetCookie, /Max-Age=/i);
    assert.doesNotMatch(rotatedCsrfSetCookie, /Expires=/i);

    const serializedBody = JSON.stringify(response.body);

    assert.equal(serializedBody.includes(token), false);
    assert.equal(serializedBody.includes('passwordHash'), false);
  });

  it('rechaza sin autenticación después de validar CSRF anónimo', async () => {
    const csrf = await getCsrf();
    const response = await postLogout({ csrf });

    assert.equal(response.status, 401);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assert.equal(updateOneCalls.length, 0);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
    assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
  });

  it('rechaza un CSRF inválido sin revocar', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const csrf = await getCsrf({ sessionToken: token });
    const response = await postLogout({
      sessionToken: token,
      csrf,
      headerToken: mutateLastCharacter(csrf.token),
    });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
    assert.equal(updateOneCalls.length, 0);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
    assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
  });

  it('no limpia cookies ni responde éxito si falla MongoDB', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const session = verifySessionToken(token);
    const csrf = await getCsrf({ sessionToken: token });

    updateOneError = new Error('fallo de revocación');

    const response = await withSilencedErrors(() =>
      postLogout({
        sessionToken: token,
        csrf,
      }),
    );

    assert.equal(response.status, 500);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'INTERNAL_ERROR');
    assert.equal(updateOneCalls.length, 1);
    assert.equal(revokedJtis.has(session.jti), false);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
    assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
  });

  it('no revoca la sesión si falla la generación del nuevo CSRF', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const session = verifySessionToken(token);
    const csrf = await getCsrf({ sessionToken: token });
    const originalRandomBytes = crypto.randomBytes;

    crypto.randomBytes = () => {
      throw new Error('fallo de generación CSRF');
    };
    syncBuiltinESMExports();

    try {
      const response = await withSilencedErrors(() =>
        postLogout({
          sessionToken: token,
          csrf,
        }),
      );

      assert.equal(response.status, 500);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.equal(response.body.error.code, 'INTERNAL_ERROR');
      assert.equal(updateOneCalls.length, 0);
      assert.equal(revokedJtis.has(session.jti), false);
      assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
      assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
    } finally {
      crypto.randomBytes = originalRandomBytes;
      syncBuiltinESMExports();
    }
  });

  it('espera la persistencia antes de limpiar cookies y responder', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const csrf = await getCsrf({ sessionToken: token });
    let releaseUpdate;
    let settled = false;

    updateOneHandler = () =>
      new Promise((resolve) => {
        releaseUpdate = resolve;
      });

    const responsePromise = postLogout({
      sessionToken: token,
      csrf,
    });

    responsePromise.then(() => {
      settled = true;
    });

    for (let attempt = 0; attempt < 10 && !releaseUpdate; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    assert.equal(typeof releaseUpdate, 'function');
    assert.equal(settled, false);

    releaseUpdate({
      matchedCount: 1,
      upsertedCount: 1,
    });

    const response = await responsePromise;

    assert.equal(response.status, 200);
    expectSessionCleared(response);
  });

  it('no permite reutilizar el JWT revocado', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const csrf = await getCsrf({ sessionToken: token });
    const logoutResponse = await postLogout({
      sessionToken: token,
      csrf,
    });

    assert.equal(logoutResponse.status, 200);

    const protectedResponse = await request(testApp)
      .get('/api/logout-test/protected')
      .set('Cookie', sessionCookie(token));

    assert.equal(protectedResponse.status, 401);
    assert.equal(protectedResponse.body.error.code, 'AUTH_REQUIRED');
    expectSessionCleared(protectedResponse);
  });

  it('rechaza un segundo logout con el JWT revocado', async () => {
    const { token } = signSessionToken({ userId: USER_ID });
    const csrf = await getCsrf({ sessionToken: token });
    const logoutResponse = await postLogout({
      sessionToken: token,
      csrf,
    });

    assert.equal(logoutResponse.status, 200);
    assert.equal(updateOneCalls.length, 1);

    const anonymousCsrf = await getCsrf();
    const secondLogoutResponse = await postLogout({
      sessionToken: token,
      csrf: anonymousCsrf,
    });

    assert.equal(secondLogoutResponse.status, 401);
    assert.equal(
      secondLogoutResponse.body.error.code,
      'AUTH_REQUIRED',
    );
    assert.equal(updateOneCalls.length, 1);
    assert.equal(
      getSetCookie(secondLogoutResponse, CSRF_COOKIE_NAME),
      undefined,
    );
  });
});
