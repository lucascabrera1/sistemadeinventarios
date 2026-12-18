import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import { authorizeRoles, requireAuth } from '../src/middlewares/auth.js';
import RevokedToken from '../src/models/RevokedToken.js';
import User from '../src/models/User.js';
import {
  isTokenRevoked,
  revokeToken,
} from '../src/services/revoked-token.service.js';
import { signSessionToken } from '../src/services/session-token.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';
import {
  assertSafeTestDatabase,
  connectTestDB,
  disconnectTestDB,
  resetTestDB,
} from './helpers/test-db.js';

const TEST_ROUTE_PREFIX = '/api/auth-test';
const futureDate = (offsetMs = 60_000) => new Date(Date.now() + offsetMs);

const testRouter = express.Router();

testRouter.get('/auth-test/whoami', (req, res) => {
  res.status(200).json({ data: req.auth });
});

testRouter.get('/auth-test/protected', requireAuth, (req, res) => {
  res.status(200).json({ data: { userId: req.auth.userId } });
});

testRouter.get(
  '/auth-test/admin-only',
  authorizeRoles('admin'),
  (req, res) => {
    res.status(200).json({ data: { userId: req.auth.userId } });
  },
);

testRouter.get(
  '/auth-test/staff-only',
  authorizeRoles('admin', 'empleado'),
  (req, res) => {
    res.status(200).json({ data: { userId: req.auth.userId } });
  },
);

testRouter.post('/auth-test/mutate', (_req, res) => {
  res.status(200).json({ data: { ok: true } });
});

const testApp = createApp({ extraApiRoutes: testRouter });

const signSessionFor = (user, jti = randomUUID()) =>
  signSessionToken({ userId: user._id, jti });

const signRawSession = ({
  userId,
  jti,
  extraClaims = {},
  expiresIn = 60,
}) =>
  jwt.sign(
    {
      sub: userId,
      jti,
      typ: 'session',
      ...extraClaims,
    },
    env.jwtSecret,
    {
      algorithm: 'HS256',
      expiresIn,
    },
  );

const createUser = (overrides = {}) =>
  User.create({
    name: 'Usuario de prueba',
    email: `d3-${randomUUID()}@example.com`,
    passwordHash: 'hash-de-prueba',
    ...overrides,
  });

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

const mutateLastCharacter = (value) =>
  `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookieValue = (setCookieHeader, cookieName) =>
  setCookieHeader.slice(cookieName.length + 1).split(';')[0];

const expectSessionCleared = (response) => {
  const clearCookie = getSetCookie(response, SESSION_COOKIE_NAME);

  assert.ok(clearCookie, 'Debe limpiar la cookie de sesión');
  assert.match(clearCookie, new RegExp(`^${SESSION_COOKIE_NAME}=;`));
  assert.match(clearCookie, /Max-Age=0/i);
  assert.match(clearCookie, /HttpOnly/i);
  assert.match(clearCookie, /SameSite=Strict/i);
};

const getCsrf = async ({ sessionToken } = {}) => {
  const requestBuilder = request(testApp).get('/api/auth/csrf');

  if (sessionToken) {
    requestBuilder.set('Cookie', sessionCookie(sessionToken));
  }

  const response = await requestBuilder;
  const setCookie = getSetCookie(response, CSRF_COOKIE_NAME);

  assert.equal(response.status, 200);
  assert.ok(setCookie, 'Debe emitir la cookie CSRF');

  return {
    response,
    cookiePair: setCookie.split(';')[0],
    cookieValue: getCookieValue(setCookie, CSRF_COOKIE_NAME),
    token: response.body.data.csrfToken,
  };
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

describe('helper de base de datos de pruebas', () => {
  it('acepta los hosts locales e inventario_test en el puerto 27018', () => {
    for (const host of ['127.0.0.1', 'localhost']) {
      const target = assertSafeTestDatabase(
        `mongodb://${host}:27018/inventario_test`,
      );

      assert.equal(target.port, '27018');
      assert.equal(target.databaseName, 'inventario_test');
    }
  });

  it('rechaza hosts, puertos, bases y protocolos no permitidos', () => {
    const rejectedUris = [
      'mongodb://127.0.0.1:27017/inventario_test',
      'mongodb://127.0.0.1:27018/inventario',
      'mongodb://127.0.0.1:27018/otra_base',
      'mongodb://127.0.0.1:27018',
      'mongodb://127.0.0.1:27018/inventario_test/',
      'mongodb://192.168.1.10:27018/inventario_test',
      'mongodb://mongo.example.com:27018/inventario_test',
      'mongodb+srv://example.com/inventario_test',
      'no-es-una-uri',
    ];

    for (const uri of rejectedUris) {
      assert.throws(() => assertSafeTestDatabase(uri));
    }
  });
});

describe('D3 autenticación, autorización y revocación', () => {
  before(async () => {
    await connectTestDB();
    await User.init();
    await RevokedToken.init();
  });

  after(async () => {
    await disconnectTestDB();
  });

  beforeEach(async () => {
    await resetTestDB();
  });

  afterEach(async () => {
    await resetTestDB();
  });

  describe('revoked-token.service', () => {
    it('detecta un jti vigente y no uno cuya expiración ya pasó', async () => {
      const activeJti = randomUUID();
      const expiredJti = randomUUID();

      await RevokedToken.create({
        jti: activeJti,
        expiresAt: futureDate(),
      });
      await RevokedToken.create({
        jti: expiredJti,
        expiresAt: futureDate(-60_000),
      });

      assert.equal(await isTokenRevoked({ jti: activeJti }), true);
      assert.equal(await isTokenRevoked({ jti: expiredJti }), false);
    });

    it('revokeToken es idempotente para un registro vigente', async () => {
      const jti = randomUUID();
      const expiresAt = futureDate();

      await revokeToken({ jti, expiresAt });
      await revokeToken({ jti, expiresAt });

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(documents.length, 1);
      assert.equal(documents[0].expiresAt.getTime(), expiresAt.getTime());
      assert.equal(await isTokenRevoked({ jti }), true);
    });

    it('reutiliza un registro vencido pendiente de TTL y lo extiende', async () => {
      const jti = randomUUID();
      const pastExpiration = futureDate(-60_000);
      const newExpiration = futureDate(120_000);

      await RevokedToken.create({
        jti,
        expiresAt: pastExpiration,
      });

      await revokeToken({
        jti,
        expiresAt: newExpiration,
      });

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(documents.length, 1);
      assert.equal(
        documents[0].expiresAt.getTime(),
        newExpiration.getTime(),
      );
      assert.equal(await isTokenRevoked({ jti }), true);
    });

    it('no acorta una revocación vigente con expiración posterior', async () => {
      const jti = randomUUID();
      const laterExpiration = futureDate(120_000);
      const earlierExpiration = futureDate(60_000);

      await RevokedToken.create({
        jti,
        expiresAt: laterExpiration,
      });

      await revokeToken({
        jti,
        expiresAt: earlierExpiration,
      });

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(documents.length, 1);
      assert.equal(
        documents[0].expiresAt.getTime(),
        laterExpiration.getTime(),
      );
    });

    it('soporta revocaciones concurrentes sin duplicar documentos', async () => {
      const jti = randomUUID();
      const expiresAt = futureDate();

      await Promise.all(
        Array.from({ length: 6 }, () =>
          revokeToken({
            jti,
            expiresAt,
          }),
        ),
      );

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(documents.length, 1);
    });

    it('reintenta la actualización cuando la primera llamada lanza E11000', async () => {
      const jti = randomUUID();
      const initialExpiration = futureDate(60_000);
      const newExpiration = futureDate(120_000);
      const originalUpdateOne = RevokedToken.updateOne;
      let updateCalls = 0;

      await RevokedToken.create({
        jti,
        expiresAt: initialExpiration,
      });

      RevokedToken.updateOne = function (...args) {
        updateCalls += 1;

        if (updateCalls === 1) {
          const error = new Error('duplicado simulado');
          error.code = 11000;
          return Promise.reject(error);
        }

        return originalUpdateOne.apply(this, args);
      };

      try {
        await revokeToken({
          jti,
          expiresAt: newExpiration,
        });
      } finally {
        RevokedToken.updateOne = originalUpdateOne;
      }

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(updateCalls, 2);
      assert.equal(documents.length, 1);
      assert.equal(
        documents[0].expiresAt.getTime(),
        newExpiration.getTime(),
      );
    });

    it('propaga el error si el reintento posterior también falla', async () => {
      const jti = randomUUID();
      const originalUpdateOne = RevokedToken.updateOne;
      let updateCalls = 0;

      RevokedToken.updateOne = function (...args) {
        updateCalls += 1;

        if (updateCalls === 1) {
          const duplicateError = new Error('duplicado simulado');
          duplicateError.code = 11000;
          return Promise.reject(duplicateError);
        }

        return Promise.reject(new Error('fallo de reintento'));
      };

      try {
        await assert.rejects(
          revokeToken({
            jti,
            expiresAt: futureDate(),
          }),
          /fallo de reintento/,
        );
      } finally {
        RevokedToken.updateOne = originalUpdateOne;
      }

      const documents = await RevokedToken.find({ jti }).lean();

      assert.equal(updateCalls, 2);
      assert.equal(documents.length, 0);
    });

    it('rechaza jti y expiresAt inválidos', async () => {
      await assert.rejects(
        revokeToken({
          jti: 'corto',
          expiresAt: futureDate(),
        }),
        /jti/,
      );
      await assert.rejects(
        revokeToken({
          jti: randomUUID(),
          expiresAt: 'fecha inválida',
        }),
        /expiresAt/,
      );
    });
  });

  describe('authenticateOptional', () => {
    it('deja req.auth en null cuando no hay cookie', async () => {
      const response = await request(testApp).get(
        `${TEST_ROUTE_PREFIX}/whoami`,
      );

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
    });

    it('autentica una sesión válida con un usuario activo', async () => {
      const user = await createUser({ role: 'admin' });
      const { token, jti } = signSessionFor(user);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data.userId, String(user._id));
      assert.equal(response.body.data.jti, jti);
      assert.equal(response.body.data.role, 'admin');
      assert.ok(
        new Date(response.body.data.expiresAt).getTime() > Date.now(),
      );
    });

    it('lee el rol actual desde MongoDB', async () => {
      const user = await createUser({ role: 'empleado' });
      const { token } = signSessionFor(user);

      await User.updateOne(
        { _id: user._id },
        { $set: { role: 'admin' } },
      );

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data.role, 'admin');
    });

    it('limpia la sesión de un usuario inactivo', async () => {
      const user = await createUser({ active: false });
      const { token } = signSessionFor(user);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión cuando el usuario no existe', async () => {
      const { token } = signSessionToken({
        userId: '507f1f77bcf86cd799439011',
        jti: randomUUID(),
      });

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión con un JWT manipulado', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(mutateLastCharacter(token)));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión con un JWT expirado', async () => {
      const user = await createUser();
      const token = signRawSession({
        userId: String(user._id),
        jti: randomUUID(),
        expiresIn: -1,
      });

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión cuando el JWT incluye claims extra', async () => {
      const user = await createUser();
      const token = signRawSession({
        userId: String(user._id),
        jti: randomUUID(),
        extraClaims: { role: 'admin' },
      });

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión cuando la cookie está vacía', async () => {
      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', `${SESSION_COOKIE_NAME}=`);

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión cuando la cookie está duplicada', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);
      const cookie = sessionCookie(token);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', `${cookie}; ${cookie}`);

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('limpia la sesión cuando el jti está revocado', async () => {
      const user = await createUser();
      const { token, jti } = signSessionFor(user);

      await revokeToken({
        jti,
        expiresAt: futureDate(),
      });

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data, null);
      expectSessionCleared(response);
    });

    it('acepta la sesión si la revocación ya venció', async () => {
      const user = await createUser({ role: 'empleado' });
      const { token, jti } = signSessionFor(user);

      await RevokedToken.create({
        jti,
        expiresAt: futureDate(-60_000),
      });

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/whoami`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data.userId, String(user._id));
    });

    it('propaga errores de MongoDB al consultar la denylist', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);
      const originalExists = RevokedToken.exists;

      RevokedToken.exists = async () => {
        throw new Error('fallo de denylist');
      };

      try {
        const response = await withSilencedErrors(() =>
          request(testApp)
            .get(`${TEST_ROUTE_PREFIX}/whoami`)
            .set('Cookie', sessionCookie(token)),
        );

        assert.equal(response.status, 500);
        assert.equal(response.body.error.code, 'INTERNAL_ERROR');
        assert.equal(
          getSetCookie(response, SESSION_COOKIE_NAME),
          undefined,
        );
      } finally {
        RevokedToken.exists = originalExists;
      }
    });

    it('propaga errores de MongoDB al consultar el usuario', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);
      const originalFindById = User.findById;

      User.findById = () => {
        throw new Error('fallo de usuario');
      };

      try {
        const response = await withSilencedErrors(() =>
          request(testApp)
            .get(`${TEST_ROUTE_PREFIX}/whoami`)
            .set('Cookie', sessionCookie(token)),
        );

        assert.equal(response.status, 500);
        assert.equal(response.body.error.code, 'INTERNAL_ERROR');
        assert.equal(
          getSetCookie(response, SESSION_COOKIE_NAME),
          undefined,
        );
      } finally {
        User.findById = originalFindById;
      }
    });
  });

  describe('requireAuth y authorizeRoles', () => {
    it('requireAuth rechaza sesiones ausentes', async () => {
      const response = await request(testApp).get(
        `${TEST_ROUTE_PREFIX}/protected`,
      );

      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    });

    it('requireAuth permite un usuario autenticado', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/protected`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 200);
      assert.equal(response.body.data.userId, String(user._id));
    });

    it('authorizeRoles exige autenticación', async () => {
      const response = await request(testApp).get(
        `${TEST_ROUTE_PREFIX}/admin-only`,
      );

      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    });

    it('authorizeRoles rechaza un rol no permitido', async () => {
      const user = await createUser({ role: 'empleado' });
      const { token } = signSessionFor(user);

      const response = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/admin-only`)
        .set('Cookie', sessionCookie(token));

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'AUTH_FORBIDDEN');
    });

    it('authorizeRoles permite un rol autorizado', async () => {
      const admin = await createUser({ role: 'admin' });
      const employee = await createUser({ role: 'empleado' });
      const adminToken = signSessionFor(admin).token;
      const employeeToken = signSessionFor(employee).token;

      const adminResponse = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/admin-only`)
        .set('Cookie', sessionCookie(adminToken));
      const employeeResponse = await request(testApp)
        .get(`${TEST_ROUTE_PREFIX}/staff-only`)
        .set('Cookie', sessionCookie(employeeToken));

      assert.equal(adminResponse.status, 200);
      assert.equal(employeeResponse.status, 200);
    });
  });

  describe('CSRF y health', () => {
    it('emite un CSRF ligado al jti de la sesión', async () => {
      const user = await createUser();
      const { token, jti } = signSessionFor(user);
      const csrf = await getCsrf({ sessionToken: token });
      const parsedCookie = parseCsrfCookie(csrf.cookieValue);

      assert.equal(parsedCookie.prefix, 'jwt');
      assert.equal(parsedCookie.id, jti);
    });

    it('permite mutar con sesión y CSRF ligado al jti', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);
      const csrf = await getCsrf({ sessionToken: token });

      const response = await request(testApp)
        .post(`${TEST_ROUTE_PREFIX}/mutate`)
        .set('Origin', env.corsOrigin)
        .set(
          'Cookie',
          `${sessionCookie(token)}; ${csrf.cookiePair}`,
        )
        .set('X-CSRF-Token', csrf.token)
        .send({});

      assert.equal(response.status, 200);
    });

    it('rechaza CSRF anónimo cuando hay sesión válida', async () => {
      const user = await createUser();
      const { token } = signSessionFor(user);
      const anonymousCsrf = await getCsrf();

      const response = await request(testApp)
        .post(`${TEST_ROUTE_PREFIX}/mutate`)
        .set('Origin', env.corsOrigin)
        .set(
          'Cookie',
          `${sessionCookie(token)}; ${anonymousCsrf.cookiePair}`,
        )
        .set('X-CSRF-Token', anonymousCsrf.token)
        .send({});

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
    });

    it('rota a CSRF anónimo y limpia una sesión inválida', async () => {
      const response = await request(testApp)
        .get('/api/auth/csrf')
        .set('Cookie', sessionCookie('token-invalido'));
      const csrfCookie = getSetCookie(response, CSRF_COOKIE_NAME);
      const parsedCookie = parseCsrfCookie(
        getCookieValue(csrfCookie, CSRF_COOKIE_NAME),
      );

      assert.equal(response.status, 200);
      assert.equal(parsedCookie.prefix, 'anon');
      expectSessionCleared(response);
    });

    it('mantiene health fuera de authenticateOptional', async () => {
      const response = await request(testApp)
        .get('/api/health')
        .set('Cookie', sessionCookie('token-invalido'));

      assert.equal(response.status, 200);
      assert.equal(response.body.data.status, 'ok');
      assert.equal(
        getSetCookie(response, SESSION_COOKIE_NAME),
        undefined,
      );
    });

    it('mantiene POST de health detrás de requireCsrf', async () => {
      const response = await request(testApp)
        .post('/api/health')
        .set('Origin', env.corsOrigin)
        .send({});

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
    });

    it('mantiene mutaciones de prueba detrás de requireCsrf', async () => {
      const response = await request(testApp)
        .post(`${TEST_ROUTE_PREFIX}/mutate`)
        .set('Origin', env.corsOrigin)
        .send({});

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
    });
  });
});
