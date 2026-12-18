import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import mongoose from 'mongoose';
import User from '../src/models/User.js';
import { updateUserById } from '../src/services/users.service.js';

const BASE_DATE = new Date('2026-01-01T00:00:00.000Z');
const VALID_ID = '0123456789abcdef01234567';

const createUser = (overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: 'Usuario de prueba',
  email: 'usuario@example.com',
  role: 'empleado',
  active: true,
  passwordHash: 'hash-de-prueba',
  createdAt: BASE_DATE,
  updatedAt: BASE_DATE,
  internalNote: 'nota-interna',
  ...overrides,
});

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

const createUpdateQuery = ({ result, error, calls }) => ({
  select(value) {
    calls.select.push(value);
    return this;
  },
  lean() {
    calls.lean += 1;
    return error ? Promise.reject(error) : Promise.resolve(result);
  },
});

const withUserStubs = async (
  {
    findByIdResults = [],
    findByIdError,
    existsResult = null,
    existsError,
    updateResult,
    updateError,
  } = {},
  operation,
) => {
  const originalFindById = User.findById;
  const originalExists = User.exists;
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  const calls = {
    findById: [],
    findByIdQueries: [],
    exists: [],
    update: null,
    updateCalls: null,
  };
  let findByIdIndex = 0;

  User.findById = (id) => {
    calls.findById.push(id);

    if (findByIdError) {
      const query = createQuery({ error: findByIdError, calls: { select: [], lean: 0 } });
      return query;
    }

    const result =
      typeof findByIdResults === 'function'
        ? findByIdResults(id, findByIdIndex)
        : findByIdResults[findByIdIndex] ?? null;
    const queryCalls = { select: [], lean: 0 };

    findByIdIndex += 1;
    calls.findByIdQueries.push(queryCalls);

    return createQuery({ result, calls: queryCalls });
  };

  User.exists = async (filter) => {
    calls.exists.push(filter);

    if (existsError) {
      throw existsError;
    }

    return existsResult;
  };

  User.findOneAndUpdate = (filter, update, options) => {
    calls.update = { filter, update, options };
    calls.updateCalls = { select: [], lean: 0 };

    const result =
      typeof updateResult === 'function'
        ? updateResult({ filter, update, options })
        : updateResult;

    return createUpdateQuery({
      result,
      error: updateError,
      calls: calls.updateCalls,
    });
  };

  try {
    return await operation(calls);
  } finally {
    User.findById = originalFindById;
    User.exists = originalExists;
    User.findOneAndUpdate = originalFindOneAndUpdate;
  }
};

const isValidationErrorFor = (field) => (error) =>
  error.statusCode === 400 &&
  error.code === 'VALIDATION_ERROR' &&
  error.details?.[0]?.field === field;

const assertNoWrites = (calls) => {
  assert.deepEqual(calls.exists, []);
  assert.equal(calls.update, null);
};

describe('users.service updateUserById', () => {
  it('valida el cuerpo antes de consultar MongoDB', async () => {
    const cases = [
      ['body', null],
      ['body', undefined],
      ['body', []],
      ['body', 'texto'],
      ['body', 123],
      ['body', true],
      ['body', {}],
      ['role', { role: 'admin' }],
      ['password', { password: 'clave' }],
      ['passwordHash', { passwordHash: 'hash' }],
      ['_id', { _id: VALID_ID }],
      ['name', { name: 'a' }],
      ['name', { name: 123 }],
      ['name', { name: 'a'.repeat(81) }],
      ['email', { email: 'sin-arroba' }],
      ['email', { email: 123 }],
      ['active', { active: 'true' }],
      ['active', { active: 1 }],
      ['unknown', { unknown: 'valor' }],
    ];

    for (const [field, body] of cases) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => updateUserById(VALID_ID, body),
          isValidationErrorFor(field),
          `${field}: ${String(body)}`,
        );
        assert.deepEqual(calls.findById, []);
        assertNoWrites(calls);
      });
    }
  });

  it('actualiza solo los campos modificados y serializa una lista blanca', async () => {
    const target = createUser();
    const updated = createUser({
      name: 'Nuevo Nombre',
      email: 'nuevo@example.com',
      active: false,
      passwordHash: 'otro-hash',
      internalNote: 'otra-nota',
    });

    await withUserStubs(
      { findByIdResults: [target], updateResult: updated },
      async (calls) => {
        const result = await updateUserById(String(target._id), {
          name: '  Nuevo Nombre  ',
          email: '  NUEVO@EXAMPLE.COM  ',
          active: false,
        });

        assert.deepEqual(calls.findById, [String(target._id)]);
        assert.deepEqual(calls.findByIdQueries[0].select, [
          '_id name email role active',
        ]);
        assert.deepEqual(calls.exists, [
          {
            _id: { $ne: target._id },
            email: 'nuevo@example.com',
          },
        ]);
        assert.deepEqual(calls.update.filter, {
          _id: target._id,
          role: 'empleado',
        });
        assert.deepEqual(calls.update.update, {
          $set: {
            name: 'Nuevo Nombre',
            email: 'nuevo@example.com',
            active: false,
          },
        });
        assert.deepEqual(calls.update.options, {
          new: true,
          runValidators: true,
        });
        assert.deepEqual(calls.updateCalls.select, [
          '_id name email role active',
        ]);
        assert.equal(calls.updateCalls.lean, 1);
        assert.deepEqual(Object.keys(result).sort(), [
          '_id',
          'active',
          'email',
          'name',
          'role',
        ]);
        assert.equal(result.name, 'Nuevo Nombre');
        assert.equal(result.email, 'nuevo@example.com');
        assert.equal(result.role, 'empleado');
        assert.equal(result.active, false);
        assert.equal(JSON.stringify(result).includes('passwordHash'), false);
        assert.equal(JSON.stringify(result).includes('internalNote'), false);
      },
    );
  });

  it('devuelve el usuario actual sin escribir cuando no hay cambios reales', async () => {
    const target = createUser({
      name: 'Usuario Normalizado',
      email: 'usuario@example.com',
      active: true,
    });

    for (const body of [
      { name: '  Usuario Normalizado  ' },
      { email: '  USUARIO@EXAMPLE.COM  ' },
      { active: true },
      {
        name: 'Usuario Normalizado',
        email: 'usuario@example.com',
        active: true,
      },
    ]) {
      await withUserStubs(
        { findByIdResults: [target] },
        async (calls) => {
          const result = await updateUserById(String(target._id), body);

          assert.deepEqual(result, {
            _id: String(target._id).toLowerCase(),
            name: target.name,
            email: target.email,
            role: target.role,
            active: target.active,
          });
          assertNoWrites(calls);
        },
      );
    }
  });

  it('rechaza un administrador objetivo sin escribir', async () => {
    const target = createUser({ role: 'admin' });

    await withUserStubs(
      { findByIdResults: [target] },
      async (calls) => {
        await assert.rejects(
          () => updateUserById(String(target._id), { name: 'Otro nombre' }),
          (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
        );
        assert.deepEqual(calls.findById, [String(target._id)]);
        assertNoWrites(calls);
      },
    );
  });

  it('responde USER_NOT_FOUND cuando el usuario no existe', async () => {
    await withUserStubs(
      { findByIdResults: [null] },
      async (calls) => {
        await assert.rejects(
          () => updateUserById(VALID_ID, { name: 'Otro nombre' }),
          (error) =>
            error.statusCode === 404 &&
            error.code === 'USER_NOT_FOUND',
        );
        assert.deepEqual(calls.findById, [VALID_ID]);
        assertNoWrites(calls);
      },
    );
  });

  it('permite actualizar y reactivar empleados inactivos', async () => {
    const target = createUser({ active: false });
    const updated = createUser({ active: true });

    await withUserStubs(
      { findByIdResults: [target], updateResult: updated },
      async (calls) => {
        const result = await updateUserById(String(target._id), {
          active: true,
        });

        assert.deepEqual(calls.update.update, {
          $set: {
            active: true,
          },
        });
        assert.equal(result.active, true);
      },
    );
  });

  it('rechaza un email duplicado sin actualizar', async () => {
    const target = createUser();
    const duplicate = createUser({ email: 'duplicado@example.com' });

    await withUserStubs(
      {
        findByIdResults: [target],
        existsResult: { _id: duplicate._id },
      },
      async (calls) => {
        await assert.rejects(
          () =>
            updateUserById(String(target._id), {
              email: 'duplicado@example.com',
            }),
          (error) =>
            error.statusCode === 409 &&
            error.code === 'EMAIL_ALREADY_EXISTS',
        );
        assert.equal(calls.exists.length, 1);
        assert.equal(calls.update, null);
      },
    );
  });

  it('convierte E11000 en EMAIL_ALREADY_EXISTS', async () => {
    const target = createUser();
    const duplicateError = Object.assign(new Error('duplicado'), {
      code: 11000,
      keyValue: { email: 'duplicado@example.com' },
    });

    await withUserStubs(
      {
        findByIdResults: [target],
        updateError: duplicateError,
      },
      async (calls) => {
        await assert.rejects(
          () =>
            updateUserById(String(target._id), {
              email: 'duplicado@example.com',
            }),
          (error) =>
            error.statusCode === 409 &&
            error.code === 'EMAIL_ALREADY_EXISTS',
        );
        assert.equal(calls.exists.length, 1);
      },
    );
  });

  it('resuelve una actualización nula releyendo el usuario', async () => {
    const target = createUser();
    const promoted = createUser({ role: 'admin' });

    await withUserStubs(
      {
        findByIdResults: [target, promoted],
        updateResult: null,
      },
      async (calls) => {
        await assert.rejects(
          () => updateUserById(String(target._id), { name: 'Otro nombre' }),
          (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
        );
        assert.deepEqual(calls.findById, [
          String(target._id),
          target._id,
        ]);
      },
    );

    await withUserStubs(
      {
        findByIdResults: [target, null],
        updateResult: null,
      },
      async (calls) => {
        await assert.rejects(
          () => updateUserById(String(target._id), { name: 'Otro nombre' }),
          (error) =>
            error.statusCode === 404 &&
            error.code === 'USER_NOT_FOUND',
        );
        assert.deepEqual(calls.findById, [
          String(target._id),
          target._id,
        ]);
      },
    );
  });

  it('rechaza un documento objetivo incompatible antes de escribir', async () => {
    const target = createUser({ active: 'true' });

    await withUserStubs(
      { findByIdResults: [target] },
      async (calls) => {
        await assert.rejects(
          () => updateUserById(String(target._id), { name: 'Otro nombre' }),
          (error) =>
            error instanceof Error &&
            error.message ===
              'El campo active del usuario no tiene un formato válido',
        );
        assert.deepEqual(calls.findById, [String(target._id)]);
        assertNoWrites(calls);
      },
    );
  });

  it('propaga errores inesperados sin transformarlos', async () => {
    const findError = new Error('fallo de lectura');
    const existsError = new Error('fallo de duplicado');
    const updateError = new Error('fallo de actualización');

    await withUserStubs(
      { findByIdError: findError },
      async () => {
        await assert.rejects(
          () => updateUserById(VALID_ID, { name: 'Otro nombre' }),
          (error) => error === findError,
        );
      },
    );

    await withUserStubs(
      { findByIdResults: [createUser()], existsError },
      async () => {
        await assert.rejects(
          () =>
            updateUserById(VALID_ID, {
              email: 'nuevo@example.com',
            }),
          (error) => error === existsError,
        );
      },
    );

    await withUserStubs(
      {
        findByIdResults: [createUser()],
        updateError,
      },
      async () => {
        await assert.rejects(
          () => updateUserById(VALID_ID, { name: 'Otro nombre' }),
          (error) => error === updateError,
        );
      },
    );
  });
});
