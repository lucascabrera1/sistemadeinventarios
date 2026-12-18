import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after,
  afterEach,
  before,
  describe,
  it,
} from 'node:test';
import bcrypt from 'bcryptjs';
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
import {
  createAnonymousBinding,
  createCsrfToken,
  createJtiBinding,
} from '../src/utils/csrf.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const testApp = createApp();
const createdUserIds = new Set();
const ITEM_KEYS = ['_id', 'active', 'email', 'name', 'role'];
const INTERNAL_ERROR_BODY = {
  error: {
    message: 'Error interno del servidor',
    code: 'INTERNAL_ERROR',
  },
};

const createUserDocument = ({
  id,
  email,
  name = 'Usuario de prueba',
  role = 'empleado',
  active = true,
  createdAt = new Date('2026-01-01T00:00:00.000Z'),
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

const createAnonymousCsrf = () =>
  createCsrfToken(createAnonymousBinding(), env.csrfSecret);

const postAs = (user, body) => {
  const session = createSession(user);
  const csrf = createCsrf(session.jti);

  return request(testApp)
    .post('/api/users')
    .set(
      'Cookie',
      `${session.cookie}; ${CSRF_COOKIE_NAME}=${csrf.cookieValue}`,
    )
    .set('X-CSRF-Token', csrf.rawToken)
    .set('Origin', env.corsOrigin)
    .send(body);
};

const postWithoutCsrf = (user, body) => {
  const session = createSession(user);

  return request(testApp)
    .post('/api/users')
    .set('Cookie', session.cookie)
    .set('Origin', env.corsOrigin)
    .send(body);
};

const uniquePrefix = () => `users-d51c-${randomUUID()}`;

const uniqueBody = (overrides = {}) => {
  const prefix = uniquePrefix();

  return {
    name: 'Empleado de prueba',
    email: `${prefix}@example.com`,
    password: 'clave segura 123',
    ...overrides,
  };
};

const assertNoStore = (response) => {
  assert.equal(response.headers['cache-control'], 'no-store');
};

const assertError = (response, status, code) => {
  assert.equal(response.status, status);
  assertNoStore(response);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.equal(response.body.error.code, code);
};

const assertSanitizedInternalError = (response, sensitiveValues = []) => {
  assert.equal(response.status, 500);
  assertNoStore(response);
  assert.deepEqual(response.body, INTERNAL_ERROR_BODY);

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
  assert.doesNotMatch(serialized, /Mongo(?:DB|Server|ose)?Error/);
  assert.doesNotMatch(serialized, /Error:\s/);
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

describe('POST /api/users con MongoDB real', () => {
  it('inicializa el índice único de email existente', async () => {
    const indexes = await User.collection.indexes();
    const emailIndex = indexes.find(
      (index) => index.key?.email === 1,
    );

    assert.ok(emailIndex, 'Debe existir el índice de email');
    assert.equal(emailIndex.unique, true);
  });

  it('crea un empleado, normaliza datos, hashea con costo 12 y responde 201', async () => {
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const body = uniqueBody({
      name: '  José   Pérez  ',
      email: `  ${uniquePrefix()}@Example.COM  `,
      password: '  clave segura 123  ',
    });

    const response = await postAs(admin, body);

    assert.equal(response.status, 201);
    assertNoStore(response);
    assert.deepEqual(Object.keys(response.body), ['data']);
    assert.deepEqual(
      Object.keys(response.body.data).sort(),
      ITEM_KEYS,
    );
    assert.equal(response.body.data.name, 'José   Pérez');
    assert.equal(
      response.body.data.email,
      body.email.trim().toLowerCase(),
    );
    assert.equal(response.body.data.role, 'empleado');
    assert.equal(response.body.data.active, true);
    assert.equal(
      response.headers.location,
      `/api/users/${response.body.data._id}`,
    );

    createdUserIds.add(response.body.data._id);

    const created = await User.findById(response.body.data._id)
      .select('+passwordHash')
      .lean();

    assert.ok(created);
    assert.equal(created.email, body.email.trim().toLowerCase());
    assert.equal(created.name, 'José   Pérez');
    assert.equal(created.role, 'empleado');
    assert.equal(created.active, true);
    assert.equal(bcrypt.getRounds(created.passwordHash), 12);
    assert.equal(
      await bcrypt.compare(body.password, created.passwordHash),
      true,
    );
    assert.equal(
      await bcrypt.compare(body.password.trim(), created.passwordHash),
      false,
    );
    assert.equal(
      JSON.stringify(response.body).includes('passwordHash'),
      false,
    );
    assert.equal(JSON.stringify(response.body).includes('createdAt'), false);
    assert.equal(JSON.stringify(response.body).includes('updatedAt'), false);
  });

  it('rechaza datos inválidos con 400 y no crea usuarios', async () => {
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const prefix = uniquePrefix();
    const invalidBodies = [
      ['name', { name: 'a', email: `${prefix}-name@example.com`, password: 'clave segura 123' }],
      ['email', { name: 'Nombre válido', email: 'sin-arroba', password: 'clave segura 123' }],
      ['password', { name: 'Nombre válido', email: `${prefix}-password@example.com`, password: 'corta' }],
      ['role', { name: 'Nombre válido', email: `${prefix}-role@example.com`, password: 'clave segura 123', role: 'admin' }],
      ['active', { name: 'Nombre válido', email: `${prefix}-active@example.com`, password: 'clave segura 123', active: false }],
    ];

    for (const [field, body] of invalidBodies) {
      const response = await postAs(admin, body);

      assert.equal(response.status, 400, field);
      assertNoStore(response);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR', field);
      assert.equal(response.body.error.details[0].field, field);

      const normalizedEmail = String(body.email).trim().toLowerCase();

      assert.equal(
        await User.countDocuments({ email: normalizedEmail }),
        0,
        field,
      );
    }
  });

  it('rechaza duplicados activos e inactivos usando el email normalizado', async () => {
    const prefix = uniquePrefix();
    const [admin, activeUser, inactiveUser] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-active@example.com`,
        name: 'Titular activo',
      },
      {
        email: `${prefix}-inactive@example.com`,
        name: 'Titular inactivo',
        active: false,
      },
    ]);

    const activeResponse = await postAs(admin, {
      name: 'Otro nombre',
      email: `  ${prefix.toUpperCase()}-ACTIVE@EXAMPLE.COM  `,
      password: 'clave segura 123',
    });

    assertError(activeResponse, 409, 'EMAIL_ALREADY_EXISTS');
    assert.equal(
      activeResponse.body.error.message.includes(activeUser.email),
      false,
    );

    const inactiveResponse = await postAs(admin, {
      name: 'Otro nombre',
      email: `  ${prefix}-INACTIVE@example.com  `,
      password: 'clave segura 123',
    });

    assertError(inactiveResponse, 409, 'EMAIL_ALREADY_EXISTS');
    assert.equal(
      inactiveResponse.body.error.message.includes(inactiveUser.email),
      false,
    );

    assert.equal(
      await User.countDocuments({ email: `${prefix}-active@example.com` }),
      1,
    );
    assert.equal(
      await User.countDocuments({ email: `${prefix}-inactive@example.com` }),
      1,
    );
  });

  it('resuelve correctamente dos creaciones concurrentes con el mismo email', async () => {
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const body = uniqueBody();
    const normalizedEmail = body.email.trim().toLowerCase();

    const responses = await Promise.all([
      postAs(admin, body),
      postAs(admin, body),
    ]);
    const statuses = responses.map((response) => response.status).sort();

    assert.deepEqual(statuses, [201, 409]);

    for (const response of responses) {
      assertNoStore(response);
      assert.equal(
        JSON.stringify(response.body).includes('passwordHash'),
        false,
      );
    }

    const successResponse = responses.find(
      (response) => response.status === 201,
    );
    const conflictResponse = responses.find(
      (response) => response.status === 409,
    );

    assert.ok(successResponse);
    assert.ok(conflictResponse);
    assert.equal(
      conflictResponse.body.error.code,
      'EMAIL_ALREADY_EXISTS',
    );

    const users = await User.find({ email: normalizedEmail }).lean();

    assert.equal(users.length, 1);
    assert.equal(
      String(users[0]._id),
      successResponse.body.data._id,
    );

    createdUserIds.add(String(users[0]._id));
  });

  it('conserva la precedencia aprobada de CSRF y autenticación', async () => {
    const [admin, employee] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${uniquePrefix()}-employee@example.com`,
        role: 'empleado',
      },
    ]);
    const body = uniqueBody();

    const noSessionNoCsrf = await request(testApp)
      .post('/api/users')
      .set('Origin', env.corsOrigin)
      .send(body);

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
      .send(body);

    assertError(noSessionWithCsrf, 401, 'AUTH_REQUIRED');

    const employeeResponse = await postAs(employee, body);

    assertError(employeeResponse, 403, 'AUTH_FORBIDDEN');

    const adminWithoutCsrf = await postWithoutCsrf(admin, body);

    assertError(adminWithoutCsrf, 403, 'CSRF_TOKEN_MISSING');

    assert.equal(
      await User.countDocuments({ email: body.email }),
      0,
    );
  });

  it('responde 500 sanitizado ante un fallo controlado de creación', async (t) => {
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const body = uniqueBody();
    const error = new Error(
      `fallo controlado con passwordHash y ${body.email}`,
    );

    t.mock.method(console, 'error', () => {});
    t.mock.method(User, 'create', async () => {
      throw error;
    });

    const response = await postAs(admin, body);

    assertSanitizedInternalError(response, [
      'fallo controlado',
      body.email,
      body.password,
      'passwordHash',
      'hash-de-prueba',
    ]);
    assert.equal(
      await User.countDocuments({ email: body.email }),
      0,
    );
  });

  it('HEAD no ejecuta la creación y PUT/PATCH/DELETE no escriben', async (t) => {
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const createSpy = t.mock.method(User, 'create', async () => {
      throw new Error('No debe crearse un usuario');
    });
    const beforeCount = await User.countDocuments({});

    const headResponse = await request(testApp)
      .head('/api/users')
      .set('Cookie', createSession(admin).cookie);

    assert.equal(headResponse.status, 200);
    assertNoStore(headResponse);

    for (const method of ['put', 'patch', 'delete']) {
      const session = createSession(admin);
      const csrf = createCsrf(session.jti);
      const response = await request(testApp)
        [method]('/api/users')
        .set(
          'Cookie',
          `${session.cookie}; ${CSRF_COOKIE_NAME}=${csrf.cookieValue}`,
        )
        .set('X-CSRF-Token', csrf.rawToken)
        .set('Origin', env.corsOrigin)
        .send(uniqueBody());

      assertError(response, 404, 'ROUTE_NOT_FOUND');
    }

    assert.equal(createSpy.mock.callCount(), 0);
    assert.equal(await User.countDocuments({}), beforeCount);
  });

  it('aplica 400 VALIDATION_ERROR y no-store a JSON malformado en POST', async () => {
    const response = await request(testApp)
      .post('/api/users')
      .set('Content-Type', 'application/json')
      .send('{');

    assertError(response, 400, 'VALIDATION_ERROR');
  });
});
