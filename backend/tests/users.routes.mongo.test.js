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
import { SESSION_COOKIE_NAME } from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import User from '../src/models/User.js';
import { signSessionToken } from '../src/services/session-token.service.js';
import {
  connectTestDB,
  disconnectTestDB,
} from './helpers/test-db.js';

const testApp = createApp();
const createdUserIds = new Set();
const BASE_DATE = new Date('2026-01-01T00:00:00.000Z');

const createUserDocument = ({
  id,
  email,
  name = 'Usuario de prueba',
  role = 'empleado',
  active = true,
  createdAt = BASE_DATE,
}) => ({
  _id: id ?? new mongoose.Types.ObjectId(),
  name,
  email,
  passwordHash: 'hash-de-prueba',
  role,
  active,
  createdAt,
  updatedAt: createdAt,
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

const sessionCookie = (user) => {
  const { token } = signSessionToken({ userId: user._id });

  return `${SESSION_COOKIE_NAME}=${token}`;
};

const getUsers = (query = {}, user = null) => {
  const requestBuilder = request(testApp)
    .get('/api/users')
    .query(query);

  if (user) {
    requestBuilder.set('Cookie', sessionCookie(user));
  }

  return requestBuilder;
};

const uniquePrefix = () => `users-d51a-${randomUUID()}`;

const itemKeys = ['_id', 'active', 'email', 'name', 'role'];

const assertNoStore = (response) => {
  assert.equal(response.headers['cache-control'], 'no-store');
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

describe('GET /api/users con MongoDB real', () => {
  it('permite el acceso a un administrador y responde con no-store', async () => {
    const prefix = uniquePrefix();
    const [admin, activeUser, inactiveUser] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        name: 'Administrador',
        role: 'admin',
      },
      {
        email: `${prefix}-active@example.com`,
        name: 'Usuario activo',
      },
      {
        email: `${prefix}-inactive@example.com`,
        name: 'Usuario inactivo',
        active: false,
      },
    ]);

    const response = await getUsers(
      {
        search: prefix,
        unknown: 'ignored',
      },
      admin,
    );

    assert.equal(response.status, 200);
    assertNoStore(response);
    assert.equal(response.body.meta.total, 3);
    assert.equal(response.body.data.length, 3);

    const emails = response.body.data.map((user) => user.email);
    assert.ok(emails.includes(activeUser.email));
    assert.ok(emails.includes(inactiveUser.email));

    for (const user of response.body.data) {
      assert.deepEqual(Object.keys(user).sort(), itemKeys);
      assert.equal(typeof user._id, 'string');
    }

    const serialized = JSON.stringify(response.body);
    assert.equal(serialized.includes('passwordHash'), false);
    assert.equal(serialized.includes('createdAt'), false);
    assert.equal(serialized.includes('updatedAt'), false);
  });

  it('rechaza a un empleado con 403', async () => {
    const prefix = uniquePrefix();
    const [employee] = await insertUsers([
      {
        email: `${prefix}-employee@example.com`,
        role: 'empleado',
      },
    ]);

    const response = await getUsers({ search: prefix }, employee);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'AUTH_FORBIDDEN');
    assertNoStore(response);
  });

  it('rechaza sin sesión con 401', async () => {
    const response = await getUsers();

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    assertNoStore(response);
  });

  it('responde 500 INTERNAL_ERROR con no-store ante un fallo controlado', async (t) => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    t.mock.method(console, 'error', () => {});
    t.mock.method(User, 'countDocuments', async () => {
      throw new Error('fallo controlado de prueba');
    });

    const response = await getUsers({ search: prefix }, admin);

    assert.equal(response.status, 500);
    assert.equal(response.body.error.code, 'INTERNAL_ERROR');
    assertNoStore(response);
  });

  it('mantiene la protección CSRF global en mutaciones bajo /api', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    const response = await request(testApp)
      .post('/api/users')
      .set('Cookie', sessionCookie(admin))
      .set('Origin', env.corsOrigin);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
  });

  it('ordena por createdAt descendente y desempata por _id', async () => {
    const prefix = uniquePrefix();
    const sameDate = new Date('2026-02-01T00:00:00.000Z');
    const documents = await insertUsers([
      {
        email: `${prefix}-newest@example.com`,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
      },
      {
        email: `${prefix}-tie-a@example.com`,
        createdAt: sameDate,
      },
      {
        email: `${prefix}-tie-b@example.com`,
        createdAt: sameDate,
      },
      {
        email: `${prefix}-oldest@example.com`,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const expectedIds = documents
      .slice()
      .sort((left, right) => {
        const dateDifference =
          right.createdAt.getTime() - left.createdAt.getTime();

        if (dateDifference !== 0) {
          return dateDifference;
        }

        return String(right._id).localeCompare(String(left._id));
      })
      .map((document) => String(document._id));

    const response = await getUsers({ search: prefix }, admin);

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.data.map((user) => user._id),
      expectedIds,
    );
  });

  it('pagina y devuelve metadatos con el total filtrado', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${uniquePrefix()}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const documents = await insertUsers(
      Array.from({ length: 5 }, (_, index) => ({
        email: `${prefix}-page-${index}@example.com`,
        createdAt: new Date(
          `2026-02-0${index + 1}T00:00:00.000Z`,
        ),
      })),
    );
    const expectedIds = documents
      .slice()
      .sort((left, right) => {
        const dateDifference =
          right.createdAt.getTime() - left.createdAt.getTime();

        if (dateDifference !== 0) {
          return dateDifference;
        }

        return String(right._id).localeCompare(String(left._id));
      })
      .slice(2, 4)
      .map((document) => String(document._id));

    const response = await getUsers(
      {
        search: prefix,
        page: '2',
        limit: '2',
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.data.map((user) => user._id),
      expectedIds,
    );
    assert.deepEqual(response.body.meta, {
      page: 2,
      limit: 2,
      total: 5,
      totalPages: 3,
    });
  });

  it('devuelve una página vacía con metadatos coherentes', async () => {
    const prefix = uniquePrefix();
    const [admin, firstUser] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-user@example.com`,
      },
    ]);

    assert.ok(firstUser);

    const response = await getUsers(
      {
        search: prefix,
        page: '10',
        limit: '2',
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data, []);
    assert.deepEqual(response.body.meta, {
      page: 10,
      limit: 2,
      total: 2,
      totalPages: 1,
    });
  });

  it('devuelve totalPages 0 cuando no hay coincidencias', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);

    const response = await getUsers(
      {
        search: `${prefix}-no-existe`,
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data, []);
    assert.deepEqual(response.body.meta, {
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });

  it('busca parcialmente, ignora mayúsculas y recorta espacios', async () => {
    const prefix = uniquePrefix();
    const [admin, lucas] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}-lucas@example.com`,
        name: 'Lucas',
      },
    ]);

    assert.ok(lucas);

    const response = await getUsers(
      {
        search: `  ${prefix}-LUCAS  `,
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.equal(response.body.meta.total, 1);
    assert.equal(response.body.data[0].email, lucas.email);
  });

  it('combina búsqueda y paginación', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const documents = await insertUsers(
      Array.from({ length: 4 }, (_, index) => ({
        email: `${prefix}-lucas-${index}@example.com`,
        createdAt: new Date(
          `2026-03-0${index + 1}T00:00:00.000Z`,
        ),
      })),
    );
    const expectedIds = documents
      .slice()
      .sort((left, right) => {
        const dateDifference =
          right.createdAt.getTime() - left.createdAt.getTime();

        if (dateDifference !== 0) {
          return dateDifference;
        }

        return String(right._id).localeCompare(String(left._id));
      })
      .slice(0, 2)
      .map((document) => String(document._id));

    const response = await getUsers(
      {
        search: `${prefix}-lucas-`,
        page: '1',
        limit: '2',
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.data.map((user) => user._id),
      expectedIds,
    );
    assert.equal(response.body.meta.total, 4);
    assert.equal(response.body.meta.totalPages, 2);
  });

  it('trata los metacaracteres regex como texto literal', async () => {
    const prefix = uniquePrefix();
    const [admin, plusUser, otherUser] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
      {
        email: `${prefix}+tag@example.com`,
      },
      {
        email: `${prefix}Xtag@example.com`,
      },
    ]);

    assert.ok(plusUser);
    assert.ok(otherUser);

    const response = await getUsers(
      {
        search: `${prefix}+tag`,
      },
      admin,
    );

    assert.equal(response.status, 200);
    assert.equal(response.body.meta.total, 1);
    assert.equal(response.body.data[0].email, plusUser.email);
  });

  it('responde 400 INVALID_QUERY ante parámetros inválidos', async () => {
    const prefix = uniquePrefix();
    const [admin] = await insertUsers([
      {
        email: `${prefix}-admin@example.com`,
        role: 'admin',
      },
    ]);
    const invalidPaths = [
      '/api/users?page=',
      '/api/users?limit=',
      '/api/users?page=0',
      '/api/users?page=-1',
      '/api/users?page=1.5',
      '/api/users?page=1&page=2',
      '/api/users?limit=0',
      '/api/users?limit=101',
      '/api/users?limit[a]=1',
      `/api/users?search=${'a'.repeat(255)}`,
    ];

    for (const path of invalidPaths) {
      const response = await request(testApp)
        .get(path)
        .set('Cookie', sessionCookie(admin));

      assert.equal(response.status, 400, path);
      assert.equal(response.body.error.code, 'INVALID_QUERY', path);
      assertNoStore(response);
    }
  });
});
