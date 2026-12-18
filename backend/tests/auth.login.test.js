import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import {
  afterEach,
  before,
  beforeEach,
  describe,
  it,
} from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../src/config/cookies.js';
import { env } from '../src/config/env.js';
import RevokedToken from '../src/models/RevokedToken.js';
import User from '../src/models/User.js';
import { hashPassword } from '../src/services/password.service.js';
import {
  signSessionToken,
  verifySessionToken,
} from '../src/services/session-token.service.js';
import { parseCsrfCookie } from '../src/utils/csrf.js';

const PASSWORD = 'contraseña de login D4.2';
const USER_ID = '507f1f77bcf86cd799439011';

const testRouter = express.Router();

testRouter.post('/login-test/mutate', (req, res) => {
  res.status(200).json({
    data: {
      ok: true,
      userId: req.auth.userId,
    },
  });
});

const testApp = createApp({ extraApiRoutes: testRouter });

let passwordHash;
let findOneResult;
let findOneError;
let findByIdResult;
let findByOneError;
let revokedTokenExistsResult;
let revokedTokenExistsError;
let lastFindOneFilter;
let originalFindOne;
let originalFindById;
let originalExists;

const createUser = (overrides = {}) => ({
  _id: USER_ID,
  name: 'Usuario de login',
  email: 'usuario@example.com',
  role: 'empleado',
  active: true,
  passwordHash,
  ...overrides,
});

const createLeanQuery = ({ result, error } = {}) => ({
  select() {
    return this;
  },
  lean() {
    if (error) {
      return Promise.reject(error);
    }

    return Promise.resolve(result);
  },
});

const getSetCookie = (response, cookieName) =>
  (response.headers['set-cookie'] ?? []).find((value) =>
    value.startsWith(`${cookieName}=`),
  );

const getCookieValue = (setCookieHeader, cookieName) =>
  setCookieHeader.slice(cookieName.length + 1).split(';')[0];

const getCookiePair = (setCookieHeader) => setCookieHeader.split(';')[0];

const sessionCookie = (token) => `${SESSION_COOKIE_NAME}=${token}`;

const mutateLastCharacter = (value) =>
  `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;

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
    cookiePair: getCookiePair(setCookie),
    cookieValue: getCookieValue(setCookie, CSRF_COOKIE_NAME),
    token: response.body.data.csrfToken,
  };
};

const postLogin = ({
  csrf,
  email,
  password,
  sessionToken,
} = {}) => {
  const cookieParts = [];

  if (csrf) {
    cookieParts.push(csrf.cookiePair);
  }

  if (sessionToken) {
    cookieParts.push(sessionCookie(sessionToken));
  }

  const requestBuilder = request(testApp)
    .post('/api/auth/login')
    .set('Origin', env.corsOrigin);

  if (cookieParts.length > 0) {
    requestBuilder.set('Cookie', cookieParts.join('; '));
  }

  if (csrf) {
    requestBuilder.set('X-CSRF-Token', csrf.token);
  }

  return requestBuilder.send({
    email,
    password,
  });
};

const expectNoAuthCookies = (response) => {
  assert.equal(getSetCookie(response, SESSION_COOKIE_NAME), undefined);
  assert.equal(getSetCookie(response, CSRF_COOKIE_NAME), undefined);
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

before(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

beforeEach(() => {
  findOneResult = null;
  findOneError = null;
  findByIdResult = null;
  findByOneError = null;
  revokedTokenExistsResult = null;
  revokedTokenExistsError = null;
  lastFindOneFilter = null;
  originalFindOne = User.findOne;
  originalFindById = User.findById;
  originalExists = RevokedToken.exists;

  User.findOne = (filter) => {
    lastFindOneFilter = filter;

    if (findOneError) {
      throw findOneError;
    }

    return createLeanQuery({ result: findOneResult });
  };

  User.findById = () => {
    if (findByOneError) {
      throw findByOneError;
    }

    return createLeanQuery({ result: findByIdResult });
  };

  RevokedToken.exists = async () => {
    if (revokedTokenExistsError) {
      throw revokedTokenExistsError;
    }

    return revokedTokenExistsResult;
  };
});

afterEach(() => {
  User.findOne = originalFindOne;
  User.findById = originalFindById;
  RevokedToken.exists = originalExists;
});

describe('POST /api/auth/login', () => {
  it('inicia sesión, rota CSRF y establece cookies seguras', async () => {
    const user = createUser({
      name: 'Ana Admin',
      role: 'admin',
    });
    const csrf = await getCsrf();

    findOneResult = user;
    findByIdResult = user;

    const response = await postLogin({
      csrf,
      email: '  USUARIO@EXAMPLE.COM  ',
      password: PASSWORD,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data.user, {
      id: USER_ID,
      name: 'Ana Admin',
      email: 'usuario@example.com',
      role: 'admin',
    });
    assert.equal(typeof response.body.data.csrfToken, 'string');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(lastFindOneFilter, {
      email: 'usuario@example.com',
    });

    const sessionSetCookie = getSetCookie(response, SESSION_COOKIE_NAME);
    const csrfSetCookie = getSetCookie(response, CSRF_COOKIE_NAME);

    assert.ok(sessionSetCookie);
    assert.ok(csrfSetCookie);
    assert.match(sessionSetCookie, /HttpOnly/i);
    assert.match(sessionSetCookie, /SameSite=Strict/i);
    assert.match(sessionSetCookie, /Path=\//i);
    assert.match(
      sessionSetCookie,
      new RegExp(`Max-Age=${env.jwtTtlSeconds}`),
    );
    assert.doesNotMatch(sessionSetCookie, /Domain=/i);
    assert.doesNotMatch(sessionSetCookie, /Secure/i);
    assert.match(csrfSetCookie, /HttpOnly/i);
    assert.match(csrfSetCookie, /SameSite=Strict/i);
    assert.match(csrfSetCookie, /Path=\//i);
    assert.doesNotMatch(csrfSetCookie, /Domain=/i);
    assert.doesNotMatch(csrfSetCookie, /Max-Age=/i);
    assert.doesNotMatch(csrfSetCookie, /Expires=/i);

    const sessionToken = getCookieValue(
      sessionSetCookie,
      SESSION_COOKIE_NAME,
    );
    const session = verifySessionToken(sessionToken);
    const parsedCsrf = parseCsrfCookie(
      getCookieValue(csrfSetCookie, CSRF_COOKIE_NAME),
    );

    assert.equal(parsedCsrf.prefix, 'jwt');
    assert.equal(parsedCsrf.id, session.jti);
    assert.equal(parsedCsrf.rawToken, response.body.data.csrfToken);

    const serializedBody = JSON.stringify(response.body);

    assert.equal(serializedBody.includes(sessionToken), false);
    assert.equal(serializedBody.includes('passwordHash'), false);

    const mutationResponse = await request(testApp)
      .post('/api/login-test/mutate')
      .set('Origin', env.corsOrigin)
      .set(
        'Cookie',
        `${sessionCookie(sessionToken)}; ${getCookiePair(csrfSetCookie)}`,
      )
      .set('X-CSRF-Token', response.body.data.csrfToken)
      .send({});

    assert.equal(mutationResponse.status, 200);

    const oldCsrfResponse = await request(testApp)
      .post('/api/login-test/mutate')
      .set('Origin', env.corsOrigin)
      .set('Cookie', `${sessionCookie(sessionToken)}; ${csrf.cookiePair}`)
      .set('X-CSRF-Token', csrf.token)
      .send({});

    assert.equal(oldCsrfResponse.status, 403);
    assert.equal(oldCsrfResponse.body.error.code, 'CSRF_TOKEN_INVALID');
  });

  it('rechaza un email inexistente con AUTH_INVALID_CREDENTIALS', async () => {
    const csrf = await getCsrf();
    const response = await postLogin({
      csrf,
      email: 'nadie@example.com',
      password: PASSWORD,
    });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_INVALID_CREDENTIALS');
    expectNoAuthCookies(response);
  });

  it('rechaza una contraseña incorrecta con el mismo error', async () => {
    findOneResult = createUser();
    const csrf = await getCsrf();
    const response = await postLogin({
      csrf,
      email: findOneResult.email,
      password: 'contraseña incorrecta',
    });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_INVALID_CREDENTIALS');
    expectNoAuthCookies(response);
  });

  it('rechaza un usuario inactivo con el mismo error', async () => {
    findOneResult = createUser({ active: false });
    const csrf = await getCsrf();
    const response = await postLogin({
      csrf,
      email: findOneResult.email,
      password: PASSWORD,
    });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_INVALID_CREDENTIALS');
    expectNoAuthCookies(response);
  });

  it('rechaza el login cuando ya existe una sesión válida', async () => {
    const user = createUser();
    const { token } = signSessionToken({ userId: user._id });

    findByIdResult = user;

    const csrf = await getCsrf({ sessionToken: token });
    const response = await postLogin({
      csrf,
      sessionToken: token,
      email: user.email,
      password: PASSWORD,
    });

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'AUTH_ALREADY_AUTHENTICATED');
    expectNoAuthCookies(response);
  });

  it('rechaza el login sin token CSRF', async () => {
    const response = await postLogin({
      email: 'usuario@example.com',
      password: PASSWORD,
    });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
    expectNoAuthCookies(response);
  });

  it('rechaza el login con token CSRF inválido', async () => {
    const csrf = await getCsrf();
    const response = await request(testApp)
      .post('/api/auth/login')
      .set('Origin', env.corsOrigin)
      .set('Cookie', csrf.cookiePair)
      .set('X-CSRF-Token', mutateLastCharacter(csrf.token))
      .send({
        email: 'usuario@example.com',
        password: PASSWORD,
      });

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
    expectNoAuthCookies(response);
  });

  it('rechaza un email inválido con 422', async () => {
    const csrf = await getCsrf();
    const response = await postLogin({
      csrf,
      email: 'sin-arroba',
      password: PASSWORD,
    });

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    expectNoAuthCookies(response);
  });

  it('rechaza un cuerpo que no sea objeto JSON con 422', async () => {
    const csrf = await getCsrf();
    const response = await request(testApp)
      .post('/api/auth/login')
      .set('Origin', env.corsOrigin)
      .set('Cookie', csrf.cookiePair)
      .set('X-CSRF-Token', csrf.token)
      .send([]);

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    expectNoAuthCookies(response);
  });

  it('no convierte errores de MongoDB en credenciales inválidas', async () => {
    const csrf = await getCsrf();

    findOneError = new Error('fallo de MongoDB en login');

    const response = await withSilencedErrors(() =>
      postLogin({
        csrf,
        email: 'usuario@example.com',
        password: PASSWORD,
      }),
    );

    assert.equal(response.status, 500);
    assert.equal(response.body.error.code, 'INTERNAL_ERROR');
    expectNoAuthCookies(response);
  });

  it('no escribe cookies si falla la generación del JWT', async () => {
    findOneResult = createUser();
    const csrf = await getCsrf();
    const originalSign = jwt.sign;

    jwt.sign = () => {
      throw new Error('fallo de firma JWT');
    };

    try {
      const response = await withSilencedErrors(() =>
        postLogin({
          csrf,
          email: findOneResult.email,
          password: PASSWORD,
        }),
      );

      assert.equal(response.status, 500);
      assert.equal(response.body.error.code, 'SESSION_TOKEN_SIGN_FAILED');
      expectNoAuthCookies(response);
    } finally {
      jwt.sign = originalSign;
    }
  });

  it('no escribe cookies si falla la generación del CSRF', async () => {
    findOneResult = createUser();
    const csrf = await getCsrf();
    const originalRandomBytes = crypto.randomBytes;

    crypto.randomBytes = () => {
      throw new Error('fallo de generación CSRF');
    };
    syncBuiltinESMExports();

    try {
      const response = await withSilencedErrors(() =>
        postLogin({
          csrf,
          email: findOneResult.email,
          password: PASSWORD,
        }),
      );

      assert.equal(response.status, 500);
      assert.equal(response.body.error.code, 'INTERNAL_ERROR');
      expectNoAuthCookies(response);
    } finally {
      crypto.randomBytes = originalRandomBytes;
      syncBuiltinESMExports();
    }
  });
});
