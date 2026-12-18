import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after,
  before,
  describe,
  it,
} from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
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
import { hashPassword } from '../src/services/password.service.js';
import { verifySessionToken } from '../src/services/session-token.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const PASSWORD = 'contraseña de logout D4.3';

const testRouter = express.Router();

testRouter.get('/logout-test/protected', requireAuth, (req, res) => {
  res.status(200).json({
    data: {
      userId: req.auth.userId,
    },
  });
});

const testApp = createApp({ extraApiRoutes: testRouter });

let createdUserId = null;
let createdJti = null;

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

before(async () => {
  await connectTestDB();
  await User.init();
  await RevokedToken.init();
});

after(async () => {
  try {
    if (createdJti) {
      await RevokedToken.deleteOne({ jti: createdJti });
      createdJti = null;
    }

    if (createdUserId) {
      await User.deleteOne({ _id: createdUserId });
      createdUserId = null;
    }
  } finally {
    await disconnectTestDB();
  }
});

describe('POST /api/auth/logout con MongoDB real', () => {
  it('hace login real, revoca la sesión y rechaza el JWT anterior', async () => {
    const email = `logout-mongo-${randomUUID()}@example.com`;
    const passwordHash = await hashPassword(PASSWORD);
    const user = await User.create({
      name: 'Usuario real de logout',
      email,
      passwordHash,
      role: 'admin',
    });

    createdUserId = user._id;

    try {
      assert.equal(mongoose.connection.readyState, 1);
      assert.equal(mongoose.connection.name, 'inventario_test');
      assert.equal(String(mongoose.connection.port), '27018');

      const anonymousCsrfResponse = await request(testApp).get(
        '/api/auth/csrf',
      );
      const anonymousCsrfSetCookie = getSetCookie(
        anonymousCsrfResponse,
        CSRF_COOKIE_NAME,
      );

      assert.equal(anonymousCsrfResponse.status, 200);
      assert.ok(anonymousCsrfSetCookie);

      const loginResponse = await request(testApp)
        .post('/api/auth/login')
        .set('Origin', env.corsOrigin)
        .set('Cookie', getCookiePair(anonymousCsrfSetCookie))
        .set(
          'X-CSRF-Token',
          anonymousCsrfResponse.body.data.csrfToken,
        )
        .send({
          email,
          password: PASSWORD,
        });

      assert.equal(loginResponse.status, 200);

      const sessionSetCookie = getSetCookie(
        loginResponse,
        SESSION_COOKIE_NAME,
      );
      const loginCsrfSetCookie = getSetCookie(
        loginResponse,
        CSRF_COOKIE_NAME,
      );

      assert.ok(sessionSetCookie);
      assert.ok(loginCsrfSetCookie);

      const sessionToken = getCookieValue(
        sessionSetCookie,
        SESSION_COOKIE_NAME,
      );
      const session = verifySessionToken(sessionToken);
      const loginCsrfCookieValue = getCookieValue(
        loginCsrfSetCookie,
        CSRF_COOKIE_NAME,
      );
      const loginCsrf = parseCsrfCookie(loginCsrfCookieValue);

      assert.equal(session.userId, String(user._id));
      assert.equal(loginCsrf.prefix, 'jwt');
      assert.equal(loginCsrf.id, session.jti);
      assert.equal(
        loginCsrf.rawToken,
        loginResponse.body.data.csrfToken,
      );

      createdJti = session.jti;

      const logoutResponse = await request(testApp)
        .post('/api/auth/logout')
        .set('Origin', env.corsOrigin)
        .set(
          'Cookie',
          `${sessionCookie(sessionToken)}; ${getCookiePair(loginCsrfSetCookie)}`,
        )
        .set('X-CSRF-Token', loginResponse.body.data.csrfToken)
        .send({});

      assert.equal(logoutResponse.status, 200);
      assert.equal(logoutResponse.headers['cache-control'], 'no-store');
      assert.equal(logoutResponse.body.data.loggedOut, true);
      assert.equal(
        typeof logoutResponse.body.data.csrfToken,
        'string',
      );
      expectSessionCleared(logoutResponse);

      const rotatedCsrfSetCookie = getSetCookie(
        logoutResponse,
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
        logoutResponse.body.data.csrfToken,
      );
      assert.notEqual(rotatedCsrfCookieValue, loginCsrfCookieValue);

      const serializedBody = JSON.stringify(logoutResponse.body);

      assert.equal(serializedBody.includes(sessionToken), false);
      assert.equal(serializedBody.includes('passwordHash'), false);

      const revokedToken = await RevokedToken.findOne({
        jti: session.jti,
      }).lean();

      assert.ok(revokedToken);
      assert.equal(
        revokedToken.expiresAt.getTime(),
        session.expiresAt.getTime(),
      );

      const protectedResponse = await request(testApp)
        .get('/api/logout-test/protected')
        .set('Cookie', sessionCookie(sessionToken));

      assert.equal(protectedResponse.status, 401);
      assert.equal(protectedResponse.body.error.code, 'AUTH_REQUIRED');
      expectSessionCleared(protectedResponse);

      const anonymousCsrfAfterLogout = await request(testApp).get(
        '/api/auth/csrf',
      );
      const anonymousCsrfAfterLogoutSetCookie = getSetCookie(
        anonymousCsrfAfterLogout,
        CSRF_COOKIE_NAME,
      );

      assert.equal(anonymousCsrfAfterLogout.status, 200);
      assert.ok(anonymousCsrfAfterLogoutSetCookie);

      const secondLogoutResponse = await request(testApp)
        .post('/api/auth/logout')
        .set('Origin', env.corsOrigin)
        .set(
          'Cookie',
          `${sessionCookie(sessionToken)}; ${getCookiePair(anonymousCsrfAfterLogoutSetCookie)}`,
        )
        .set(
          'X-CSRF-Token',
          anonymousCsrfAfterLogout.body.data.csrfToken,
        )
        .send({});

      assert.equal(secondLogoutResponse.status, 401);
      assert.equal(
        secondLogoutResponse.body.error.code,
        'AUTH_REQUIRED',
      );
      assert.equal(
        getSetCookie(secondLogoutResponse, CSRF_COOKIE_NAME),
        undefined,
      );
      assert.equal(
        await RevokedToken.countDocuments({ jti: session.jti }),
        1,
      );
    } finally {
      if (createdJti) {
        await RevokedToken.deleteOne({ jti: createdJti });
        createdJti = null;
      }

      if (createdUserId) {
        await User.deleteOne({ _id: createdUserId });
        createdUserId = null;
      }
    }
  });
});
