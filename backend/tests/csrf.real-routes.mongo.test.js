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
import RevokedToken from '../src/models/RevokedToken.js';
import User from '../src/models/User.js';
import { hashPassword } from '../src/services/password.service.js';
import { verifySessionToken } from '../src/services/session-token.service.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const PASSWORD = 'contraseña de auditoría CSRF D4.5';

const testApp = createApp();

let createdUserId = null;

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookieValue = (setCookieHeader, cookieName) =>
  setCookieHeader.slice(cookieName.length + 1).split(';')[0];

const getCookiePair = (setCookieHeader) => setCookieHeader.split(';')[0];

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

before(async () => {
  await connectTestDB();
  await User.init();
  await RevokedToken.init();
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

describe('auditoría CSRF con MongoDB real', () => {
  it('rechaza login y logout sin CSRF sin ejecutar sus efectos', async () => {
    const email = `csrf-audit-${randomUUID()}@example.com`;
    const passwordHash = await hashPassword(PASSWORD);
    const user = await User.create({
      name: 'Usuario real de auditoría CSRF',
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

      const loginWithoutCsrf = await request(testApp)
        .post('/api/auth/login')
        .set('Origin', env.corsOrigin)
        .send({
          email,
          password: PASSWORD,
        });

      assert.equal(loginWithoutCsrf.status, 403);
      assert.equal(
        loginWithoutCsrf.body.error.code,
        'CSRF_TOKEN_MISSING',
      );
      assert.equal(
        getSetCookie(loginWithoutCsrf, SESSION_COOKIE_NAME),
        undefined,
      );

      const loginResponse = await request(testApp)
        .post('/api/auth/login')
        .set('Origin', env.corsOrigin)
        .set('Cookie', getCookiePair(anonymousCsrfSetCookie))
        .set('X-CSRF-Token', csrfResponse.body.data.csrfToken)
        .send({
          email,
          password: PASSWORD,
        });

      assert.equal(loginResponse.status, 200);

      const sessionSetCookie = getSetCookie(
        loginResponse,
        SESSION_COOKIE_NAME,
      );

      assert.ok(sessionSetCookie);

      const sessionToken = getCookieValue(
        sessionSetCookie,
        SESSION_COOKIE_NAME,
      );
      const session = verifySessionToken(sessionToken);

      assert.equal(session.userId, String(user._id));

      const logoutWithoutCsrf = await request(testApp)
        .post('/api/auth/logout')
        .set('Origin', env.corsOrigin)
        .set('Cookie', sessionCookie(sessionToken))
        .send({});

      assert.equal(logoutWithoutCsrf.status, 403);
      assert.equal(
        logoutWithoutCsrf.body.error.code,
        'CSRF_TOKEN_MISSING',
      );
      assert.equal(
        await RevokedToken.countDocuments({ jti: session.jti }),
        0,
      );

      const meResponse = await request(testApp)
        .get('/api/auth/me')
        .set('Cookie', sessionCookie(sessionToken));

      assert.equal(meResponse.status, 200);
      assert.equal(meResponse.body.data.user.id, String(user._id));
      assert.equal(meResponse.body.data.user.email, email);
    } finally {
      if (createdUserId) {
        await User.deleteOne({ _id: createdUserId });
        createdUserId = null;
      }
    }
  });
});
