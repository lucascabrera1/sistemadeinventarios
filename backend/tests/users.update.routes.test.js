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
const BASE_DATE = new Date('2026-01-01T00:00:00.000Z');
const VALID_BODY = Object.freeze({ name: 'Nombre actualizado' });
const ITEM_KEYS = ['_id', 'active', 'email', 'name', 'role'];

const createUser = ({ role = 'empleado', active = true } = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: 'Usuario de prueba',
  email: 'usuario@example.com',
  role,
  active,
  passwordHash: 'hash-de-prueba',
  createdAt: BASE_DATE,
  updatedAt: BASE_DATE,
  internalNote: 'nota-interna',
});

const createQuery = (result) => ({
  select() {
    return this;
  },
  lean() {
    return Promise.resolve(result);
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

const mockAuthAndTarget = (
  t,
  { admin, target = null, targetResults = null } = {},
) => {
  t.mock.method(RevokedToken, 'exists', async () => null);
  let targetIndex = 0;

  return t.mock.method(User, 'findById', (id) => {
    if (String(id) === String(admin._id)) {
      return createQuery(admin);
    }

    if (Array.isArray(targetResults)) {
      const result = targetResults[targetIndex] ?? null;

      targetIndex += 1;

      return createQuery(result);
    }

    return createQuery(target);
  });
};

const mockUpdateUser = (t, { updateResult, updateError } = {}) => {
  const calls = {
    filter: [],
    update: [],
    options: [],
    select: [],
    lean: 0,
  };

  const spy = t.mock.method(
    User,
    'findOneAndUpdate',
    (filter, update, options) => {
      calls.filter.push(filter);
      calls.update.push(update);
      calls.options.push(options);

      const result =
        typeof updateResult === 'function'
          ? updateResult({ filter, update, options })
          : updateResult;

      return {
        select(value) {
          calls.select.push(value);
          return this;
        },
        lean() {
          calls.lean += 1;
          return updateError
            ? Promise.reject(updateError)
            : Promise.resolve(result);
        },
      };
    },
  );

  return { calls, spy };
};

const updatedDocument = (target, update) => ({
  ...target,
  ...(update.$set ?? {}),
  updatedAt: new Date('2026-01-02T00:00:00.000Z'),
});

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

const patchWithCsrf = (id, user, body, contentType = 'application/json') =>
  requestWithCsrf(
    'patch',
    `/api/users/${id}`,
    user,
    body,
    contentType,
  );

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

describe('PATCH /api/users/:id', () => {
  it('actualiza un empleado como administrador y responde 200 con no-store', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const update = mockUpdateUser(t, {
      updateResult: ({ update }) => updatedDocument(target, update),
    });
    const existsSpy = t.mock.method(User, 'exists', async () => null);

    mockAuthAndTarget(t, { admin, target });

    const response = await patchWithCsrf(
      target._id,
      admin,
      { name: '  Nombre actualizado  ' },
    );

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.deepEqual(Object.keys(response.body), ['data']);
    assert.deepEqual(Object.keys(response.body.data).sort(), ITEM_KEYS);
    assert.equal(response.body.data.name, 'Nombre actualizado');
    assert.equal(response.body.data.role, 'empleado');
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
    assert.deepEqual(update.calls.filter, [
      { _id: target._id, role: 'empleado' },
    ]);
    assert.deepEqual(update.calls.update, [
      { $set: { name: 'Nombre actualizado' } },
    ]);
    assert.deepEqual(update.calls.options, [
      { new: true, runValidators: true },
    ]);
    assert.deepEqual(update.calls.select, ['_id name email role active']);
    assert.equal(update.calls.lean, 1);
    assert.equal(existsSpy.mock.callCount(), 0);
  });

  it('responde 401 sin sesión con CSRF anónimo y 403 a un empleado', async (t) => {
    const anonymousCsrf = createAnonymousCsrf();
    const employee = createUser({ role: 'empleado' });

    const unauthorized = await request(testApp)
      .patch('/api/users/0123456789abcdef01234567')
      .set(
        'Cookie',
        `${CSRF_COOKIE_NAME}=${anonymousCsrf.cookieValue}`,
      )
      .set('X-CSRF-Token', anonymousCsrf.rawToken)
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(unauthorized, 401, 'AUTH_REQUIRED');

    t.mock.method(RevokedToken, 'exists', async () => null);
    t.mock.method(User, 'findById', () => createQuery(employee));

    const forbidden = await patchWithCsrf(
      '0123456789abcdef01234567',
      employee,
      VALID_BODY,
    );

    assertError(forbidden, 403, 'AUTH_FORBIDDEN');
  });

  it('rechaza un ID inválido con 400 VALIDATION_ERROR sin actualizar', async (t) => {
    const admin = createUser({ role: 'admin' });
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin });

    for (const id of [
      'abc',
      '0123456789abcdef0123456',
      '0123456789abcdef012345678',
      '0123456789abcdef0123456g',
      ' 0123456789abcdef0123456',
    ]) {
      const response = await patchWithCsrf(id, admin, VALID_BODY);

      assertError(response, 400, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, 'id');
    }

    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('rechaza cuerpos vacíos, inválidos o con campos no permitidos', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin, target });

    const cases = [
      ['body', {}],
      ['role', { role: 'admin' }],
      ['password', { password: 'clave segura' }],
      ['passwordHash', { passwordHash: 'hash' }],
      ['name', { name: 'a' }],
      ['name', { name: 123 }],
      ['email', { email: 'sin-arroba' }],
      ['email', { email: 123 }],
      ['active', { active: 'true' }],
      ['active', { active: 1 }],
      ['unknown', { unknown: 'valor' }],
    ];

    for (const [field, body] of cases) {
      const response = await patchWithCsrf(target._id, admin, body);

      assertError(response, 400, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, field);
    }

    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('responde 404 USER_NOT_FOUND para un ID válido inexistente', async (t) => {
    const admin = createUser({ role: 'admin' });
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin, target: null });

    const response = await patchWithCsrf(
      '0123456789abcdef01234567',
      admin,
      VALID_BODY,
    );

    assertError(response, 404, 'USER_NOT_FOUND');
    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('rechaza modificar un administrador con 403 FORBIDDEN', async (t) => {
    const admin = createUser({ role: 'admin' });
    const targetAdmin = createUser({ role: 'admin' });
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin, target: targetAdmin });

    const response = await patchWithCsrf(
      targetAdmin._id,
      admin,
      VALID_BODY,
    );

    assertError(response, 403, 'FORBIDDEN');
    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('responde 409 EMAIL_ALREADY_EXISTS sin actualizar', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin, target });
    t.mock.method(User, 'exists', async () => ({ _id: new mongoose.Types.ObjectId() }));

    const response = await patchWithCsrf(target._id, admin, {
      email: 'duplicado@example.com',
    });

    assertError(response, 409, 'EMAIL_ALREADY_EXISTS');
    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('convierte E11000 durante la actualización en 409', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const duplicateError = Object.assign(new Error('duplicado'), {
      code: 11000,
      keyValue: { email: 'duplicado@example.com' },
    });

    mockAuthAndTarget(t, { admin, target });
    t.mock.method(User, 'exists', async () => null);
    mockUpdateUser(t, { updateError: duplicateError });

    const response = await patchWithCsrf(target._id, admin, {
      email: 'duplicado@example.com',
    });

    assertError(response, 409, 'EMAIL_ALREADY_EXISTS');
  });

  it('responde 415 si el Content-Type no es application/json', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const update = mockUpdateUser(t);

    mockAuthAndTarget(t, { admin, target });

    const response = await patchWithCsrf(
      target._id,
      admin,
      'texto plano',
      'text/plain',
    );

    assertError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(update.spy.mock.callCount(), 0);
  });

  it('responde JSON malformado como 400 VALIDATION_ERROR en todas las variantes', async () => {
    const id = '0123456789abcdef01234567';

    for (const path of [
      `/api/users/${id}`,
      `/api/users/${id}/`,
      `/API/USERS/${id}`,
      `/API/USERS/${id}/`,
    ]) {
      const response = await request(testApp)
        .patch(path)
        .set('Content-Type', 'application/json')
        .send('{');

      assertError(response, 400, 'VALIDATION_ERROR');
    }
  });

  it('trata una codificación URL inválida como 400 VALIDATION_ERROR', async (t) => {
    const admin = createUser({ role: 'admin' });

    mockAuthAndTarget(t, { admin });

    for (const path of ['/api/users/%E0%A4%A', '/api/users/%ZZ']) {
      const response = await requestWithCsrf(
        'patch',
        path,
        admin,
        VALID_BODY,
      );

      assertError(response, 400, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, 'id');
    }
  });

  it('responde 413 PAYLOAD_TOO_LARGE en todas las variantes', async () => {
    const id = '0123456789abcdef01234567';
    const largeBody = `{"name":"${'a'.repeat(1024 * 1024 + 100)}"}`;

    for (const path of [
      `/api/users/${id}`,
      `/api/users/${id}/`,
      `/API/USERS/${id}`,
      `/API/USERS/${id}/`,
    ]) {
      const response = await request(testApp)
        .patch(path)
        .set('Content-Type', 'application/json')
        .send(largeBody);

      assertError(response, 413, 'PAYLOAD_TOO_LARGE');
    }
  });

  it('mantiene INVALID_JSON en rutas excluidas de la actualización', async () => {
    const id = '0123456789abcdef01234567';

    for (const path of [
      '/api/users',
      `/api/users/${id}/extra`,
      '/api/users-extra',
      '/api/auth/login',
    ]) {
      const response = await request(testApp)
        .patch(path)
        .set('Content-Type', 'application/json')
        .send('{');

      assertError(response, 400, 'INVALID_JSON', { noStore: false });
    }
  });

  it('responde 500 sanitizado y registra solo un mensaje técnico mínimo', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();
    const error = new Error(
      'fallo controlado con passwordHash hash-de-prueba y token privado',
    );

    error.passwordHash = 'hash-sensible';

    mockAuthAndTarget(t, { admin, target });
    mockUpdateUser(t, { updateError: error });

    const errorSpy = t.mock.method(console, 'error', () => {});

    const response = await patchWithCsrf(target._id, admin, VALID_BODY);

    assertSanitizedInternalError(response, [
      'fallo controlado',
      'hash-de-prueba',
      'hash-sensible',
      'token privado',
      target.email,
      String(target._id),
    ]);
    assert.equal(errorSpy.mock.callCount(), 1);
    assert.deepEqual(errorSpy.mock.calls[0].arguments, [
      'PATCH /api/users/:id: error interno durante la actualización de usuario',
    ]);
  });

  it('mantiene la precedencia CSRF y autenticación aprobada', async (t) => {
    const employee = createUser({ role: 'empleado' });
    const admin = createUser({ role: 'admin' });
    let currentUser = employee;

    t.mock.method(RevokedToken, 'exists', async () => null);
    t.mock.method(User, 'findById', () => createQuery(currentUser));

    const noSessionNoCsrf = await request(testApp)
      .patch('/api/users/0123456789abcdef01234567')
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(noSessionNoCsrf, 403, 'CSRF_TOKEN_MISSING');

    const anonymousCsrf = createAnonymousCsrf();
    const noSessionWithCsrf = await request(testApp)
      .patch('/api/users/0123456789abcdef01234567')
      .set(
        'Cookie',
        `${CSRF_COOKIE_NAME}=${anonymousCsrf.cookieValue}`,
      )
      .set('X-CSRF-Token', anonymousCsrf.rawToken)
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(noSessionWithCsrf, 401, 'AUTH_REQUIRED');

    const employeeResponse = await requestWithCsrf(
      'patch',
      '/api/users/0123456789abcdef01234567',
      employee,
      VALID_BODY,
    );

    assertError(employeeResponse, 403, 'AUTH_FORBIDDEN');

    currentUser = admin;

    const session = createSession(admin);
    const adminWithoutCsrf = await request(testApp)
      .patch('/api/users/0123456789abcdef01234567')
      .set('Cookie', session.cookie)
      .set('Origin', env.corsOrigin)
      .send(VALID_BODY);

    assertError(adminWithoutCsrf, 403, 'CSRF_TOKEN_MISSING');
  });

  it('PATCH /api/users, POST, PUT y DELETE no actualizan usuarios', async (t) => {
    const admin = createUser({ role: 'admin' });
    const target = createUser();

    mockAuthAndTarget(t, { admin, target });
    const update = mockUpdateUser(t);

    const patchWithoutId = await requestWithCsrf(
      'patch',
      '/api/users',
      admin,
      VALID_BODY,
    );

    assertError(patchWithoutId, 404, 'ROUTE_NOT_FOUND');

    for (const method of ['post', 'put', 'delete']) {
      const response = await requestWithCsrf(
        method,
        `/api/users/${target._id}`,
        admin,
        VALID_BODY,
      );

      assertError(response, 404, 'ROUTE_NOT_FOUND');
    }

    assert.equal(update.spy.mock.callCount(), 0);
  });
});
