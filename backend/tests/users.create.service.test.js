import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../src/models/User.js';
import { createUser } from '../src/services/users.service.js';

const VALID_BODY = Object.freeze({
  name: 'José   Pérez',
  email: 'empleado@example.com',
  password: 'clave segura 123',
});

const createDocument = (input, overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: input.name,
  email: input.email,
  passwordHash: input.passwordHash,
  role: input.role,
  active: input.active,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  internalNote: 'dato-interno',
  ...overrides,
});

const withUserStubs = async (
  {
    existsResult = null,
    existsError,
    createError,
    createResult,
  } = {},
  operation,
) => {
  const originalExists = User.exists;
  const originalCreate = User.create;
  const calls = {
    order: [],
    exists: [],
    create: [],
  };

  User.exists = async (filter) => {
    calls.order.push('exists');
    calls.exists.push(filter);

    if (existsError) {
      throw existsError;
    }

    return existsResult;
  };

  User.create = async (document) => {
    calls.order.push('create');
    calls.create.push(document);

    if (createError) {
      throw createError;
    }

    if (typeof createResult === 'function') {
      return createResult(document);
    }

    return createResult ?? createDocument(document);
  };

  try {
    return await operation(calls);
  } finally {
    User.exists = originalExists;
    User.create = originalCreate;
  }
};

const isValidationErrorFor = (field) => (error) =>
  error.statusCode === 400 &&
  error.code === 'VALIDATION_ERROR' &&
  error.details?.[0]?.field === field;

const assertNoWrites = (calls) => {
  assert.deepEqual(calls.order, []);
  assert.deepEqual(calls.exists, []);
  assert.deepEqual(calls.create, []);
};

describe('users.service createUser', () => {
  it('normaliza nombre y email, no modifica la contraseña y fuerza rol y estado', async () => {
    const body = {
      name: '  José   Pérez  ',
      email: '  Empleado@Example.COM  ',
      password: '  clave segura 123  ',
    };
    let createdDocument;

    await withUserStubs(
      {
        createResult: (document) => {
          createdDocument = createDocument(document);
          return createdDocument;
        },
      },
      async (calls) => {
        const result = await createUser(body);

        assert.deepEqual(calls.order, ['exists', 'create']);
        assert.deepEqual(calls.exists, [{ email: 'empleado@example.com' }]);
        assert.equal(calls.create.length, 1);

        const document = calls.create[0];

        assert.equal(document.name, 'José   Pérez');
        assert.equal(document.email, 'empleado@example.com');
        assert.equal(document.role, 'empleado');
        assert.equal(document.active, true);
        assert.equal(typeof document.passwordHash, 'string');
        assert.equal(document.passwordHash.includes(body.password), false);
        assert.equal(bcrypt.getRounds(document.passwordHash), 12);
        assert.equal(
          await bcrypt.compare(body.password, document.passwordHash),
          true,
        );
        assert.equal(
          await bcrypt.compare(body.password.trim(), document.passwordHash),
          false,
        );

        assert.deepEqual(Object.keys(document).sort(), [
          'active',
          'email',
          'name',
          'passwordHash',
          'role',
        ]);
        assert.deepEqual(Object.keys(result).sort(), [
          '_id',
          'active',
          'email',
          'name',
          'role',
        ]);
        assert.equal(result.name, 'José   Pérez');
        assert.equal(result.email, 'empleado@example.com');
        assert.equal(result.role, 'empleado');
        assert.equal(result.active, true);
        assert.equal(
          result._id,
          String(createdDocument._id).toLowerCase(),
        );
        assert.equal(JSON.stringify(result).includes('passwordHash'), false);
        assert.equal(JSON.stringify(result).includes('internalNote'), false);
      },
    );
  });

  it('serializa exactamente la lista blanca aunque el documento tenga campos extra', async () => {
    await withUserStubs(
      {
        createResult: (document) =>
          createDocument(document, {
            passwordHash: 'hash-de-prueba',
            extra: 'no-debe-salir',
          }),
      },
      async () => {
        const result = await createUser(VALID_BODY);

        assert.deepEqual(Object.keys(result).sort(), [
          '_id',
          'active',
          'email',
          'name',
          'role',
        ]);
        assert.equal(Object.hasOwn(result, 'passwordHash'), false);
        assert.equal(Object.hasOwn(result, 'extra'), false);
      },
    );
  });

  it('rechaza campos ausentes sin consultar ni crear usuarios', async () => {
    for (const field of ['name', 'email', 'password']) {
      const body = { ...VALID_BODY };
      delete body[field];

      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser(body),
          isValidationErrorFor(field),
          field,
        );
        assertNoWrites(calls);
      });
    }
  });

  it('rechaza propiedades adicionales, incluidos role y active', async () => {
    for (const extra of [
      { role: 'admin' },
      { active: false },
      { unknown: 'valor' },
      { passwordHash: 'hash-manipulado' },
    ]) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser({ ...VALID_BODY, ...extra }),
          isValidationErrorFor(Object.keys(extra)[0]),
        );
        assertNoWrites(calls);
      });
    }
  });

  it('rechaza cuerpos que no sean objetos válidos', async () => {
    for (const body of [null, undefined, [], 'texto', 123, true]) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser(body),
          isValidationErrorFor('body'),
        );
        assertNoWrites(calls);
      });
    }
  });

  it('valida el nombre después de trim y conserva espacios internos', async () => {
    for (const name of [undefined, null, 123, '', '   ', 'a']) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser({ ...VALID_BODY, name }),
          isValidationErrorFor('name'),
          String(name),
        );
        assertNoWrites(calls);
      });
    }

    await withUserStubs({}, async () => {
      await assert.rejects(
        () => createUser({ ...VALID_BODY, name: 'a'.repeat(81) }),
        isValidationErrorFor('name'),
      );
    });

    const acceptedName = `  ${'A'.padEnd(80, 'b')}  `;

    await withUserStubs({}, async (calls) => {
      await createUser({ ...VALID_BODY, name: acceptedName });

      assert.equal(calls.create[0].name.length, 80);
    });
  });

  it('normaliza y valida el email antes de consultar duplicados', async () => {
    for (const email of [
      undefined,
      null,
      123,
      '',
      '   ',
      'sin-arroba',
      'a@b',
      `${'a'.repeat(243)}@example.com`,
    ]) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser({ ...VALID_BODY, email }),
          isValidationErrorFor('email'),
          String(email),
        );
        assertNoWrites(calls);
      });
    }
  });

  it('valida la contraseña sin normalizarla y respeta el límite de 72 bytes', async () => {
    for (const password of [
      undefined,
      null,
      123,
      '',
      '1234567',
      'a'.repeat(73),
      '😀'.repeat(19),
    ]) {
      await withUserStubs({}, async (calls) => {
        await assert.rejects(
          () => createUser({ ...VALID_BODY, password }),
          isValidationErrorFor('password'),
          String(password),
        );
        assertNoWrites(calls);
      });
    }

    await withUserStubs({}, async (calls) => {
      await createUser({ ...VALID_BODY, password: '😀'.repeat(18) });

      assert.equal(calls.create.length, 1);
    });
  });

  it('detecta un email duplicado y no ejecuta la creación', async () => {
    await withUserStubs(
      { existsResult: { _id: new mongoose.Types.ObjectId() } },
      async (calls) => {
        await assert.rejects(
          () => createUser(VALID_BODY),
          (error) =>
            error.statusCode === 409 &&
            error.code === 'EMAIL_ALREADY_EXISTS',
        );

        assert.deepEqual(calls.order, ['exists']);
        assert.deepEqual(calls.exists, [{ email: VALID_BODY.email }]);
        assert.deepEqual(calls.create, []);
      },
    );
  });

  it('convierte E11000 en EMAIL_ALREADY_EXISTS', async () => {
    await withUserStubs(
      {
        createError: Object.assign(new Error('duplicado'), {
          code: 11000,
          keyValue: { email: VALID_BODY.email },
        }),
      },
      async () => {
        await assert.rejects(
          () => createUser(VALID_BODY),
          (error) =>
            error.statusCode === 409 &&
            error.code === 'EMAIL_ALREADY_EXISTS' &&
            /email/i.test(error.message) &&
            error.message.includes(VALID_BODY.email) === false,
        );
      },
    );
  });

  it('propaga errores inesperados de la comprobación de duplicados', async () => {
    const error = new Error('fallo de existencia');

    await withUserStubs({ existsError: error }, async () => {
      await assert.rejects(
        () => createUser(VALID_BODY),
        (received) => received === error,
      );
    });
  });

  it('propaga errores inesperados de la creación', async () => {
    const error = new Error('fallo de creación');

    await withUserStubs({ createError: error }, async () => {
      await assert.rejects(
        () => createUser(VALID_BODY),
        (received) => received === error,
      );
    });
  });

  it('falla sin devolver una respuesta parcial si la serialización es inválida', async () => {
    await withUserStubs(
      { createResult: { _id: 'no-es-object-id', name: 'Nombre' } },
      async () => {
        await assert.rejects(
          () => createUser(VALID_BODY),
          /formato válido/,
        );
      },
    );
  });
});
