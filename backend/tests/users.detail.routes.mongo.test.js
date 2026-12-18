import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after,
  afterEach,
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
import { signSessionToken } from '../src/services/session-token.service.js';
import { createCsrfToken, createJtiBinding } from '../src/utils/csrf.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const testApp = createApp();
const createdUserIds = new Set();
const BASE_DATE = new Date('2026-01-01T00:00:00.000Z');
const ITEM_KEYS = ['_id', 'active', 'email', 'name', 'role'];

const createUserDocument = ({
  id,
  email,
  name = 'Usuario de prueba',
  role = 'empleado',
  active = true,
  createdAt = BASE_DATE,
  ...extra
}) => ({
  _id: id ?? new mongoose.Types.ObjectId(),
  name,
  email,
  passwordHash: 'hash-de-prueba',
  role,
  active,
  createdAt,
  updatedAt: createdAt,
  internalNote: 'nota-interna',
  ...extra,
});

const insertUsers = async (specs) => {
  const documents = specs.map((spec) => createUserDocument(spec));

  await User.collection.insertMany(documents);

  for (const document of documents) {
    createdUserIds.add(String(document._id));
  }

  return documents;
};

const cleanupCreatedUsers = async () => {
  const ids = [...createdUserIds];

  createdUserIds.clear();

  for (const id of ids) {
    await User.deleteOne({ _id: id });
  }
};

const createSession = (user) => {
  const { token, jti } = signSessionToken({ userId: user._id });

  return {
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    jti,
  };
};

const createCsrf = (jti) =>
  createCsrfToken(createJtiBinding(jti), env.csrfSecret);

const sessionCookie = (user) => createSession(user).cookie;

const getDetail = (id, user = null, query = null) => {
  const requestBuilder = request(testApp).get(`/api/users/${id}`);

  if (query) {
    requestBuilder.query(query);
  }

  if (user) {
    requestBuilder.set('Cookie', sessionCookie(user));
  }

  return requestBuilder;
};

const requestWithCsrf = (method, id, user) => {
  const session = createSession(user);
  const csrf = createCsrf(session.jti);

  return request(testApp)
    [method](`/api/users/${id}`)
    .set(
      'Cookie',
      `${session.cookie}; ${CSRF_COOKIE_NAME}=${csrf.cookieValue}`,
    )
    .set('X-CSRF-Token', csrf.rawToken)
    .set('Origin', env.corsOrigin);
};

const uniquePrefix = () => `users-d51b-${randomUUID()}`;

const assertNoStore = (response) => {
  assert.equal(response.headers['cache-control'], 'no-store');
};

const assertUserContract = (user, document) => {
  assert.deepEqual(Object.keys(user).sort(), ITEM_KEYS);
  assert.equal(typeof user._id, 'string');
  assert.match(user._id, /^[0-9a-f]{24}$/);
  assert.equal(user._id, String(document._id).toLowerCase());
  assert.equal(user.name, document.name);
  assert.equal(user.email, document.email);
  assert.equal(user.role, document.role);
  assert.equal(user.active, document.active);
};

const INTERNAL_ERROR_BODY = {
  error: {
    message: 'Error interno del servidor',
    code: 'INTERNAL_ERROR',
  },
};

const assertSanitizedInternalError = (response, sensitiveValues = []) => {
  assert.equal(response.status, 500);
  assertNoStore(response);
  assert.deepEqual(response.body, INTERNAL_ERROR_BODY);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.deepEqual(
    Object.keys(response.body.error).sort(),
    ['code', 'message'],
  );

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
    /"(?:details|name|stack|passwordHash|token|jwt)"/i,
  );
  assert.doesNotMatch(serialized, /Mongo(?:DB|Server|ose)?Error/);
  assert.doesNotMatch(serialized, /Error:\s/);
  assert.doesNotMatch(serialized, /\bat\s+[^\s]+\s+\(/);
  assert.doesNotMatch(
    serialized,
    /[A-Za-z]:\\|\/Users\/|\/home\/|\/var\/|node_modules/,
  );
};

before(async () => {
  await connectTestDB();
  await User.init();
});

afterEach(async () => {
  await cleanupCreatedUsers();
});

after(async () => {
  try {
    await cleanupCreatedUsers();
  } finally {
    await disconnectTestDB();
  }
});

describe('GET /api/users/:id con MongoDB real', () => {
  it('devuelve 200 con los cinco campos, sin datos sensibles y no-store', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
        name: 'Usuario objetivo',
      },
    ]);

    const response = await getDetail(String(target._id), admin);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.deepEqual(Object.keys(response.body), ['data']);
    assertUserContract(response.body.data, target);

    const serialized = JSON.stringify(response.body);
    assert.equal(serialized.includes('passwordHash'), false);
    assert.equal(serialized.includes('internalNote'), false);
    assert.equal(serialized.includes('createdAt'), false);
    assert.equal(serialized.includes('updatedAt'), false);
  });

  it('permite consultar un usuario inactivo y conserva active false', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-inactive@example.com`,
        active: false,
      },
    ]);

    const response = await getDetail(String(target._id), admin);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, target);
    assert.equal(response.body.data.active, false);
  });

  it('permite consultar otro administrador', async () => {
    const prefix = uniquePrefix();
    const [admin, otherAdmin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-other-admin@example.com`,
        role: 'admin',
      },
    ]);

    const response = await getDetail(String(otherAdmin._id), admin);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, otherAdmin);
    assert.equal(response.body.data.role, 'admin');
  });

  it('permite consultar la propia cuenta', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    const response = await getDetail(String(admin._id), admin);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, admin);
  });

  it('normaliza el identificador solicitado a minúsculas', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const upperCaseId = String(target._id).toUpperCase();

    const response = await getDetail(upperCaseId, admin);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.equal(response.body.data._id, String(target._id).toLowerCase());
  });

  it('ignora parámetros de consulta adicionales', async (t) => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const spy = t.mock.method(User, 'findById');

    const response = await getDetail(String(target._id), admin, {
      search: 'ignorado',
      page: '2',
      limit: '1',
      unknown: 'valor',
    });

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, target);

    const detailCalls = spy.mock.calls.filter(
      (call) => String(call.arguments[0]) === String(target._id),
    );

    assert.equal(detailCalls.length, 1);
    assert.equal(spy.mock.calls.length, 2);
  });

  it('realiza una sola consulta de detalle y ninguna consulta adicional', async (t) => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const spy = t.mock.method(User, 'findById');

    const response = await getDetail(String(target._id), admin);

    assert.equal(response.status, 200);
    const detailCalls = spy.mock.calls.filter(
      (call) => String(call.arguments[0]) === String(target._id),
    );

    assert.equal(detailCalls.length, 1);
    assert.equal(spy.mock.calls.length, 2);
  });

  it('HEAD devuelve encabezados, no devuelve cuerpo y respeta auth y validación', async (t) => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const spy = t.mock.method(User, 'findById');

    const okResponse = await request(testApp)
      .head(`/api/users/${target._id}`)
      .set('Cookie', sessionCookie(admin));

    assert.equal(okResponse.status, 200);
    assertNoStore(okResponse);
    assert.equal(okResponse.text, undefined);
    assert.deepEqual(okResponse.body, {});

    const detailCalls = spy.mock.calls.filter(
      (call) => String(call.arguments[0]) === String(target._id),
    );

    assert.equal(detailCalls.length, 1);

    const unauthorizedResponse = await request(testApp).head(
      `/api/users/${target._id}`,
    );

    assert.equal(unauthorizedResponse.status, 401);
    assertNoStore(unauthorizedResponse);

    const invalidResponse = await request(testApp)
      .head('/api/users/abc')
      .set('Cookie', sessionCookie(admin));

    assert.equal(invalidResponse.status, 400);
    assertNoStore(invalidResponse);
  });

  it('rechaza IDs inválidos con 400 y no consulta el detalle', async (t) => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const spy = t.mock.method(User, 'findById');
    const invalidIds = [
      '0123456789abcdef0123456',
      '0123456789abcdef012345678',
      '0123456789abcdef0123456g',
      ' 0123456789abcdef0123456',
      '0123456789abcdef0123456 ',
      '0123 56789abcdef01234567',
    ];

    for (const id of invalidIds) {
      const response = await request(testApp)
        .get(`/api/users/${encodeURIComponent(id)}`)
        .set('Cookie', sessionCookie(admin));

      assert.equal(response.status, 400, id);
      assert.equal(response.body.error.code, 'BAD_REQUEST', id);
      assertNoStore(response);
    }

    for (const call of spy.mock.calls) {
      assert.equal(String(call.arguments[0]), String(admin._id));
    }
  });

  it('trata una codificación URL inválida como 400 BAD_REQUEST', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    for (const path of ['/api/users/%E0%A4%A', '/api/users/%ZZ']) {
      const response = await request(testApp)
        .get(path)
        .set('Cookie', sessionCookie(admin));

      assert.equal(response.status, 400, path);
      assert.equal(response.body.error.code, 'BAD_REQUEST', path);
      assertNoStore(response);
    }
  });

  it('aplica no-store a JSON malformado en /api/users', async () => {
    const response = await request(testApp)
      .post('/api/users')
      .set('Content-Type', 'application/json')
      .send('{');

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assertNoStore(response);
  });

  it('aplica no-store al preflight CORS de /api/users', async () => {
    const response = await request(testApp)
      .options('/api/users')
      .set('Origin', env.corsOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'X-CSRF-Token');

    assert.equal(response.status, 204);
    assertNoStore(response);
    assert.equal(response.headers['access-control-allow-origin'], env.corsOrigin);
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
  });

  it('aplica autenticación y autorización antes de validar el ID', async () => {
    const prefix = uniquePrefix();
    const [employee] = await insertUsers([
      {
        email: `${prefix}-employee@example.com`,
        role: 'empleado',
      },
    ]);

    const noSessionResponse = await request(testApp).get('/api/users/abc');

    assert.equal(noSessionResponse.status, 401);
    assert.equal(noSessionResponse.body.error.code, 'AUTH_REQUIRED');
    assertNoStore(noSessionResponse);

    const forbiddenResponse = await request(testApp)
      .get('/api/users/abc')
      .set('Cookie', sessionCookie(employee));

    assert.equal(forbiddenResponse.status, 403);
    assert.equal(forbiddenResponse.body.error.code, 'AUTH_FORBIDDEN');
    assertNoStore(forbiddenResponse);
  });

  it('responde 404 NOT_FOUND para un ObjectId válido inexistente', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const missingId = new mongoose.Types.ObjectId();

    const response = await getDetail(String(missingId), admin);

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
    assert.equal(response.body.data, undefined);
    assertNoStore(response);
  });

  it('responde 401 sin sesión, con no-store y sin consultar el detalle', async (t) => {
    const prefix = uniquePrefix();
    const [, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const spy = t.mock.method(User, 'findById');

    const response = await getDetail(String(target._id));

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assertNoStore(response);
    assert.equal(spy.mock.calls.length, 0);
  });

  it('responde 403 a un empleado, con no-store y sin revelar el usuario', async (t) => {
    const prefix = uniquePrefix();
    const [employee, target] = await insertUsers([
      {
        email: `${prefix}-employee@example.com`,
        role: 'empleado',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const spy = t.mock.method(User, 'findById');

    const response = await getDetail(String(target._id), employee);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'AUTH_FORBIDDEN');
    assertNoStore(response);
    assert.equal(JSON.stringify(response.body).includes(target.email), false);

    for (const call of spy.mock.calls) {
      assert.equal(String(call.arguments[0]), String(employee._id));
    }
  });

  it('responde 500 INTERNAL_ERROR ante un error controlado de MongoDB', async (t) => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const originalFindById = User.findById;
    let callCount = 0;

    t.mock.method(console, 'error', () => {});
    t.mock.method(User, 'findById', function mockedFindById(...args) {
      callCount += 1;

      if (callCount === 1) {
        return originalFindById.call(User, ...args);
      }

      throw new Error('fallo controlado de MongoDB');
    });

    const response = await getDetail(String(target._id), admin);

    assertSanitizedInternalError(response, [
      'fallo controlado de MongoDB',
      String(target._id),
      target.name,
      target.email,
      target.role,
      target.passwordHash,
      'hash-de-prueba',
      'internalNote',
      'nota-interna',
      admin.email,
    ]);
  });

  it('responde 500 ante datos incompatibles y no los expone', async (t) => {
    const prefix = uniquePrefix();
    const [admin, incompatible] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-incompatible@example.com`,
        active: 'true',
      },
    ]);

    t.mock.method(console, 'error', () => {});

    const response = await getDetail(String(incompatible._id), admin);

    assertSanitizedInternalError(response, [
      String(incompatible._id),
      incompatible.name,
      incompatible.email,
      incompatible.role,
      incompatible.passwordHash,
      'hash-de-prueba',
      'internalNote',
      'nota-interna',
      'formato válido',
      admin.email,
    ]);
  });

  it('aplica no-store a métodos no permitidos con CSRF válido y no escribe', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    for (const method of ['post', 'put', 'delete']) {
      const response = await requestWithCsrf(
        method,
        String(target._id),
        admin,
      );

      assert.equal(response.status, 404, method);
      assert.equal(response.body.error.code, 'ROUTE_NOT_FOUND', method);
      assertNoStore(response);
    }

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('aplica no-store a rechazos CSRF en /api/users', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    const response = await request(testApp)
      .post('/api/users')
      .set('Cookie', sessionCookie(admin));

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
    assertNoStore(response);
  });

  it('aplica no-store a rutas inexistentes bajo /api/users', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);

    const response = await request(testApp)
      .get(`/api/users/${target._id}/extra`)
      .set('Cookie', sessionCookie(admin));

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'ROUTE_NOT_FOUND');
    assertNoStore(response);
  });

  it('un empleado que pasa a administrador obtiene acceso con el rol actual', async () => {
    const prefix = uniquePrefix();
    const [employee, target] = await insertUsers([
      {
        email: `${prefix}-promoted@example.com`,
        role: 'empleado',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const cookie = sessionCookie(employee);

    await User.updateOne(
      { _id: employee._id },
      { $set: { role: 'admin' } },
    );

    const response = await request(testApp)
      .get(`/api/users/${target._id}`)
      .set('Cookie', cookie);

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, target);
  });

  it('un administrador que pasa a empleado pierde acceso con el rol actual', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-demoted@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const cookie = sessionCookie(admin);

    await User.updateOne(
      { _id: admin._id },
      { $set: { role: 'empleado' } },
    );

    const response = await request(testApp)
      .get(`/api/users/${target._id}`)
      .set('Cookie', cookie);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'AUTH_FORBIDDEN');
    assertNoStore(response);
  });

  it('no modifica el documento consultado', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
    ]);
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    const response = await getDetail(String(target._id), admin);

    assert.equal(response.status, 200);
    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
    assert.equal(afterUpdate.passwordHash, 'hash-de-prueba');
  });

  it('aísla respuestas concurrentes para usuarios distintos', async () => {
    const prefix = uniquePrefix();
    const [admin, firstTarget, secondTarget] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-first@example.com`,
      },
      {
        email: `${prefix}-second@example.com`,
      },
    ]);

    const [firstResponse, secondResponse] = await Promise.all([
      getDetail(String(firstTarget._id), admin),
      getDetail(String(secondTarget._id), admin),
    ]);

    assert.equal(firstResponse.status, 200);
    assert.equal(secondResponse.status, 200);
    assertNoStore(firstResponse);
    assertNoStore(secondResponse);
    assertUserContract(firstResponse.body.data, firstTarget);
    assertUserContract(secondResponse.body.data, secondTarget);
    assert.notEqual(
      firstResponse.body.data._id,
      secondResponse.body.data._id,
    );
  });
});
