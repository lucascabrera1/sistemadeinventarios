import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
import { signSessionToken } from '../src/services/session-token.service.js';
import {
  createAnonymousBinding,
  createCsrfToken,
  createJtiBinding,
} from '../src/utils/csrf.js';

const testApp = createApp();
const VALID_BODY = Object.freeze({
  name: 'Empleado de prueba',
  email: 'empleado@example.com',
  password: 'clave segura 123',
});

const CREATE_USER_PATHS = Object.freeze([
  '/api/users',
  '/api/users/',
  '/API/USERS',
  '/API/USERS/',
]);

const createAuthUser = ({ role = 'admin' } = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  active: true,
  role,
});

const createAuthQuery = (user) => ({
  select() {
    return this;
  },
  lean() {
    return Promise.resolve(user);
  },
});

const createListQuery = (users) => ({
  select() {
    return this;
  },
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  lean() {
    return Promise.resolve(users);
  },
});

const createSession = (user) => {
  const { token, jti } = signSessionToken({ userId: user._id });

  return {
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    jti,
  };
};

const createCsrf = (jti) =>
  createCsrfToken(createJtiBinding(jti), env.csrfSecret);

const createAnonymousCsrf = () =>
  createCsrfToken(createAnonymousBinding(), env.csrfSecret);

const mockSessionAuth = (t, user) => {
  t.mock.method(RevokedToken, 'exists', async () => null);
  t.mock.method(User, 'findById', () => createAuthQuery(user));
};

const createCreatedDocument = (document, overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  ...document,
  passwordHash: document.passwordHash ?? 'hash-de-prueba',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

const mockCreateUser = (t, { existsResult = null, createError } = {}) => {
  const existsSpy = t.mock.method(User, 'exists', async () => existsResult);
  const createSpy = t.mock.method(User, 'create', async (document) => {
    if (createError) {
      throw createError;
    }

    return createCreatedDocument(document);
  });

  return {
    existsSpy,
    createSpy,
  };
};

const requestWithCsrf = (method, path, user, body, contentType) => {
  const session = createSession(user);
  const csrf = createCsrf(session.jti);
  const requestBuilder = request(testApp)
    [method](path)
    .set(
      'Cookie',
      `${session.cookie}; ${CSRF_COOKIE_NAME}=${csrf.cookieValue}`,
    )
    .set('X-CSRF-Token', csrf.rawToken)
    .set('Origin', env.corsOrigin);

  if (contentType) {
    requestBuilder.set('Content-Type', contentType);
  }

  if (body !== undefined) {
    requestBuilder.send(body);
  }

  return requestBuilder;
};

const postWithCsrf = (user, body, contentType) =>
  requestWithCsrf('post', '/api/users', user, body, contentType);

const assertNoStore = (response) => {
  assert.equal(response.headers['cache-control'], 'no-store');
};

const assertError = (response, status, code, { noStore = true } = {}) => {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.equal(response.body.error.code, code);
  assert.equal(typeof response.body.error.message, 'string');
  assert.notEqual(response.body.error.message.length, 0);

  if (noStore) {
    assertNoStore(response);
  }
};

const INTERNAL_ERROR_BODY = {
  error: {
    message: 'Error interno del servidor',
    code: 'INTERNAL_ERROR',
  },
};

const assertSanitizedInternalError = (response, sensitiveValues) => {
  assert.deepEqual(response.body, INTERNAL_ERROR_BODY);
  assertNoStore(response);

  const serialized = JSON.stringify(response.body);

  for (const value of sensitiveValues) {
    assert.equal(
      serialized.includes(value),
      false,
      `La respuesta no debe exponer: ${value}`,
    );
  }

  assert.doesNotMatch(
    serialized,
    /"(?:details|name|stack|password|passwordHash|token|jwt)"/i,
  );
  assert.doesNotMatch(serialized, /Error:\s/);
  assert.doesNotMatch(serialized, /\bat\s+[^\s]+\s+\(/);
};

describe('POST /api/users', () => {
  it('crea un empleado como administrador y responde 201, Location y no-store', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    const { existsSpy, createSpy } = mockCreateUser(t);

    const response = await postWithCsrf(admin, VALID_BODY);

    assert.equal(response.status, 201);
    assertNoStore(response);
    assert.deepEqual(Object.keys(response.body), ['data']);
    assert.deepEqual(Object.keys(response.body.data).sort(), [
      '_id',
      'active',
      'email',
      'name',
      'role',
    ]);
    assert.equal(response.body.data.name, VALID_BODY.name);
    assert.equal(response.body.data.email, VALID_BODY.email);
    assert.equal(response.body.data.role, 'empleado');
    assert.equal(response.body.data.active, true);
    assert.equal(
      response.headers.location,
      `/api/users/${response.body.data._id}`,
    );
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);

    assert.deepEqual(existsSpy.mock.calls[0].arguments, [
      { email: VALID_BODY.email },
    ]);
    assert.equal(existsSpy.mock.callCount(), 1);
    assert.equal(createSpy.mock.callCount(), 1);

    const createdInput = createSpy.mock.calls[0].arguments[0];

    assert.deepEqual(Object.keys(createdInput).sort(), [
      'active',
      'email',
      'name',
      'passwordHash',
      'role',
    ]);
    assert.equal(createdInput.role, 'empleado');
    assert.equal(createdInput.active, true);
  });

  it('acepta application/json con parámetros de charset', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    mockCreateUser(t);

    const response = await postWithCsrf(
      admin,
      VALID_BODY,
      'application/json; charset=utf-8',
    );

    assert.equal(response.status, 201);
    assertNoStore(response);
  });

  it('rechaza campos ausentes y adicionales con 400 VALIDATION_ERROR', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    const { existsSpy, createSpy } = mockCreateUser(t);

    const missingPassword = { ...VALID_BODY };
    delete missingPassword.password;

    const missingResponse = await postWithCsrf(admin, missingPassword);

    assertError(missingResponse, 400, 'VALIDATION_ERROR');
    assert.equal(
      missingResponse.body.error.details[0].field,
      'password',
    );

    const extraResponse = await postWithCsrf(admin, {
      ...VALID_BODY,
      role: 'admin',
    });

    assertError(extraResponse, 400, 'VALIDATION_ERROR');
    assert.equal(extraResponse.body.error.details[0].field, 'role');
    assert.equal(existsSpy.mock.callCount(), 0);
    assert.equal(createSpy.mock.callCount(), 0);
  });

  it('rechaza el cuerpo con JSON malformado como 400 VALIDATION_ERROR en todas las variantes aceptadas', async () => {
    for (const path of CREATE_USER_PATHS) {
      const response = await request(testApp)
        .post(path)
        .set('Content-Type', 'application/json')
        .send('{');

      assertError(response, 400, 'VALIDATION_ERROR');
    }
  });

  it('mantiene INVALID_JSON en endpoints excluidos de la creación', async () => {
    const cases = [
      { method: 'post', path: '/api/users/abc' },
      { method: 'post', path: '/api/users/abc/' },
      { method: 'post', path: '/api/users-extra' },
      { method: 'post', path: '/api/auth/login' },
      { method: 'get', path: '/api/users/abc' },
      { method: 'put', path: '/API/USERS' },
    ];

    for (const { method, path } of cases) {
      const response = await request(testApp)
        [method](path)
        .set('Content-Type', 'application/json')
        .send('{');

      assertError(response, 400, 'INVALID_JSON', { noStore: false });
    }
  });

  it('responde 413 PAYLOAD_TOO_LARGE con no-store en todas las variantes aceptadas', async () => {
    const largeBody = `{"name":"${'a'.repeat(1024 * 1024 + 100)}"}`;

    for (const path of CREATE_USER_PATHS) {
      const response = await request(testApp)
        .post(path)
        .set('Content-Type', 'application/json')
        .send(largeBody);

      assertError(response, 413, 'PAYLOAD_TOO_LARGE');
    }
  });

  it('responde 415 si el Content-Type no es application/json', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    const { existsSpy, createSpy } = mockCreateUser(t);

    const response = await postWithCsrf(
      admin,
      'texto plano',
      'text/plain',
    );

    assertError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(existsSpy.mock.callCount(), 0);
    assert.equal(createSpy.mock.callCount(), 0);
  });

  it('responde 409 EMAIL_ALREADY_EXISTS sin crear otro usuario', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    const { createSpy } = mockCreateUser(t, {
      existsResult: { _id: new mongoose.Types.ObjectId() },
    });

    const response = await postWithCsrf(admin, VALID_BODY);

    assertError(response, 409, 'EMAIL_ALREADY_EXISTS');
    assert.equal(response.body.error.message.includes(VALID_BODY.email), false);
    assert.equal(createSpy.mock.callCount(), 0);
  });

  it('responde 500 sanitizado y registra solo un mensaje técnico mínimo', async (t) => {
    const admin = createAuthUser();
    const error = new Error(
      'fallo controlado con passwordHash hash-de-prueba y token privado',
    );

    error.passwordHash = 'hash-sensible';

    mockSessionAuth(t, admin);
    mockCreateUser(t, { createError: error });

    const errorSpy = t.mock.method(console, 'error', () => {});

    for (const path of CREATE_USER_PATHS) {
      const response = await requestWithCsrf(
        'post',
        path,
        admin,
        VALID_BODY,
      );

      assertSanitizedInternalError(response, [
        'fallo controlado',
        'hash-de-prueba',
        'hash-sensible',
        'token privado',
        VALID_BODY.email,
        VALID_BODY.password,
      ]);
    }

    assert.equal(errorSpy.mock.callCount(), CREATE_USER_PATHS.length);

    for (const call of errorSpy.mock.calls) {
      const loggedArguments = call.arguments;

      assert.deepEqual(loggedArguments, [
        'POST /api/users: error interno durante la creación de usuario',
      ]);
      assert.equal(loggedArguments.includes(error), false);
    }
  });

  it('mantiene la precedencia CSRF y autenticación aprobada', async (t) => {
    const employee = createAuthUser({ role: 'empleado' });
    const admin = createAuthUser();
    let currentUser = employee;

    t.mock.method(RevokedToken, 'exists', async () => null);
    t.mock.method(User, 'findById', () => createAuthQuery(currentUser));

    const noSessionNoCsrf = await request(testApp)
      .post('/api/users')
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(noSessionNoCsrf, 403, 'CSRF_TOKEN_MISSING');

    const anonymousCsrf = createAnonymousCsrf();
    const noSessionWithCsrf = await request(testApp)
      .post('/api/users')
      .set(
        'Cookie',
        `${CSRF_COOKIE_NAME}=${anonymousCsrf.cookieValue}`,
      )
      .set('X-CSRF-Token', anonymousCsrf.rawToken)
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(noSessionWithCsrf, 401, 'AUTH_REQUIRED');

    const employeeResponse = await postWithCsrf(employee, VALID_BODY);

    assertError(employeeResponse, 403, 'AUTH_FORBIDDEN');

    currentUser = admin;

    const session = createSession(admin);
    const adminWithoutCsrf = await request(testApp)
      .post('/api/users')
      .set('Cookie', session.cookie)
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(adminWithoutCsrf, 403, 'CSRF_TOKEN_MISSING');
  });

  it('mantiene la precedencia de autenticación en todas las variantes aceptadas', async () => {
    const anonymousCsrf = createAnonymousCsrf();

    for (const path of CREATE_USER_PATHS) {
      const response = await request(testApp)
        .post(path)
        .set(
          'Cookie',
          `${CSRF_COOKIE_NAME}=${anonymousCsrf.cookieValue}`,
        )
        .set('X-CSRF-Token', anonymousCsrf.rawToken)
        .set('Origin', env.corsOrigin)
        .send(VALID_BODY);

      assertError(response, 401, 'AUTH_REQUIRED');
    }
  });

  it('HEAD no ejecuta la creación', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    t.mock.method(User, 'countDocuments', async () => 0);
    t.mock.method(User, 'find', () => createListQuery([]));
    const createSpy = t.mock.method(User, 'create', async () => {
      throw new Error('No debe crearse un usuario con HEAD');
    });

    const response = await request(testApp)
      .head('/api/users')
      .set('Cookie', createSession(admin).cookie);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.equal(createSpy.mock.callCount(), 0);
  });

  it('PUT, PATCH y DELETE no ejecutan la creación', async (t) => {
    const admin = createAuthUser();

    mockSessionAuth(t, admin);
    const createSpy = t.mock.method(User, 'create', async () => {
      throw new Error('No debe crearse un usuario con otro método');
    });

    for (const method of ['put', 'patch', 'delete']) {
      const response = await requestWithCsrf(
        method,
        '/api/users',
        admin,
        VALID_BODY,
      );

      assertError(response, 404, 'ROUTE_NOT_FOUND');
    }

    assert.equal(createSpy.mock.callCount(), 0);
  });
});
