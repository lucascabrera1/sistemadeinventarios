import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';
import app, { createApp } from '../src/app.js';
import { CSRF_COOKIE_NAME } from '../src/config/cookies.js';
import { env } from '../src/config/env.js';

const testRouter = express.Router();
let mutationCount = 0;

testRouter.post('/mutate', (_req, res) => {
  mutationCount += 1;

  res.status(200).json({
    data: {
      mutationCount,
    },
  });
});

const testApp = createApp({ extraApiRoutes: testRouter });

const getCsrf = async (targetApp = app) => {
  const response = await request(targetApp).get('/api/auth/csrf');
  const setCookie = response.headers['set-cookie'] ?? [];
  const cookieHeader = setCookie.find((value) =>
    value.startsWith(`${CSRF_COOKIE_NAME}=`),
  );

  assert.equal(response.status, 200);
  assert.ok(cookieHeader);

  return {
    response,
    cookieHeader,
    cookiePair: cookieHeader.split(';')[0],
    token: response.body.data.csrfToken,
  };
};

const mutateLastCharacter = (value) =>
  `${value.slice(0, -1)}${value.endsWith('A') ? 'B' : 'A'}`;

describe('GET /api/auth/csrf', () => {
  it('emite token y cookie CSRF segura', async () => {
    const { response, cookieHeader, token } = await getCsrf();

    assert.equal(response.status, 200);
    assert.equal(typeof token, 'string');
    assert.equal(token.length, 43);
    assert.match(cookieHeader, new RegExp(`^${CSRF_COOKIE_NAME}=`));
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Strict/i);
    assert.match(cookieHeader, /Path=\//i);
    assert.doesNotMatch(cookieHeader, /Domain=/i);
    assert.doesNotMatch(cookieHeader, /Max-Age=/i);
    assert.doesNotMatch(cookieHeader, /Expires=/i);
    assert.equal(response.headers['cache-control'], 'no-store');
  });

  it('reutiliza una cookie anónima válida sin volver a emitirla', async () => {
    const first = await getCsrf();
    const second = await request(app)
      .get('/api/auth/csrf')
      .set('Cookie', first.cookiePair);

    assert.equal(second.status, 200);
    assert.equal(second.body.data.csrfToken, first.token);
    assert.equal((second.headers['set-cookie'] ?? []).length, 0);
  });

  it('rechaza cookies CSRF duplicadas', async () => {
    const { cookiePair } = await getCsrf();
    const response = await request(app)
      .get('/api/auth/csrf')
      .set('Cookie', `${cookiePair}; ${cookiePair}`);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
  });
});

describe('protección CSRF de endpoints inseguros', () => {
  it('rechaza peticiones sin Origin ni Referer', async () => {
    const response = await request(app).post('/api/unknown').send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
  });

  it('rechaza un Origin distinto al configurado', async () => {
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', 'https://evil.example')
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
  });

  it('rechaza un Origin con barra final aunque el origen base coincida', async () => {
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', `${env.corsOrigin}/`)
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
  });

  it('rechaza un Referer de otro origen', async () => {
    const response = await request(app)
      .post('/api/unknown')
      .set('Referer', 'https://evil.example/productos')
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_ORIGIN_INVALID');
  });

  it('rechaza una petición sin token CSRF', async () => {
    const { cookiePair } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Cookie', cookiePair)
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
  });

  it('permite la petición con cookie y header válidos', async () => {
    const { cookiePair, token } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Cookie', cookiePair)
      .set('X-CSRF-Token', token)
      .send({});

    assert.equal(response.status, 404);
  });

  it('rechaza un header distinto al token de la cookie', async () => {
    const { cookiePair, token } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Cookie', cookiePair)
      .set('X-CSRF-Token', mutateLastCharacter(token))
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
  });

  it('rechaza una cookie CSRF alterada', async () => {
    const { cookiePair, token } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Cookie', mutateLastCharacter(cookiePair))
      .set('X-CSRF-Token', token)
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
  });

  it('rechaza cookies CSRF duplicadas en métodos inseguros', async () => {
    const { cookiePair, token } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Cookie', `${cookiePair}; ${cookiePair}`)
      .set('X-CSRF-Token', token)
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
  });

  it('acepta Referer como respaldo de Origin', async () => {
    const { cookiePair, token } = await getCsrf();
    const response = await request(app)
      .post('/api/unknown')
      .set('Referer', `${env.corsOrigin}/productos`)
      .set('Cookie', cookiePair)
      .set('X-CSRF-Token', token)
      .send({});

    assert.equal(response.status, 404);
  });

  it('protege PUT, PATCH y DELETE', async () => {
    const { cookiePair, token } = await getCsrf();

    for (const method of ['put', 'patch', 'delete']) {
      const response = await request(app)[method]('/api/unknown')
        .set('Origin', env.corsOrigin)
        .set('Cookie', cookiePair)
        .set('X-CSRF-Token', token)
        .send({});

      assert.equal(response.status, 404, `${method} debería pasar CSRF`);
    }
  });

  it('no bloquea métodos seguros', async () => {
    const response = await request(app).get('/api/auth/csrf');

    assert.equal(response.status, 200);
  });

  it('responde al preflight CORS con credenciales y X-CSRF-Token', async () => {
    const response = await request(app)
      .options('/api/unknown')
      .set('Origin', env.corsOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'X-CSRF-Token');

    assert.equal(response.status, 204);
    assert.equal(response.headers['access-control-allow-origin'], env.corsOrigin);
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
    assert.match(
      response.headers['access-control-allow-headers'],
      /x-csrf-token/i,
    );
  });
});

describe('protección CSRF de una ruta real de mutación', () => {
  it('no ejecuta la mutación sin token CSRF', async () => {
    const before = mutationCount;
    const response = await request(testApp)
      .post('/api/mutate')
      .set('Origin', env.corsOrigin)
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_MISSING');
    assert.equal(mutationCount, before);
  });

  it('no ejecuta la mutación con token inválido', async () => {
    const { cookiePair, token } = await getCsrf(testApp);
    const before = mutationCount;
    const response = await request(testApp)
      .post('/api/mutate')
      .set('Origin', env.corsOrigin)
      .set('Cookie', cookiePair)
      .set('X-CSRF-Token', mutateLastCharacter(token))
      .send({});

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'CSRF_TOKEN_INVALID');
    assert.equal(mutationCount, before);
  });

  it('ejecuta la mutación con cookie y header válidos', async () => {
    const { cookiePair, token } = await getCsrf(testApp);
    const before = mutationCount;
    const response = await request(testApp)
      .post('/api/mutate')
      .set('Origin', env.corsOrigin)
      .set('Cookie', cookiePair)
      .set('X-CSRF-Token', token)
      .send({});

    assert.equal(response.status, 200);
    assert.equal(response.body.data.mutationCount, before + 1);
    assert.equal(mutationCount, before + 1);
  });
});
