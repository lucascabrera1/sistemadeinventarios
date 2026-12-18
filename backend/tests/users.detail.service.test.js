import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import mongoose from 'mongoose';
import User from '../src/models/User.js';
import { getUserById } from '../src/services/users.service.js';

const createQuery = ({ result, error, calls }) => ({
  select(value) {
    calls.select.push(value);
    return this;
  },
  lean() {
    calls.lean += 1;
    return error ? Promise.reject(error) : Promise.resolve(result);
  },
});

const runWithFindById = async ({ result, error }, callback) => {
  const originalFindById = User.findById;
  const calls = {
    findById: [],
    select: [],
    lean: 0,
  };

  User.findById = (value) => {
    calls.findById.push(value);
    return createQuery({ result, error, calls });
  };

  try {
    return await callback(calls);
  } finally {
    User.findById = originalFindById;
  }
};

const createUser = (overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: 'Usuario de prueba',
  email: 'usuario@example.com',
  role: 'empleado',
  active: true,
  ...overrides,
});

describe('users.service getUserById', () => {
  it('usa findById, proyecta los cinco campos y aplica una lista blanca', async () => {
    const user = createUser({
      passwordHash: 'hash-de-prueba',
      internalNote: 'dato interno',
    });
    const id = String(user._id);

    await runWithFindById({ result: user }, async (calls) => {
      const result = await getUserById(id);

      assert.equal(calls.findById.length, 1);
      assert.equal(calls.findById[0], id);
      assert.deepEqual(calls.select, ['_id name email role active']);
      assert.equal(calls.lean, 1);
      assert.deepEqual(result, {
        _id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
        active: user.active,
      });
      assert.equal(Object.hasOwn(result, 'passwordHash'), false);
      assert.equal(Object.hasOwn(result, 'internalNote'), false);
    });
  });

  it('devuelve null cuando findById no encuentra el usuario', async () => {
    await runWithFindById({ result: null }, async (calls) => {
      const result = await getUserById('0123456789abcdef01234567');

      assert.equal(result, null);
      assert.equal(calls.findById.length, 1);
      assert.deepEqual(calls.select, ['_id name email role active']);
      assert.equal(calls.lean, 1);
    });
  });

  it('propaga el error de MongoDB sin transformarlo', async () => {
    const error = new Error('fallo controlado de MongoDB');

    await runWithFindById({ error }, async () => {
      await assert.rejects(
        () => getUserById('0123456789abcdef01234567'),
        (received) => received === error,
      );
    });
  });

  it('rechaza documentos incompatibles con el contrato', async () => {
    const validId = new mongoose.Types.ObjectId();
    const cases = [
      ['_id string', createUser({ _id: String(validId) })],
      ['_id ausente', { name: 'Nombre', email: 'a@example.com', role: 'empleado', active: true }],
      ['resultado no objeto', 'no-es-un-usuario'],
      ['name ausente', createUser({ name: undefined })],
      ['name null', createUser({ name: null })],
      ['name numérico', createUser({ name: 123 })],
      ['email null', createUser({ email: null })],
      ['email numérico', createUser({ email: 123 })],
      ['role null', createUser({ role: null })],
      ['role numérico', createUser({ role: 123 })],
      ['active string', createUser({ active: 'true' })],
      ['active numérico', createUser({ active: 1 })],
      ['active null', createUser({ active: null })],
    ];

    for (const [label, result] of cases) {
      await runWithFindById({ result }, async () => {
        await assert.rejects(
          () => getUserById(String(validId)),
          /formato válido/,
          label,
        );
      });
    }
  });
});
