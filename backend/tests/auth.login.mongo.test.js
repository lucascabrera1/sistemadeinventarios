import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after,
  before,
  describe,
  it,
} from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import User from '../src/models/User.js';
import { hashPassword } from '../src/services/password.service.js';
import { verifySessionToken } from '../src/services/session-token.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const PASSWORD = 'contraseña de integración D4.2';

const testApp = createApp();

let createdUserId = null;

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookieValue = (setCookieHeader, cookieName) =>
  setCookieHeader.slice(cookieName.length + 1).split(';')[0];

const getCookiePair = (setCookieHeader) => setCookieHeader.split(';')[0];

before(async () => {
  await connectTestDB();
  await User.init();
});

after(async () => {
  try {
    if (createdUserId) {
      await User.deleteOne({ _id: createdUserId });
      createdUserId = null;
    }
  } finally {
    await disconnectTestDB();
  }
});

describe('POST /api/auth/login con MongoDB real', () => {
  it('autentica un usuario real, rota CSRF y entrega cookies', async () => {
    const email = `login-mongo-${randomUUID()}@example.com`;
    const passwordHash = await hashPassword(PASSWORD);
    const user = await User.create({
      name: 'Usuario real de login',
      email,
      passwordHash,
      role: 'admin',
    });

    createdUserId = user._id;

    try {
      assert.equal(mongoose.connection.readyState, 1);
      assert.equal(mongoose.connection.name, 'inventario_test');
      assert.equal(String(mongoose.connection.port), '27018');

      const csrfResponse = await request(testApp).get('/api/auth/csrf');
      const anonymousCsrfSetCookie = getSetCookie(
        csrfResponse,
        CSRF_COOKIE_NAME,
      );

      assert.equal(csrfResponse.status, 200);
      assert.ok(anonymousCsrfSetCookie);

      const anonymousCsrfCookieValue = getCookieValue(
        anonymousCsrfSetCookie,
        CSRF_COOKIE_NAME,
      );
      const anonymousCsrf = parseCsrfCookie(anonymousCsrfCookieValue);

      assert.equal(anonymousCsrf.prefix, 'anon');
      assert.equal(
        anonymousCsrf.rawToken,
        csrfResponse.body.data.csrfToken,
      );

      const loginResponse = await request(testApp)
        .post('/api/auth/login')
        .set('Origin', env.corsOrigin)
        .set('Cookie', getCookiePair(anonymousCsrfSetCookie))
        .set('X-CSRF-Token', csrfResponse.body.data.csrfToken)
        .send({
          email: email.toUpperCase(),
          password: PASSWORD,
        });

      assert.equal(loginResponse.status, 200);
      assert.equal(loginResponse.headers['cache-control'], 'no-store');
      assert.deepEqual(loginResponse.body.data.user, {
        id: String(user._id),
        name: 'Usuario real de login',
        email,
        role: 'admin',
      });
      assert.equal(typeof loginResponse.body.data.csrfToken, 'string');

      const serializedBody = JSON.stringify(loginResponse.body);

      assert.equal(serializedBody.includes('passwordHash'), false);

      const sessionSetCookie = getSetCookie(
        loginResponse,
        SESSION_COOKIE_NAME,
      );
      const rotatedCsrfSetCookie = getSetCookie(
        loginResponse,
        CSRF_COOKIE_NAME,
      );

      assert.ok(sessionSetCookie);
      assert.ok(rotatedCsrfSetCookie);
      assert.match(sessionSetCookie, /HttpOnly/i);
      assert.match(sessionSetCookie, /SameSite=Strict/i);
      assert.match(sessionSetCookie, /Path=\//i);
      assert.match(
        sessionSetCookie,
        new RegExp(`Max-Age=${env.jwtTtlSeconds}`),
      );
      assert.doesNotMatch(sessionSetCookie, /Domain=/i);
      assert.doesNotMatch(sessionSetCookie, /Secure/i);
      assert.match(rotatedCsrfSetCookie, /HttpOnly/i);
      assert.match(rotatedCsrfSetCookie, /SameSite=Strict/i);
      assert.match(rotatedCsrfSetCookie, /Path=\//i);
      assert.doesNotMatch(rotatedCsrfSetCookie, /Domain=/i);
      assert.doesNotMatch(rotatedCsrfSetCookie, /Max-Age=/i);
      assert.doesNotMatch(rotatedCsrfSetCookie, /Expires=/i);

      const sessionToken = getCookieValue(
        sessionSetCookie,
        SESSION_COOKIE_NAME,
      );
      const session = verifySessionToken(sessionToken);
      const rotatedCsrfCookieValue = getCookieValue(
        rotatedCsrfSetCookie,
        CSRF_COOKIE_NAME,
      );
      const rotatedCsrf = parseCsrfCookie(rotatedCsrfCookieValue);

      assert.equal(session.userId, String(user._id));
      assert.equal(rotatedCsrf.prefix, 'jwt');
      assert.equal(rotatedCsrf.id, session.jti);
      assert.equal(
        rotatedCsrf.rawToken,
        loginResponse.body.data.csrfToken,
      );
      assert.notEqual(rotatedCsrfCookieValue, anonymousCsrfCookieValue);
      assert.equal(serializedBody.includes(sessionToken), false);

      const persistedUser = await User.findById(user._id)
        .select('+passwordHash')
        .lean();

      assert.ok(persistedUser);
      assert.equal(persistedUser.email, email);
      assert.match(persistedUser.passwordHash, /^\$2[aby]\$12\$/);
    } finally {
      if (createdUserId) {
        await User.deleteOne({ _id: createdUserId });
        createdUserId = null;
      }
    }
  });
});
