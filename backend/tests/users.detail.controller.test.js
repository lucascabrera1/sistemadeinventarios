import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { getUserDetail } from '../src/controllers/users.controller.js';

const getControllerError = (id) =>
  new Promise((resolve) => {
    getUserDetail({ params: { id } }, {}, resolve);
  });

const readSource = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), 'utf8');

describe('users.controller getUserDetail', () => {
  it('rechaza un ID vacío antes de llamar al servicio', async () => {
    const error = await getControllerError('');

    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'BAD_REQUEST');
  });

  it('rechaza IDs con formato inválido sin normalizarlos', async () => {
    const invalidIds = [
      '0123456789abcdef0123456',
      '0123456789abcdef012345678',
      '0123456789abcdef0123456g',
      ' 0123456789abcdef0123456',
      '0123456789abcdef0123456 ',
      '0123 56789abcdef01234567',
    ];

    for (const id of invalidIds) {
      const error = await getControllerError(id);

      assert.equal(error.statusCode, 400, id);
      assert.equal(error.code, 'BAD_REQUEST', id);
    }
  });

  it('no importa ni consulta directamente el modelo User', async () => {
    const source = await readSource(
      '../src/controllers/users.controller.js',
    );

    assert.equal(source.includes('models/User'), false);
  });

  it('mantiene el servicio independiente de Express', async () => {
    const source = await readSource('../src/services/users.service.js');

    assert.equal(source.includes("from 'express'"), false);
    assert.equal(source.includes('req.'), false);
    assert.equal(source.includes('res.'), false);
  });
});
