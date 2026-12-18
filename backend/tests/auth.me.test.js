import assert from 'node:assert/strict';
import {
  afterEach,
  beforeEach,
  describe,
  it,
} from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { SESSION_COOKIE_NAME } from '../src/config/cookies.js';
import RevokedToken from '../src/models/RevokedToken.js';
import User from '../src/models/User.js';
import { signSessionToken } from '../src/services/session-token.service.js';

const USER_ID = '507f1f77bcf86cd799439011';

const testApp = createApp();

const activeAuthUser = {
  _id: USER_ID,
  active: true,
  role: 'admin',
};

const activePublicUser = {
  _id: USER_ID,
  name: 'Usuario de /me',
  email: 'me@example.com',
  role: 'admin',
  active: true,
};

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const expectSessionCleared = (response) => {
  const clearCookie = getSetCookie(response, SESSION_COOKIE_NAME);

  assert.ok(clearCookie, 'Debe limpiar la cookie de sesión');
  assert.match(clearCookie, new RegExp(`^${SESSION_COOKIE_NAME}=;`));
  assert.match(clearCookie, /Max-Age=0/i);
  assert.match(clearCookie, /HttpOnly/i);
  assert.match(clearCookie, /SameSite=Strict/i);
  assert.match(clearCookie, /Path=\//i);
};

const withSilencedErrors = async (operation) => {
  const originalConsoleError = console.error;

  console.error = () => {};

  try {
    return await operation();
  } finally {
    console.error = originalConsoleError;
  }
};

const getMe = (token) =>
  request(testApp)
    .get('/api/auth/me')
    .set('Cookie', sessionCookie(token));

let findByIdCalls;
let findByIdResponses;
let originalFindById;
let originalExists;

beforeEach(() => {
  findByIdCalls = [];
  findByIdResponses = [];
  originalFindById = User.findById;
  originalExists = RevokedToken.exists;

  User.findById = (id) => {
    const call = {
      id,
      selection: null,
    };

    findByIdCalls.push(call);

    return {
      select(selection) {
        call.selection = selection;
        return this;
      },
      lean() {
        const response = findByIdResponses[findByIdCalls.length - 1];

        if (!response) {
          return Promise.resolve(null);
        }

        if (response.error) {
          return Promise.reject(response.error);
        }

        return Promise.resolve(response.result ?? null);
      },
    };
  };

  RevokedToken.exists = async () => null;
});

afterEach(() => {
  User.findById = originalFindById;
  RevokedToken.exists = originalExists;
});

describe('GET /api/auth/me', () => {
  it('devuelve el usuario público de la segunda consulta', async () => {
    const { token } = signSessionToken({ userId: USER_ID });

    findByIdResponses = [
      { result: activeAuthUser },
      { result: activePublicUser },
    ];

    const response = await getMe(token);

    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(response.body, {
      data: {
        user: {
          id: USER_ID,
          name: activePublicUser.name,
          email: activePublicUser.email,
          role: activePublicUser.role,
        },
      },
    });
    assert.equal(findByIdCalls.length, 2);
    assert.equal(findByIdCalls[0].id, USER_ID);
    assert.equal(findByIdCalls[0].selection, '_id active role');
    assert.equal(findByIdCalls[1].id, USER_ID);
    assert.equal(
      findByIdCalls[1].selection,
      '_id name email role active',
    );
    assert.equal(
      JSON.stringify(response.body).includes('passwordHash'),
      false,
    );
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
  });

  it('responde 401 sin cookie de sesión y sin consultar User', async () => {
    const response = await request(testApp).get('/api/auth/me');

    assert.equal(response.status, 401);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assert.equal(findByIdCalls.length, 0);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
  });

  it('responde 401 y limpia la cookie si el usuario desaparece entre consultas', async () => {
    const { token } = signSessionToken({ userId: USER_ID });

    findByIdResponses = [
      { result: activeAuthUser },
      { result: null },
    ];

    const response = await getMe(token);

    assert.equal(response.status, 401);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assert.equal(findByIdCalls.length, 2);
    expectSessionCleared(response);
  });

  it('responde 401 y limpia la cookie si el usuario se desactiva entre consultas', async () => {
    const { token } = signSessionToken({ userId: USER_ID });

    findByIdResponses = [
      { result: activeAuthUser },
      {
        result: {
          ...activePublicUser,
          active: false,
        },
      },
    ];

    const response = await getMe(token);

    assert.equal(response.status, 401);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assert.equal(findByIdCalls.length, 2);
    expectSessionCleared(response);
  });

  it('responde 500 sin limpiar la cookie si falla la segunda consulta', async () => {
    const { token } = signSessionToken({ userId: USER_ID });

    findByIdResponses = [
      { result: activeAuthUser },
      { error: new Error('fallo de /me') },
    ];

    const response = await withSilencedErrors(() => getMe(token));

    assert.equal(response.status, 500);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.error.code, 'INTERNAL_ERROR');
    assert.equal(findByIdCalls.length, 2);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
  });

  it('responde 500 sin limpiar la cookie si falla la primera consulta', async () => {
    const { token } = signSessionToken({ userId: USER_ID });

    findByIdResponses = [
      { error: new Error('fallo de authenticateOptional') },
    ];

    const response = await withSilencedErrors(() => getMe(token));

    assert.equal(response.status, 500);
    assert.equal(response.body.error.code, 'INTERNAL_ERROR');
    assert.equal(findByIdCalls.length, 1);
    assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
  });
});
