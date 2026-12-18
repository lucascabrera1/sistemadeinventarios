import assert from 'node:assert/strict';
import {
  afterEach,
  beforeEach,
  describe,
  it,
} from 'node:test';
import express from 'express';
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

const USER_ID = '507f1f77bcf86cd799439011';
const AUDIT_PATH = '/csrf-audit/mutate';
const AUDIT_URL = `/api${AUDIT_PATH}`;
const UNSAFE_METHODS = ['post', 'put', 'patch', 'delete'];

const auditCalls = [];
const auditRouter = express.Router();

auditRouter.all(AUDIT_PATH, (req, res) => {
  auditCalls.push(req.method);

  res.status(200).json({
    data: {
      method: req.method,
    },
  });
});

const testApp = createApp({ extraApiRoutes: auditRouter });

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookiePair = (setCookieHeader) => setCookieHeader.split(';')[0];

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

const mutateLastCharacter = (value) =>
  `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;

const getCsrf = async () => {
  const response = await request(testApp).get('/api/auth/csrf');
  const setCookie = getSetCookie(response, CSRF_COOKIE_NAME);

  assert.equal(response.status, 200);
  assert.ok(setCookie);

  return {
    cookiePair: getCookiePair(setCookie),
    token: response.body.data.csrfToken,
  };
};

const postLogin = ({
  csrf = null,
  headerToken = csrf?.token,
  origin = env.corsOrigin,
} = {}) => {
  const requestBuilder = request(testApp).post('/api/auth/login');

  if (origin !== null) {
    requestBuilder.set('Origin', origin);
  }

  if (csrf) {
    requestBuilder.set('Cookie', csrf.cookiePair);
  }

  if (headerToken !== undefined) {
    requestBuilder.set('X-CSRF-Token', headerToken);
  }

  return requestBuilder.send({
    email: 'audit@example.com',
    password: 'contraseña de auditoría',
  });
};

const postLogout = ({
  sessionToken = null,
  csrf = null,
  headerToken = csrf?.token,
  origin = env.corsOrigin,
} = {}) => {
  const requestBuilder = request(testApp).post('/api/auth/logout');

  if (origin !== null) {
    requestBuilder.set('Origin', origin);
  }

  const cookieParts = [];

  if (sessionToken) {
    cookieParts.push(sessionCookie(sessionToken));
  }

  if (csrf) {
    cookieParts.push(csrf.cookiePair);
  }

  if (cookieParts.length > 0) {
    requestBuilder.set('Cookie', cookieParts.join('; '));
  }

  if (headerToken !== undefined) {
    requestBuilder.set('X-CSRF-Token', headerToken);
  }

  return requestBuilder.send({});
};

let originalFindOne;
let originalFindById;
let originalExists;
let originalUpdateOne;
let userFindOneCalls;
let logoutUpdateCalls;

const activeUser = {
  _id: USER_ID,
  active: true,
  role: 'admin',
};

const createLeanQuery = (result) => ({
  select() {
    return this;
  },
  lean() {
    return Promise.resolve(result);
  },
});

beforeEach(() => {
  auditCalls.length = 0;
  userFindOneCalls = 0;
  logoutUpdateCalls = 0;
  originalFindOne = User.findOne;
  originalFindById = User.findById;
  originalExists = RevokedToken.exists;
  originalUpdateOne = RevokedToken.updateOne;

  User.findOne = () => {
    userFindOneCalls += 1;

    return createLeanQuery(null);
  };
  User.findById = () => createLeanQuery(activeUser);
  RevokedToken.exists = async () => null;
  RevokedToken.updateOne = async () => {
    logoutUpdateCalls += 1;

    return {
      matchedCount: 1,
      upsertedCount: 1,
    };
  };
});

afterEach(() => {
  User.findOne = originalFindOne;
  User.findById = originalFindById;
  RevokedToken.exists = originalExists;
  RevokedToken.updateOne = originalUpdateOne;
});

describe('auditoría CSRF de rutas reales', () => {
  describe('POST /api/auth/login', () => {
    it('rechaza sin token CSRF sin ejecutar la autenticación', async () => {
      const response = await postLogin();

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
      assert.equal(userFindOneCalls, 0);
      assert.equal(
        getSetCookie(response, SESSION_COOKIE_NAME),
        undefined,
      );
      assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
    });

    it('rechaza un CSRF alterado sin ejecutar la autenticación', async () => {
      const csrf = await getCsrf();
      const response = await postLogin({
        csrf,
        headerToken: mutateLastCharacter(csrf.token),
      });

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
      assert.equal(userFindOneCalls, 0);
      assert.equal(
        getSetCookie(response, SESSION_COOKIE_NAME),
        undefined,
      );
    });

    it('rechaza un origen no permitido sin ejecutar la autenticación', async () => {
      const csrf = await getCsrf();
      const response = await postLogin({
        csrf,
        origin: 'https://origen-no-permitido.example',
      });

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
      assert.equal(userFindOneCalls, 0);
      assert.equal(
        getSetCookie(response, SESSION_COOKIE_NAME),
        undefined,
      );
    });
  });

  describe('POST /api/auth/logout', () => {
    it('rechaza sin token CSRF sin revocar la sesión', async () => {
      const { token } = signSessionToken({ userId: USER_ID });
      const response = await postLogout({
        sessionToken: token,
      });

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
      assert.equal(logoutUpdateCalls, 0);
      assert.equal(
        getSetCookie(response, SESSION_COOKIE_NAME),
        undefined,
      );
    });

    it('rechaza un CSRF anónimo cuando hay sesión autenticada', async () => {
      const { token } = signSessionToken({ userId: USER_ID });
      const csrf = await getCsrf();
      const response = await postLogout({
        sessionToken: token,
        csrf,
      });

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
      assert.equal(logoutUpdateCalls, 0);
    });

    it('deja pasar CSRF anónimo y luego exige autenticación', async () => {
      const csrf = await getCsrf();
      const response = await postLogout({
        csrf,
      });

      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'AUTH_REQUIRED');
      assert.equal(logoutUpdateCalls, 0);
    });
  });

  describe('rutas seguras y health', () => {
    it('no bloquea GET /api/auth/csrf', async () => {
      const response = await request(testApp).get('/api/auth/csrf');

      assert.equal(response.status, 200);
      assert.equal(typeof response.body.data.csrfToken, 'string');
    });

    it('no bloquea GET /api/auth/me; exige autenticación', async () => {
      const response = await request(testApp).get('/api/auth/me');

      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'AUTH_REQUIRED');
    });

    it('mantiene POST /api/health detrás de CSRF', async () => {
      const response = await request(testApp)
        .post('/api/health')
        .set('Origin', env.corsOrigin)
        .send({});

      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
    });
  });

  describe('nueva ruta mutante bajo /api', () => {
    it('queda protegida automáticamente por el montaje global', async () => {
      for (const method of UNSAFE_METHODS) {
        const response = await request(testApp)
          [method](AUDIT_URL)
          .set('Origin', env.corsOrigin)
          .send({});

        assert.equal(response.status, 403);
        assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
      }

      assert.deepEqual(auditCalls, []);
    });

    it('llega al controlador con CSRF anónimo válido', async () => {
      const csrf = await getCsrf();

      for (const method of UNSAFE_METHODS) {
        const response = await request(testApp)
          [method](AUDIT_URL)
          .set('Origin', env.corsOrigin)
          .set('Cookie', csrf.cookiePair)
          .set('X-CSRF-Token', csrf.token)
          .send({});

        assert.equal(response.status, 200);
        assert.equal(response.body.data.method, method.toUpperCase());
      }

      assert.deepEqual(
        auditCalls,
        UNSAFE_METHODS.map((method) => method.toUpperCase()),
      );
    });
  });
});
