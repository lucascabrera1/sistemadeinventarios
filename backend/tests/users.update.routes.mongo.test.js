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

const createAnonymousCsrf = () =>
  createCsrfToken(createAnonymousBinding(), env.csrfSecret);

const sessionCookie = (user) => createSession(user).cookie;

const patchUser = (id, user, body, { contentType = 'application/json' } = {}) => {
  const session = createSession(user);
  const csrf = createCsrf(session.jti);
  const requestBuilder = request(testApp)
    .patch(`/api/users/${id}`)
    .set(
      'Cookie',
      `${session.cookie}; ${CSRF_COOKIE_NAME}=${csrf.cookieValue}`,
    )
    .set('X-CSRF-Token', csrf.rawToken)
    .set('Origin', env.corsOrigin);

  if (contentType !== null) {
    requestBuilder.set('Content-Type', contentType);
  }

  if (body !== undefined) {
    requestBuilder.send(body);
  }

  return requestBuilder;
};

const uniquePrefix = () => `users-d51d-${randomUUID()}`;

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

const assertError = (response, status, code) => {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.equal(response.body.error.code, code);
  assert.equal(typeof response.body.error.message, 'string');
  assert.notEqual(response.body.error.message.length, 0);
  assertNoStore(response);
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

describe('PATCH /api/users/:id con MongoDB real', () => {
  it('actualiza nombre, email y estado, y conserva rol y contraseña', async () => {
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

    const response = await patchUser(String(target._id), admin, {
      name: '  Nombre Actualizado  ',
      email: `  ${prefix}-NUEVO@EXAMPLE.COM  `,
      active: false,
    });

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.deepEqual(Object.keys(response.body), ['data']);
    assert.deepEqual(Object.keys(response.body.data).sort(), ITEM_KEYS);
    assertUserContract(response.body.data, {
      ...target,
      name: 'Nombre Actualizado',
      email: `${prefix}-nuevo@example.com`,
      active: false,
    });
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
    assert.equal(JSON.stringify(response.body).includes('internalNote'), false);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.equal(afterUpdate.name, 'Nombre Actualizado');
    assert.equal(afterUpdate.email, `${prefix}-nuevo@example.com`);
    assert.equal(afterUpdate.role, 'empleado');
    assert.equal(afterUpdate.active, false);
    assert.equal(afterUpdate.passwordHash, beforeUpdate.passwordHash);
    assert.equal(afterUpdate.internalNote, 'nota-interna');
    assert.equal(
      afterUpdate.createdAt.toISOString(),
      beforeUpdate.createdAt.toISOString(),
    );
    assert.ok(afterUpdate.updatedAt > beforeUpdate.updatedAt);
  });

  it('permite actualizar un empleado inactivo y reactivarlo', async () => {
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

    const nameResponse = await patchUser(String(target._id), admin, {
      name: 'Inactivo Actualizado',
    });

    assert.equal(nameResponse.status, 200);
    assertNoStore(nameResponse);
    assert.equal(nameResponse.body.data.name, 'Inactivo Actualizado');
    assert.equal(nameResponse.body.data.active, false);

    const activeResponse = await patchUser(String(target._id), admin, {
      active: true,
    });

    assert.equal(activeResponse.status, 200);
    assertNoStore(activeResponse);
    assert.equal(activeResponse.body.data.active, true);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.equal(afterUpdate.name, 'Inactivo Actualizado');
    assert.equal(afterUpdate.active, true);
    assert.equal(afterUpdate.role, 'empleado');
  });

  it('devuelve el usuario actual y conserva updatedAt cuando no hay cambios reales', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-noop@example.com`,
        name: 'Usuario Sin Cambios',
      },
    ]);
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    const response = await patchUser(String(target._id), admin, {
      name: '  Usuario Sin Cambios  ',
      email: `  ${prefix}-NOOP@EXAMPLE.COM  `,
      active: true,
    });

    assert.equal(response.status, 200);
    assertNoStore(response);
    assertUserContract(response.body.data, target);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('rechaza modificar a otro administrador y no escribe', async () => {
    const prefix = uniquePrefix();
    const [admin, targetAdmin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target-admin@example.com`,
        role: 'admin',
        active: false,
      },
    ]);
    const beforeUpdate = await User.collection.findOne({
      _id: targetAdmin._id,
    });

    const response = await patchUser(String(targetAdmin._id), admin, {
      name: 'No Permitido',
      active: true,
    });

    assertError(response, 403, 'FORBIDDEN');

    const afterUpdate = await User.collection.findOne({
      _id: targetAdmin._id,
    });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('responde 404 USER_NOT_FOUND para un ID válido inexistente', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const missingId = new mongoose.Types.ObjectId();

    const response = await patchUser(String(missingId), admin, {
      name: 'No Existe',
    });

    assertError(response, 404, 'USER_NOT_FOUND');
  });

  it('rechaza IDs inválidos con 400 VALIDATION_ERROR', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    for (const id of [
      'abc',
      '0123456789abcdef0123456',
      '0123456789abcdef012345678',
      '0123456789abcdef0123456g',
      ' 0123456789abcdef0123456',
    ]) {
      const response = await patchUser(id, admin, {
        name: 'No Válido',
      });

      assertError(response, 400, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, 'id');
    }
  });

  it('rechaza cuerpos vacíos, inválidos o con campos no permitidos sin escribir', async () => {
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
      const response = await patchUser(String(target._id), admin, body);

      assertError(response, 400, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, field);
    }

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('rechaza un email duplicado sin escribir', async () => {
    const prefix = uniquePrefix();
    const [admin, target, duplicate] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
      },
      {
        email: `${prefix}-duplicate@example.com`,
        active: false,
      },
    ]);
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    const response = await patchUser(String(target._id), admin, {
      email: `  ${duplicate.email.toUpperCase()}  `,
    });

    assertError(response, 409, 'EMAIL_ALREADY_EXISTS');

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('conserva cambios concurrentes en campos distintos', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-concurrent@example.com`,
      },
    ]);

    const [nameResponse, activeResponse] = await Promise.all([
      patchUser(String(target._id), admin, {
        name: 'Nombre Concurrente',
      }),
      patchUser(String(target._id), admin, {
        active: false,
      }),
    ]);

    assert.equal(nameResponse.status, 200);
    assert.equal(activeResponse.status, 200);
    assertNoStore(nameResponse);
    assertNoStore(activeResponse);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.equal(afterUpdate.name, 'Nombre Concurrente');
    assert.equal(afterUpdate.active, false);
    assert.equal(afterUpdate.role, 'empleado');
    assert.equal(afterUpdate.passwordHash, 'hash-de-prueba');
  });

  it('aplica el índice único ante dos actualizaciones concurrentes al mismo email', async () => {
    const prefix = uniquePrefix();
    const [admin, first, second] = await insertUsers([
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
    const sharedEmail = `${prefix}-shared@example.com`;

    const responses = await Promise.all([
      patchUser(String(first._id), admin, { email: sharedEmail }),
      patchUser(String(second._id), admin, { email: sharedEmail }),
    ]);
    const statuses = responses.map((response) => response.status).sort();

    assert.deepEqual(statuses, [200, 409]);

    const withSharedEmail = await User.countDocuments({
      email: sharedEmail,
    });

    assert.equal(withSharedEmail, 1);
  });

  it('responde 500 sanitizado ante un fallo de actualización', async (t) => {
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
    const error = new Error(
      'fallo controlado con passwordHash hash-de-prueba y token privado',
    );

    error.passwordHash = 'hash-sensible';

    t.mock.method(console, 'error', () => {});
    t.mock.method(User, 'findOneAndUpdate', () => {
      throw error;
    });

    const response = await patchUser(String(target._id), admin, {
      name: 'Fallo Controlado',
    });

    assertSanitizedInternalError(response, [
      'fallo controlado',
      'hash-de-prueba',
      'hash-sensible',
      'token privado',
      target.email,
      String(target._id),
    ]);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('aplica 400 VALIDATION_ERROR y 413 PAYLOAD_TOO_LARGE antes de autenticar', async () => {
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
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    const malformed = await request(testApp)
      .patch(`/api/users/${target._id}`)
      .set('Content-Type', 'application/json')
      .send('{');

    assertError(malformed, 400, 'VALIDATION_ERROR');

    const large = await request(testApp)
      .patch(`/api/users/${target._id}`)
      .set('Content-Type', 'application/json')
      .send(`{"name":"${'a'.repeat(1024 * 1024 + 100)}"}`);

    assertError(large, 413, 'PAYLOAD_TOO_LARGE');

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('responde 415 sanitizado para un charset no soportado en PATCH', async () => {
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

    const response = await patchUser(
      String(target._id),
      admin,
      JSON.stringify({ name: 'No Debe Escribirse' }),
      { contentType: 'application/json; charset=iso-8859-1' },
    );

    assertError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');
    assert.deepEqual(Object.keys(response.body.error).sort(), [
      'code',
      'message',
    ]);
    assert.doesNotMatch(
      JSON.stringify(response.body),
      /iso-8859|body-parser|node_modules|Error:\s|\bat\s+[^\s]+\s+\(/i,
    );

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('acepta charset=utf-8 y mantiene 415 para text/plain', async () => {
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

    const utf8Response = await patchUser(
      String(target._id),
      admin,
      JSON.stringify({ name: 'Nombre UTF-8' }),
      { contentType: 'application/json; charset=utf-8' },
    );

    assert.equal(utf8Response.status, 200);
    assertNoStore(utf8Response);
    assert.equal(utf8Response.body.data.name, 'Nombre UTF-8');

    const beforePlain = await User.collection.findOne({ _id: target._id });
    const plainResponse = await patchUser(
      String(target._id),
      admin,
      'texto plano',
      { contentType: 'text/plain' },
    );

    assertError(plainResponse, 415, 'UNSUPPORTED_MEDIA_TYPE');

    const afterPlain = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterPlain, beforePlain);
  });

  it('responde 415 cuando falta Content-Type en PATCH de actualización', async () => {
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

    const response = await patchUser(
      String(target._id),
      admin,
      undefined,
      { contentType: null },
    );

    assertError(response, 415, 'UNSUPPORTED_MEDIA_TYPE');

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('rechaza cuerpos JSON null, arrays y primitivos sin escribir', async () => {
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

    for (const body of ['null', '[]', '"texto"', '123', 'true']) {
      const response = await patchUser(String(target._id), admin, body);

      assertError(response, 400, 'VALIDATION_ERROR');
    }

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('acepta los límites exactos de nombre y email', async () => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-limits@example.com`,
      },
    ]);
    const minName = 'ab';
    const maxName = 'a'.repeat(80);
    const maxEmailLocalPart =
      `${prefix.replace(/-/g, '')}${'a'.repeat(242)}`.slice(0, 242);
    const maxEmail = `${maxEmailLocalPart}@example.com`;

    assert.equal(maxEmail.length, 254);

    for (const body of [{ name: minName }, { name: maxName }]) {
      const response = await patchUser(String(target._id), admin, body);

      assert.equal(response.status, 200);
      assertNoStore(response);
      assert.equal(response.body.data.name, body.name);
    }

    const emailResponse = await patchUser(String(target._id), admin, {
      email: maxEmail,
    });

    assert.equal(emailResponse.status, 200);
    assertNoStore(emailResponse);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.equal(afterUpdate.name, maxName);
    assert.equal(afterUpdate.email, maxEmail);
  });

  it('normaliza un ID hexadecimal en mayúsculas y acepta barra final', async () => {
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
    const upperCasePath = `${String(target._id).toUpperCase()}/`;

    const response = await patchUser(upperCasePath, admin, {
      name: 'ID en Mayúsculas',
    });

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.equal(response.body.data._id, String(target._id).toLowerCase());
    assert.equal(response.body.data.name, 'ID en Mayúsculas');

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.equal(afterUpdate.name, 'ID en Mayúsculas');
  });

  it('mantiene el comportamiento anterior de charset en POST /api/users', async (t) => {
    t.mock.method(console, 'error', () => {});

    const response = await request(testApp)
      .post('/api/users')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send(JSON.stringify({ name: 'No Procesado' }));

    assertSanitizedInternalError(response, ['iso-8859-1']);
  });

  it('no escribe si el documento recuperado no cumple la lista blanca', async (t) => {
    const prefix = uniquePrefix();
    const [admin, target] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-target@example.com`,
        active: 'true',
      },
    ]);
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    t.mock.method(console, 'error', () => {});

    const response = await patchUser(String(target._id), admin, {
      name: 'No Debe Escribirse',
    });

    assertSanitizedInternalError(response, [
      target.email,
      String(target._id),
    ]);

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });

  it('exige autenticación y CSRF con la precedencia aprobada', async () => {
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
    const anonymousCsrf = createAnonymousCsrf();
    const beforeUpdate = await User.collection.findOne({ _id: target._id });

    const noCsrf = await request(testApp)
      .patch(`/api/users/${target._id}`)
      .set('Cookie', sessionCookie(employee))
      .set('Origin', env.corsOrigin)
      .send({ name: 'No Permitido' });

    assertError(noCsrf, 403, 'CSRF_TOKEN_MISSING');

    const noSession = await request(testApp)
      .patch(`/api/users/${target._id}`)
      .set(
        'Cookie',
        `${CSRF_COOKIE_NAME}=${anonymousCsrf.cookieValue}`,
      )
      .set('X-CSRF-Token', anonymousCsrf.rawToken)
      .set('Origin', env.corsOrigin)
      .send({ name: 'No Permitido' });

    assertError(noSession, 401, 'AUTH_REQUIRED');

    const forbidden = await patchUser(String(target._id), employee, {
      name: 'No Permitido',
    });

    assertError(forbidden, 403, 'AUTH_FORBIDDEN');

    const afterUpdate = await User.collection.findOne({ _id: target._id });

    assert.deepEqual(afterUpdate, beforeUpdate);
  });
});
