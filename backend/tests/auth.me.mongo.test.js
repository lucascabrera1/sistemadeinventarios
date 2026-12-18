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
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const PASSWORD = 'contraseña de integración D4.4';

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

describe('GET /api/auth/me con MongoDB real', () => {
  it('hace login real, devuelve /me y rechaza al usuario desactivado', async () => {
    const email = `me-mongo-${randomUUID()}@example.com`;
    const passwordHash = await hashPassword(PASSWORD);
    const user = await User.create({
      name: 'Usuario real de /me',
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

      const meResponse = await request(testApp)
        .get('/api/auth/me')
        .set('Cookie', sessionCookie(sessionToken));

      assert.equal(meResponse.status, 200);
      assert.equal(meResponse.headers['cache-control'], 'no-store');
      assert.deepEqual(meResponse.body, {
        data: {
          user: {
            id: String(user._id),
            name: 'Usuario real de /me',
            email,
            role: 'admin',
          },
        },
      });
      assert.equal(
        JSON.stringify(meResponse.body).includes('passwordHash'),
        false,
      );
      assert.equal(
        getSetCookie(meResponse, SESSION_COOKIE_NAME),
        undefined,
      );

      await User.updateOne(
        { _id: user._id },
        { $set: { active: false } },
      );

      const deactivatedResponse = await request(testApp)
        .get('/api/auth/me')
        .set('Cookie', sessionCookie(sessionToken));

      assert.equal(deactivatedResponse.status, 401);
      assert.equal(
        deactivatedResponse.body.error.code,
        'AUTH_REQUIRED',
      );
      expectSessionCleared(deactivatedResponse);

      const persistedUser = await User.findById(user._id)
        .select('_id email role active')
        .lean();

      assert.ok(persistedUser);
      assert.equal(persistedUser.email, email);
      assert.equal(persistedUser.active, false);
    } finally {
      if (createdUserId) {
        await User.deleteOne({ _id: createdUserId });
        createdUserId = null;
      }
    }
  });
});
