import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import User from '../src/models/User.js';
import { listUsers } from '../src/services/users.service.js';

const createFindStub = ({ users = [], error } = {}) => {
  const calls = {
    select: [],
    sort: [],
    skip: [],
    limit: [],
    lean: 0,
  };

  const query = {
    select(value) {
      calls.select.push(value);
      return this;
    },
    sort(value) {
      calls.sort.push(value);
      return this;
    },
    skip(value) {
      calls.skip.push(value);
      return this;
    },
    limit(value) {
      calls.limit.push(value);
      return this;
    },
    lean() {
      calls.lean += 1;
      return error ? Promise.reject(error) : Promise.resolve(users);
    },
  };

  return { calls, query };
};

const runListUsers = async ({
  query,
  users = [],
  total = users.length,
  countError,
  findError,
} = {}) => {
  const originalFind = User.find;
  const originalCountDocuments = User.countDocuments;
  const filters = {
    count: [],
    find: [],
  };
  const findStub = createFindStub({ users, error: findError });

  User.find = (filter) => {
    filters.find.push(filter);
    return findStub.query;
  };

  User.countDocuments = async (filter) => {
    filters.count.push(filter);

    if (countError) {
      throw countError;
    }

    return total;
  };

  try {
    const result = await listUsers({ query });

    return {
      result,
      filters,
      findCalls: findStub.calls,
    };
  } finally {
    User.find = originalFind;
    User.countDocuments = originalCountDocuments;
  }
};

const isInvalidQueryFor = (field) => (error) =>
  error.statusCode === 400 &&
  error.code === 'INVALID_QUERY' &&
  error.details?.[0]?.field === field;

const publicUser = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Lucas Pérez',
  email: 'lucas@example.com',
  role: 'empleado',
  active: true,
};

describe('users.service listUsers', () => {
  it('usa page 1, limit 20 y proyecta solo campos permitidos', async () => {
    const { result, filters, findCalls } = await runListUsers({
      query: {},
      users: [publicUser],
      total: 1,
    });

    assert.deepEqual(result, {
      users: [publicUser],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      },
    });
    assert.deepEqual(filters.count, [{}]);
    assert.deepEqual(filters.find, [{}]);
    assert.equal(filters.count[0], filters.find[0]);
    assert.deepEqual(findCalls.select, [
      '_id name email role active',
    ]);
    assert.deepEqual(findCalls.sort, [{ createdAt: -1, _id: -1 }]);
    assert.deepEqual(findCalls.skip, [0]);
    assert.deepEqual(findCalls.limit, [20]);
    assert.equal(findCalls.lean, 1);
  });

  it('aplica paginación y calcula skip, total y totalPages', async () => {
    const { result, findCalls } = await runListUsers({
      query: {
        page: '3',
        limit: '5',
      },
      users: [publicUser],
      total: 12,
    });

    assert.deepEqual(result.meta, {
      page: 3,
      limit: 5,
      total: 12,
      totalPages: 3,
    });
    assert.deepEqual(findCalls.skip, [10]);
    assert.deepEqual(findCalls.limit, [5]);
  });

  it('acepta limit 100 y rechaza limit 101', async () => {
    const accepted = await runListUsers({
      query: { limit: '100' },
      total: 1,
    });

    assert.equal(accepted.result.meta.limit, 100);
    assert.deepEqual(accepted.findCalls.limit, [100]);

    await assert.rejects(
      runListUsers({
        query: { limit: '101' },
        total: 1,
      }),
      isInvalidQueryFor('limit'),
    );
  });

  it('devuelve data vacía si la página supera las disponibles', async () => {
    const { result } = await runListUsers({
      query: {
        page: '4',
        limit: '2',
      },
      users: [],
      total: 3,
    });

    assert.deepEqual(result.users, []);
    assert.deepEqual(result.meta, {
      page: 4,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
  });

  it('calcula totalPages 0 cuando total es 0', async () => {
    const { result } = await runListUsers({
      query: {},
      users: [],
      total: 0,
    });

    assert.deepEqual(result.users, []);
    assert.deepEqual(result.meta, {
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });

  it('rechaza page y limit vacíos', async () => {
    for (const [field, query] of [
      ['page', { page: '' }],
      ['limit', { limit: '' }],
    ]) {
      await assert.rejects(
        runListUsers({ query, total: 1 }),
        isInvalidQueryFor(field),
      );
    }
  });

  it('rechaza parámetros repetidos o no simples', async () => {
    for (const [field, query] of [
      ['page', { page: ['1', '2'] }],
      ['limit', { limit: { value: '1' } }],
      ['search', { search: ['lucas', 'ana'] }],
      ['search', { search: { value: 'lucas' } }],
    ]) {
      await assert.rejects(
        runListUsers({ query, total: 1 }),
        isInvalidQueryFor(field),
      );
    }
  });

  it('rechaza valores numéricos inválidos', async () => {
    for (const value of ['0', '-1', '1.5', 'abc', '1e2', ' 1', '+1']) {
      await assert.rejects(
        runListUsers({
          query: { page: value },
          total: 1,
        }),
        isInvalidQueryFor('page'),
      );
      await assert.rejects(
        runListUsers({
          query: { limit: value },
          total: 1,
        }),
        isInvalidQueryFor('limit'),
      );
    }
  });

  it('rechaza page no seguro', async () => {
    await assert.rejects(
      runListUsers({
        query: { page: '9007199254740992' },
        total: 1,
      }),
      isInvalidQueryFor('page'),
    );
  });

  it('rechaza un skip no seguro', async () => {
    await assert.rejects(
      runListUsers({
        query: {
          page: '9007199254740991',
          limit: '20',
        },
        total: 1,
      }),
      isInvalidQueryFor('page'),
    );
  });

  it('aplica trim a search y lo usa como filtro literal', async () => {
    const { filters } = await runListUsers({
      query: { search: '  Lucas@Example.com  ' },
      total: 0,
    });

    assert.deepEqual(filters.count, [
      {
        email: {
          $regex: 'Lucas@Example\\.com',
          $options: 'i',
        },
      },
    ]);
    assert.deepEqual(filters.find, filters.count);
  });

  it('ignora search vacío o con solo espacios', async () => {
    for (const search of ['', '   ']) {
      const { filters } = await runListUsers({
        query: { search },
        total: 0,
      });

      assert.deepEqual(filters.count, [{}]);
      assert.deepEqual(filters.find, [{}]);
    }
  });

  it('valida la longitud de search después del trim', async () => {
    const acceptedSearch = `  ${'a'.repeat(254)}  `;
    const accepted = await runListUsers({
      query: { search: acceptedSearch },
      total: 0,
    });

    assert.equal(
      accepted.filters.count[0].email.$regex,
      'a'.repeat(254),
    );

    await assert.rejects(
      runListUsers({
        query: { search: 'a'.repeat(255) },
        total: 0,
      }),
      isInvalidQueryFor('search'),
    );
  });

  it('escapa todos los metacaracteres regex', async () => {
    const search = 'a.b+c*?(d)[e]{f}^$|';
    const expected = 'a\\.b\\+c\\*\\?\\(d\\)\\[e\\]\\{f\\}\\^\\$\\|';
    const { filters } = await runListUsers({
      query: { search },
      total: 0,
    });

    assert.equal(filters.count[0].email.$regex, expected);
    assert.equal(filters.count[0].email.$options, 'i');

    const backslash = await runListUsers({
      query: { search: '\\' },
      total: 0,
    });

    assert.equal(backslash.filters.count[0].email.$regex, '\\\\');
  });

  it('ignora parámetros desconocidos', async () => {
    const { result } = await runListUsers({
      query: {
        unknown: 'value',
      },
      total: 1,
    });

    assert.equal(result.meta.page, 1);
    assert.equal(result.meta.limit, 20);
  });

  it('propaga errores inesperados de MongoDB', async () => {
    const countError = new Error('fallo de conteo');
    const findError = new Error('fallo de listado');

    await assert.rejects(
      runListUsers({
        query: {},
        countError,
      }),
      (error) => error === countError,
    );
    await assert.rejects(
      runListUsers({
        query: {},
        findError,
      }),
      (error) => error === findError,
    );
  });
});
