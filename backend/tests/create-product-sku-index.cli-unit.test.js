import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { before, describe, it } from 'node:test';
import mongoose from 'mongoose';

const execFileAsync = promisify(execFile);
const TEST_FILE_PATH = fileURLToPath(import.meta.url);
const BACKEND_DIR = fileURLToPath(new URL('..', import.meta.url));
const IS_OPERATIONAL_CHILD =
  process.env.PRODUCT_SKU_INDEX_OPERATIONAL_CHILD === '1';

const VALID_URI =
  'mongodb://127.0.0.1:27018/inventario?replicaSet=rs0';
const VALID_CONNECTION = {
  host: '127.0.0.1',
  port: 27018,
  name: 'inventario',
};

const createIndex = (overrides = {}) => ({
  v: 2,
  key: { sku: 1 },
  name: 'sku_unique_idx',
  unique: true,
  ...overrides,
});

const createHarness = ({
  initialIndexes = [],
  duplicateSkuDocuments = 0,
  duplicateSkuGroups = 0,
  invalidSkuDocuments = 0,
  auditRows,
  connection = VALID_CONNECTION,
} = {}) => {
  const state = {
    connected: 0,
    disconnected: 0,
    aggregateCalls: 0,
    indexListCalls: 0,
    createIndexCalls: [],
    collectionCalls: 0,
    collectionName: null,
    documentWrites: 0,
    indexDrops: 0,
    pipeline: null,
  };

  let indexes = initialIndexes;

  const collection = {
    aggregate: (pipeline) => {
      state.aggregateCalls += 1;
      state.pipeline = pipeline;

      const rows =
        auditRows === undefined
          ? [
              {
                duplicates:
                  duplicateSkuDocuments > 0
                    ? [
                        {
                          _id: null,
                          duplicateSkuGroups,
                          duplicateSkuDocuments,
                        },
                      ]
                    : [],
                invalid:
                  invalidSkuDocuments > 0
                    ? [{ documents: invalidSkuDocuments }]
                    : [],
              },
            ]
          : auditRows;

      return {
        toArray: async () => rows,
      };
    },
    indexes: async () => {
      state.indexListCalls += 1;
      return indexes;
    },
    createIndex: async (key, options) => {
      state.createIndexCalls.push({ key, options });
      indexes = [...indexes, createIndex()];
      return 'sku_unique_idx';
    },
    insertOne: async () => {
      state.documentWrites += 1;
    },
    updateOne: async () => {
      state.documentWrites += 1;
    },
    deleteOne: async () => {
      state.documentWrites += 1;
    },
    drop: async () => {
      state.indexDrops += 1;
    },
    dropIndex: async () => {
      state.indexDrops += 1;
    },
  };

  const db = {
    collection: (name) => {
      state.collectionCalls += 1;
      state.collectionName = name;
      return collection;
    },
  };

  const dependencies = {
    uri: VALID_URI,
    connect: async () => {
      state.connected += 1;
      return { ...connection, db };
    },
    disconnect: async () => {
      state.disconnected += 1;
    },
  };

  return { collection, db, dependencies, state };
};

const captureWarnings = async (callback) => {
  const originalWarn = console.warn;
  const warnings = [];

  console.warn = (message) => warnings.push(message);

  try {
    const result = await callback();
    return { result, warnings };
  } finally {
    console.warn = originalWarn;
  }
};

const rejectError = async (promise) => {
  let caught;

  await assert.rejects(promise, (error) => {
    caught = error;
    return true;
  });

  return caught;
};

const runOperationalScenarios = async (runCreateProductSkuIndex) => {
  const scenarios = {
    targets: async () => {
      const invalidUris = [
        'mongodb://127.0.0.1:27017/inventario?replicaSet=rs0',
        'mongodb://localhost:27018/inventario?replicaSet=rs0',
        'mongodb://127.0.0.1:27018/inventario_test?replicaSet=rs0',
        'mongodb://127.0.0.1:27018/inventario?replicaSet=rs1',
        'mongodb://127.0.0.1:27018/inventario',
      ];

      for (const uri of invalidUris) {
        const { dependencies, state } = createHarness();

        await assert.rejects(
          runCreateProductSkuIndex({ ...dependencies, uri }),
          (error) => error.code === 'TARGET_INVALID',
        );
        assert.equal(state.connected, 0);
        assert.equal(state.disconnected, 0);
      }

      const extraOptionsHarness = createHarness();

      await assert.rejects(
        runCreateProductSkuIndex({
          ...extraOptionsHarness.dependencies,
          uri: invalidUris[0],
          runtimeEnv: { isTest: false },
          allowTestEnv: true,
          skipTestGuard: true,
          host: '127.0.0.1',
          port: 27018,
          databaseName: 'inventario',
          replicaSet: 'rs0',
          target: VALID_CONNECTION,
        }),
        (error) => error.code === 'TARGET_INVALID',
      );
      assert.equal(extraOptionsHarness.state.connected, 0);
      assert.equal(extraOptionsHarness.state.disconnected, 0);

      const invalidConnections = [
        { host: 'localhost', port: 27018, name: 'inventario' },
        { host: '127.0.0.1', port: 27017, name: 'inventario' },
        { host: '127.0.0.1', port: 27018, name: 'inventario_test' },
      ];

      for (const connection of invalidConnections) {
        const { dependencies, state } = createHarness({ connection });

        await assert.rejects(
          runCreateProductSkuIndex(dependencies),
          (error) => error.code === 'TARGET_CONNECTION_INVALID',
        );
        assert.equal(state.connected, 1);
        assert.equal(state.disconnected, 1);
        assert.equal(state.collectionCalls, 0);
      }

      assert.equal(mongoose.connection.readyState, 0);

      return {
        invalidUriCount: invalidUris.length,
        invalidConnectionCount: invalidConnections.length,
      };
    },

    create: async () => {
      const { dependencies, state } = createHarness({
        auditRows: [{ duplicates: [], invalid: [] }],
      });
      const result = await runCreateProductSkuIndex(dependencies);

      assert.equal(result.outcome, 'created');
      assert.equal(result.indexName, 'sku_unique_idx');
      assert.equal(state.collectionName, 'products');
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 2);
      assert.deepEqual(state.createIndexCalls, [
        {
          key: { sku: 1 },
          options: { unique: true, name: 'sku_unique_idx' },
        },
      ]);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        outcome: result.outcome,
        indexName: result.indexName,
        indexListCalls: state.indexListCalls,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
      };
    },

    verify: async () => {
      const { dependencies, state } = createHarness({
        initialIndexes: [createIndex()],
      });
      const result = await runCreateProductSkuIndex(dependencies);

      assert.equal(result.outcome, 'verified');
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 1);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        outcome: result.outcome,
        indexListCalls: state.indexListCalls,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
      };
    },

    duplicates: async () => {
      const { dependencies, state } = createHarness({
        duplicateSkuDocuments: 2,
        duplicateSkuGroups: 1,
      });
      const error = await rejectError(
        runCreateProductSkuIndex(dependencies),
      );

      assert.equal(error.code, 'SKU_DUPLICATES');
      assert.equal(
        error.message,
        'Se detectaron 2 documentos con SKU duplicado en 1 grupo. No se creó el índice.',
      );
      assert.deepEqual(error.details, {
        duplicateSkuGroups: 1,
        duplicateSkuDocuments: 2,
        invalidSkuDocuments: 0,
      });
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 0);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        errorCode: error.code,
        duplicateSkuDocuments: error.details.duplicateSkuDocuments,
        invalidSkuDocuments: error.details.invalidSkuDocuments,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
      };
    },

    invalid: async () => {
      const { dependencies, state } = createHarness({
        invalidSkuDocuments: 3,
      });
      const error = await rejectError(
        runCreateProductSkuIndex(dependencies),
      );

      assert.equal(error.code, 'SKU_INVALID');
      assert.equal(
        error.message,
        'Se detectaron 3 documentos con SKU inválido. No se creó el índice.',
      );
      assert.deepEqual(error.details, {
        duplicateSkuGroups: 0,
        duplicateSkuDocuments: 0,
        invalidSkuDocuments: 3,
      });
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 0);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        errorCode: error.code,
        invalidSkuDocuments: error.details.invalidSkuDocuments,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
        documentWrites: state.documentWrites,
        indexDrops: state.indexDrops,
      };
    },

    both: async () => {
      const { dependencies, state } = createHarness({
        duplicateSkuDocuments: 4,
        duplicateSkuGroups: 2,
        invalidSkuDocuments: 3,
      });
      const error = await rejectError(
        runCreateProductSkuIndex(dependencies),
      );

      assert.equal(error.code, 'SKU_DUPLICATES_AND_INVALID');
      assert.equal(
        error.message,
        'Se detectaron 4 documentos con SKU duplicado en 2 grupos y 3 documentos con SKU inválido. No se creó el índice.',
      );
      assert.deepEqual(error.details, {
        duplicateSkuGroups: 2,
        duplicateSkuDocuments: 4,
        invalidSkuDocuments: 3,
      });
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 0);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        errorCode: error.code,
        duplicateSkuDocuments: error.details.duplicateSkuDocuments,
        invalidSkuDocuments: error.details.invalidSkuDocuments,
        message: error.message,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
        documentWrites: state.documentWrites,
        indexDrops: state.indexDrops,
      };
    },

    skuFormat: async () => {
      const { dependencies, state } = createHarness();
      await runCreateProductSkuIndex(dependencies);

      const invalidStages = state.pipeline?.[0]?.$facet?.invalid;

      assert.equal(Array.isArray(invalidStages), true);

      const matchStage = invalidStages.find((stage) => stage.$match);
      const condition = matchStage?.$match?.$expr?.$cond;
      const regexMatch = condition?.[1]?.$not?.[0]?.$regexMatch;

      assert.deepEqual(condition?.[0], {
        $eq: [{ $type: '$sku' }, 'string'],
      });
      assert.equal(condition?.[2], true);
      assert.equal(regexMatch?.input, '$sku');

      const pattern = new RegExp(regexMatch.regex);

      return {
        validMin: pattern.test('ABC'),
        validMax: pattern.test('A'.repeat(50)),
        lowercase: pattern.test('abc'),
        spaces: pattern.test('ABC DEF'),
        unicode: pattern.test('ÁBC'),
        disallowed: pattern.test('ABC.1'),
        trailingNewline: pattern.test('ABC\n'),
        empty: pattern.test(''),
        tooShort: pattern.test('AB'),
        tooLong: pattern.test('A'.repeat(51)),
        nonStringIsInvalid:
          condition?.[0]?.$eq?.[0]?.$type === '$sku' &&
          condition?.[0]?.$eq?.[1] === 'string' &&
          condition?.[2] === true,
      };
    },

    zeroAuditRows: async () => {
      const { dependencies, state } = createHarness({
        auditRows: [],
      });
      const error = await rejectError(
        runCreateProductSkuIndex(dependencies),
      );

      assert.equal(error.code, 'SKU_AUDIT_UNAVAILABLE');
      assert.equal(state.connected, 1);
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 0);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        errorCode: error.code,
        aggregateCalls: state.aggregateCalls,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
        documentWrites: state.documentWrites,
        indexDrops: state.indexDrops,
      };
    },

    multipleAuditRows: async () => {
      const validAudit = { duplicates: [], invalid: [] };
      const { dependencies, state } = createHarness({
        auditRows: [validAudit, validAudit],
      });
      const error = await rejectError(
        runCreateProductSkuIndex(dependencies),
      );

      assert.equal(error.code, 'SKU_AUDIT_UNAVAILABLE');
      assert.equal(state.connected, 1);
      assert.equal(state.aggregateCalls, 1);
      assert.equal(state.indexListCalls, 0);
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);
      assert.equal(state.documentWrites, 0);
      assert.equal(state.indexDrops, 0);

      return {
        errorCode: error.code,
        aggregateCalls: state.aggregateCalls,
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
        documentWrites: state.documentWrites,
        indexDrops: state.indexDrops,
      };
    },

    malformedAudits: async () => {
      const duplicateSummary = (overrides = {}) => ({
        duplicateSkuGroups: 1,
        duplicateSkuDocuments: 2,
        ...overrides,
      });
      const duplicatesAudit = (summary) => [
        { duplicates: [summary], invalid: [] },
      ];
      const invalidAudit = (summary) => [
        { duplicates: [], invalid: [summary] },
      ];
      const validDuplicateSummary = duplicateSummary({ _id: null });
      const validInvalidSummary = { documents: 1 };
      const maxSafe = Number.MAX_SAFE_INTEGER;

      const cases = [
        { name: 'resultado nulo', rows: null },
        { name: 'resultado objeto', rows: {} },
        { name: 'resultado string', rows: 'auditoría' },
        { name: 'auditoría nula', rows: [null] },
        { name: 'auditoría array', rows: [[]] },
        { name: 'auditoría string', rows: ['auditoría'] },
        {
          name: 'falta duplicates',
          rows: [{ invalid: [] }],
        },
        {
          name: 'falta invalid',
          rows: [{ duplicates: [] }],
        },
        {
          name: 'campo extra en auditoría',
          rows: [{ duplicates: [], invalid: [], extra: true }],
        },
        {
          name: 'duplicates no es array',
          rows: [{ duplicates: {}, invalid: [] }],
        },
        {
          name: 'invalid no es array',
          rows: [{ duplicates: [], invalid: {} }],
        },
        {
          name: 'más de un resumen de duplicados',
          rows: [
            {
              duplicates: [
                validDuplicateSummary,
                validDuplicateSummary,
              ],
              invalid: [],
            },
          ],
        },
        {
          name: 'más de un resumen de inválidos',
          rows: [
            {
              duplicates: [],
              invalid: [validInvalidSummary, validInvalidSummary],
            },
          ],
        },
        {
          name: 'resumen de duplicados nulo',
          rows: duplicatesAudit(null),
        },
        {
          name: 'resumen de duplicados array',
          rows: duplicatesAudit([]),
        },
        {
          name: 'resumen de duplicados primitivo',
          rows: duplicatesAudit(1),
        },
        {
          name: 'duplicados sin grupos',
          rows: duplicatesAudit({ duplicateSkuDocuments: 2 }),
        },
        {
          name: 'duplicados sin documentos',
          rows: duplicatesAudit({ duplicateSkuGroups: 1 }),
        },
        {
          name: 'grupos duplicados nulos',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuGroups: null }),
          ),
        },
        {
          name: 'documentos duplicados nulos',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuDocuments: null }),
          ),
        },
        {
          name: 'grupos duplicados string',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuGroups: '1' }),
          ),
        },
        {
          name: 'grupos duplicados negativos',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuGroups: -1 }),
          ),
        },
        {
          name: 'documentos duplicados negativos',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuDocuments: -2 }),
          ),
        },
        {
          name: 'grupos duplicados no enteros',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuGroups: 1.5 }),
          ),
        },
        {
          name: 'documentos duplicados no enteros',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuDocuments: 2.5 }),
          ),
        },
        {
          name: 'grupos duplicados fuera de rango seguro',
          rows: duplicatesAudit(
            duplicateSummary({
              duplicateSkuGroups: maxSafe + 1,
              duplicateSkuDocuments: maxSafe,
            }),
          ),
        },
        {
          name: 'documentos duplicados fuera de rango seguro',
          rows: duplicatesAudit(
            duplicateSummary({ duplicateSkuDocuments: maxSafe + 1 }),
          ),
        },
        {
          name: 'grupos duplicados cero con documentos',
          rows: duplicatesAudit({ duplicateSkuGroups: 0, duplicateSkuDocuments: 2 }),
        },
        {
          name: 'documentos duplicados cero con grupos',
          rows: duplicatesAudit({ duplicateSkuGroups: 1, duplicateSkuDocuments: 0 }),
        },
        {
          name: 'un grupo duplicado con un documento',
          rows: duplicatesAudit({ duplicateSkuGroups: 1, duplicateSkuDocuments: 1 }),
        },
        {
          name: 'dos grupos duplicados con tres documentos',
          rows: duplicatesAudit({ duplicateSkuGroups: 2, duplicateSkuDocuments: 3 }),
        },
        {
          name: 'resumen de duplicados con ceros',
          rows: duplicatesAudit({ duplicateSkuGroups: 0, duplicateSkuDocuments: 0 }),
        },
        {
          name: 'campo extra en resumen de duplicados',
          rows: duplicatesAudit(duplicateSummary({ extra: true })),
        },
        {
          name: '_id no nulo en duplicados',
          rows: duplicatesAudit(duplicateSummary({ _id: 'otro' })),
        },
        {
          name: 'resumen de inválidos nulo',
          rows: invalidAudit(null),
        },
        {
          name: 'resumen de inválidos array',
          rows: invalidAudit([]),
        },
        {
          name: 'resumen de inválidos primitivo',
          rows: invalidAudit(1),
        },
        {
          name: 'inválidos sin documentos',
          rows: invalidAudit({}),
        },
        {
          name: 'documentos inválidos nulos',
          rows: invalidAudit({ documents: null }),
        },
        {
          name: 'documentos inválidos string',
          rows: invalidAudit({ documents: '1' }),
        },
        {
          name: 'documentos inválidos negativos',
          rows: invalidAudit({ documents: -1 }),
        },
        {
          name: 'documentos inválidos no enteros',
          rows: invalidAudit({ documents: 1.5 }),
        },
        {
          name: 'documentos inválidos fuera de rango seguro',
          rows: invalidAudit({ documents: maxSafe + 1 }),
        },
        {
          name: 'documentos inválidos cero con resumen',
          rows: invalidAudit({ documents: 0 }),
        },
        {
          name: 'campo extra en resumen de inválidos',
          rows: invalidAudit({ documents: 1, extra: true }),
        },
        {
          name: '_id en resumen de inválidos',
          rows: invalidAudit({ _id: null, documents: 1 }),
        },
      ];

      for (const { name, rows } of cases) {
        const { dependencies, state } = createHarness({ auditRows: rows });
        const error = await rejectError(
          runCreateProductSkuIndex(dependencies),
        );

        assert.equal(error.code, 'SKU_AUDIT_UNAVAILABLE', name);
        assert.equal(state.connected, 1, name);
        assert.equal(state.aggregateCalls, 1, name);
        assert.equal(state.indexListCalls, 0, name);
        assert.deepEqual(state.createIndexCalls, [], name);
        assert.equal(state.disconnected, 1, name);
        assert.equal(state.documentWrites, 0, name);
        assert.equal(state.indexDrops, 0, name);
      }

      return {
        checked: cases.length,
        names: cases.map(({ name }) => name),
        aggregateCalls: 1,
        createIndexCalls: 0,
        disconnected: 1,
        documentWrites: 0,
        indexDrops: 0,
      };
    },

    incompatible: async () => {
      const incompatibleIndexes = [
        createIndex({ unique: false }),
        createIndex({ key: { sku: 1, name: 1 } }),
        createIndex({ name: 'sku_other_idx' }),
        createIndex({ sparse: true }),
        createIndex({ partialFilterExpression: { active: true } }),
        createIndex({ collation: { locale: 'es' } }),
        createIndex({ expireAfterSeconds: 60 }),
        createIndex({ hidden: true }),
      ];

      for (const index of incompatibleIndexes) {
        const { dependencies, state } = createHarness({
          initialIndexes: [index],
        });

        await assert.rejects(
          runCreateProductSkuIndex(dependencies),
          (error) => error.code === 'SKU_INDEX_INCOMPATIBLE',
        );
        assert.deepEqual(state.createIndexCalls, []);
        assert.equal(state.disconnected, 1);
        assert.equal(state.documentWrites, 0);
        assert.equal(state.indexDrops, 0);
      }

      return {
        checked: incompatibleIndexes.length,
        createIndexCalls: 0,
        disconnected: 1,
      };
    },

    namespaceNotFound: async () => {
      const { collection, dependencies, state } = createHarness();

      collection.indexes = async () => {
        state.indexListCalls += 1;

        if (state.indexListCalls === 1) {
          const error = new Error('namespace no encontrado');
          error.code = 26;
          throw error;
        }

        return [createIndex()];
      };

      const result = await runCreateProductSkuIndex(dependencies);

      assert.equal(result.outcome, 'created');
      assert.equal(state.indexListCalls, 2);
      assert.equal(state.createIndexCalls.length, 1);
      assert.equal(state.disconnected, 1);

      return {
        outcome: result.outcome,
        indexListCalls: state.indexListCalls,
        createIndexCalls: state.createIndexCalls.length,
      };
    },

    unverifiable: async () => {
      const { collection, dependencies, state } = createHarness();

      collection.indexes = async () => {
        state.indexListCalls += 1;
        return null;
      };

      await assert.rejects(
        runCreateProductSkuIndex(dependencies),
        (error) => error.code === 'SKU_INDEX_STATE_UNAVAILABLE',
      );
      assert.deepEqual(state.createIndexCalls, []);
      assert.equal(state.disconnected, 1);

      return {
        errorCode: 'SKU_INDEX_STATE_UNAVAILABLE',
        createIndexCalls: state.createIndexCalls.length,
        disconnected: state.disconnected,
      };
    },

    errors: async () => {
      const queryError = new Error('fallo de agregación');
      const queryHarness = createHarness();

      queryHarness.collection.aggregate = () => {
        throw queryError;
      };

      await assert.rejects(
        runCreateProductSkuIndex(queryHarness.dependencies),
        (error) => error === queryError,
      );
      assert.equal(queryHarness.state.indexListCalls, 0);
      assert.deepEqual(queryHarness.state.createIndexCalls, []);
      assert.equal(queryHarness.state.disconnected, 1);

      const indexError = new Error('fallo al listar índices');
      const indexHarness = createHarness();

      indexHarness.collection.indexes = async () => {
        indexHarness.state.indexListCalls += 1;
        throw indexError;
      };

      await assert.rejects(
        runCreateProductSkuIndex(indexHarness.dependencies),
        (error) => error === indexError,
      );
      assert.deepEqual(indexHarness.state.createIndexCalls, []);
      assert.equal(indexHarness.state.disconnected, 1);

      const createError = new Error('fallo al crear el índice');
      const createHarnessError = createHarness();

      createHarnessError.collection.createIndex = async (key, options) => {
        createHarnessError.state.createIndexCalls.push({ key, options });
        throw createError;
      };

      await assert.rejects(
        runCreateProductSkuIndex(createHarnessError.dependencies),
        (error) => error === createError,
      );
      assert.equal(createHarnessError.state.indexListCalls, 1);
      assert.equal(createHarnessError.state.createIndexCalls.length, 1);
      assert.equal(createHarnessError.state.disconnected, 1);

      const verificationHarness = createHarness();

      verificationHarness.collection.createIndex = async (key, options) => {
        verificationHarness.state.createIndexCalls.push({ key, options });
        return 'sku_unique_idx';
      };

      await assert.rejects(
        runCreateProductSkuIndex(verificationHarness.dependencies),
        (error) => error.code === 'SKU_INDEX_VERIFICATION_FAILED',
      );
      assert.equal(verificationHarness.state.indexListCalls, 2);
      assert.equal(verificationHarness.state.createIndexCalls.length, 1);
      assert.equal(verificationHarness.state.disconnected, 1);
      assert.equal(verificationHarness.state.documentWrites, 0);
      assert.equal(verificationHarness.state.indexDrops, 0);

      const connectError = new Error('fallo de conexión');
      const connectHarness = createHarness();

      connectHarness.dependencies.connect = async () => {
        connectHarness.state.connected += 1;
        throw connectError;
      };

      await assert.rejects(
        runCreateProductSkuIndex(connectHarness.dependencies),
        (error) => error === connectError,
      );
      assert.equal(connectHarness.state.connected, 1);
      assert.equal(connectHarness.state.disconnected, 0);
      assert.equal(connectHarness.state.collectionCalls, 0);

      const databaseHarness = createHarness();

      databaseHarness.dependencies.connect = async () => {
        databaseHarness.state.connected += 1;
        return { ...VALID_CONNECTION, db: null };
      };

      await assert.rejects(
        runCreateProductSkuIndex(databaseHarness.dependencies),
        (error) => error.code === 'SKU_INDEX_DATABASE_UNAVAILABLE',
      );
      assert.equal(databaseHarness.state.disconnected, 1);

      return {
        queryError: 'preserved',
        indexError: 'preserved',
        createError: 'preserved',
        verificationError: 'SKU_INDEX_VERIFICATION_FAILED',
        connectError: 'preserved',
        databaseError: 'SKU_INDEX_DATABASE_UNAVAILABLE',
        disconnectedWithoutConnection: 0,
      };
    },

    close: async () => {
      const operationError = new Error('fallo de agregación');
      const operationHarness = createHarness();

      operationHarness.collection.aggregate = () => {
        throw operationError;
      };
      operationHarness.dependencies.disconnect = async () => {
        operationHarness.state.disconnected += 1;
        throw new Error('fallo de cierre');
      };

      const operationCapture = await captureWarnings(async () => {
        await assert.rejects(
          runCreateProductSkuIndex(operationHarness.dependencies),
          (error) => error === operationError,
        );
      });

      assert.equal(operationHarness.state.disconnected, 1);
      assert.deepEqual(operationCapture.warnings, [
        'No se pudo cerrar la conexión a MongoDB.',
      ]);

      const successHarness = createHarness();

      successHarness.dependencies.disconnect = async () => {
        successHarness.state.disconnected += 1;
        throw new Error('fallo de cierre');
      };

      const successCapture = await captureWarnings(() =>
        runCreateProductSkuIndex(successHarness.dependencies),
      );

      assert.equal(successCapture.result.outcome, 'created');
      assert.doesNotMatch(successCapture.result.message, /conexión/i);
      assert.equal(successHarness.state.disconnected, 1);
      assert.deepEqual(successCapture.warnings, [
        'No se pudo cerrar la conexión a MongoDB.',
      ]);

      return {
        operationError: 'preserved',
        operationWarnings: operationCapture.warnings.length,
        successOutcome: successCapture.result.outcome,
        successWarnings: successCapture.warnings.length,
        disconnected: successHarness.state.disconnected,
      };
    },
  };

  const results = {};

  for (const [name, scenario] of Object.entries(scenarios)) {
    try {
      results[name] = {
        ok: true,
        data: await scenario(),
      };
    } catch (error) {
      results[name] = {
        ok: false,
        error: error?.stack ?? String(error),
      };
    }
  }

  return results;
};

const runOperationalHarness = async () => {
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [TEST_FILE_PATH],
      {
        cwd: BACKEND_DIR,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          MONGODB_URI: VALID_URI,
          PRODUCT_SKU_INDEX_OPERATIONAL_CHILD: '1',
        },
      },
    );
    const parsed = JSON.parse(stdout);
    return parsed.results;
  } catch (error) {
    const stderr = error.stderr ? String(error.stderr).trim() : '';
    throw new Error(
      `No se pudo ejecutar el harness operativo. ${stderr || error.message}`,
    );
  }
};

const getScenario = (results, name) => {
  const scenario = results?.[name];

  assert.equal(
    scenario?.ok,
    true,
    scenario?.error ?? `Escenario ${name} no ejecutado`,
  );

  return scenario.data;
};

if (IS_OPERATIONAL_CHILD) {
  const { runCreateProductSkuIndex } = await import(
    '../scripts/create-product-sku-index.js'
  );
  const results = await runOperationalScenarios(runCreateProductSkuIndex);
  process.stdout.write(JSON.stringify({ results }));
} else {
  const { runCreateProductSkuIndex } = await import(
    '../scripts/create-product-sku-index.js'
  );

  describe('CLI create-product-sku-index', () => {
    let operationalResults;

    before(async () => {
      operationalResults = await runOperationalHarness();
    });

    it('rechaza el entorno real de pruebas antes de validar la URI o conectar', async () => {
      const { dependencies, state } = createHarness();

      await assert.rejects(
        runCreateProductSkuIndex({
          ...dependencies,
          uri: 'mongodb://127.0.0.1:27017/inventario?replicaSet=rs0',
        }),
        (error) => error.code === 'TEST_ENV_FORBIDDEN',
      );
      assert.equal(state.connected, 0);
      assert.equal(state.disconnected, 0);
    });

    it('no permite eludir la protección con runtimeEnv falso', async () => {
      const { dependencies, state } = createHarness();

      await assert.rejects(
        runCreateProductSkuIndex({
          ...dependencies,
          runtimeEnv: { isTest: false },
        }),
        (error) => error.code === 'TEST_ENV_FORBIDDEN',
      );
      assert.equal(state.connected, 0);
      assert.equal(state.disconnected, 0);
    });

    it('no permite eludir la protección con allowTestEnv o skipTestGuard', async () => {
      const { dependencies, state } = createHarness();

      await assert.rejects(
        runCreateProductSkuIndex({
          ...dependencies,
          runtimeEnv: { isTest: false },
          allowTestEnv: true,
          skipTestGuard: true,
        }),
        (error) => error.code === 'TEST_ENV_FORBIDDEN',
      );
      assert.equal(state.connected, 0);
      assert.equal(state.disconnected, 0);
    });

    it('valida URI, conexión y opciones adicionales en ejecución operativa', () => {
      const data = getScenario(operationalResults, 'targets');

      assert.equal(data.invalidUriCount, 5);
      assert.equal(data.invalidConnectionCount, 3);
    });

    it('permite continuar con una auditoría válida vacía y crea el índice esperado', () => {
      const data = getScenario(operationalResults, 'create');

      assert.equal(data.outcome, 'created');
      assert.equal(data.indexName, 'sku_unique_idx');
      assert.equal(data.indexListCalls, 2);
      assert.equal(data.createIndexCalls, 1);
      assert.equal(data.disconnected, 1);
    });

    it('verifica el índice existente sin recrearlo', () => {
      const data = getScenario(operationalResults, 'verify');

      assert.equal(data.outcome, 'verified');
      assert.equal(data.indexListCalls, 1);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
    });

    it('rechaza SKU duplicados antes de crear el índice', () => {
      const data = getScenario(operationalResults, 'duplicates');

      assert.equal(data.errorCode, 'SKU_DUPLICATES');
      assert.equal(data.duplicateSkuDocuments, 2);
      assert.equal(data.invalidSkuDocuments, 0);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
    });

    it('rechaza SKU inválidos sin crear el índice ni modificar documentos', () => {
      const data = getScenario(operationalResults, 'invalid');

      assert.equal(data.errorCode, 'SKU_INVALID');
      assert.equal(data.invalidSkuDocuments, 3);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
      assert.equal(data.documentWrites, 0);
      assert.equal(data.indexDrops, 0);
    });

    it('informa duplicados e inválidos juntos sin crear el índice', () => {
      const data = getScenario(operationalResults, 'both');

      assert.equal(data.errorCode, 'SKU_DUPLICATES_AND_INVALID');
      assert.equal(data.duplicateSkuDocuments, 4);
      assert.equal(data.invalidSkuDocuments, 3);
      assert.match(data.message, /4 documentos con SKU duplicado/);
      assert.match(data.message, /3 documentos con SKU inválido/);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
      assert.equal(data.documentWrites, 0);
      assert.equal(data.indexDrops, 0);
    });

    it('acepta SKU válidos de longitud mínima y máxima', () => {
      const data = getScenario(operationalResults, 'skuFormat');

      assert.equal(data.validMin, true);
      assert.equal(data.validMax, true);
    });

    it('rechaza minúsculas, espacios, Unicode y caracteres no permitidos', () => {
      const data = getScenario(operationalResults, 'skuFormat');

      assert.equal(data.lowercase, false);
      assert.equal(data.spaces, false);
      assert.equal(data.unicode, false);
      assert.equal(data.disallowed, false);
      assert.equal(data.trailingNewline, false);
    });

    it('rechaza SKU vacío, corto, largo, ausente o de tipo distinto de string', () => {
      const data = getScenario(operationalResults, 'skuFormat');

      assert.equal(data.empty, false);
      assert.equal(data.tooShort, false);
      assert.equal(data.tooLong, false);
      assert.equal(data.nonStringIsInvalid, true);
    });

    it('rechaza una auditoría sin documentos y cierra sin crear el índice', () => {
      const data = getScenario(operationalResults, 'zeroAuditRows');

      assert.equal(data.errorCode, 'SKU_AUDIT_UNAVAILABLE');
      assert.equal(data.aggregateCalls, 1);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
      assert.equal(data.documentWrites, 0);
      assert.equal(data.indexDrops, 0);
    });

    it('rechaza una auditoría con más de un documento y cierra sin crear el índice', () => {
      const data = getScenario(operationalResults, 'multipleAuditRows');

      assert.equal(data.errorCode, 'SKU_AUDIT_UNAVAILABLE');
      assert.equal(data.aggregateCalls, 1);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
      assert.equal(data.documentWrites, 0);
      assert.equal(data.indexDrops, 0);
    });

    it('rechaza estructuras de auditoría malformadas o inconsistentes sin crear el índice', () => {
      const data = getScenario(operationalResults, 'malformedAudits');

      assert.equal(data.checked, 46);
      assert.equal(data.names.includes('resultado nulo'), true);
      assert.equal(data.names.includes('auditoría array'), true);
      assert.equal(data.names.includes('falta duplicates'), true);
      assert.equal(data.names.includes('falta invalid'), true);
      assert.equal(data.names.includes('más de un resumen de duplicados'), true);
      assert.equal(data.names.includes('más de un resumen de inválidos'), true);
      assert.equal(data.names.includes('grupos duplicados fuera de rango seguro'), true);
      assert.equal(data.names.includes('documentos inválidos fuera de rango seguro'), true);
      assert.equal(data.aggregateCalls, 1);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
      assert.equal(data.documentWrites, 0);
      assert.equal(data.indexDrops, 0);
    });

    it('rechaza índices incompatibles sin crear ni eliminar nada', () => {
      const data = getScenario(operationalResults, 'incompatible');

      assert.equal(data.checked, 8);
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
    });

    it('trata NamespaceNotFound como colección sin índices', () => {
      const data = getScenario(operationalResults, 'namespaceNotFound');

      assert.equal(data.outcome, 'created');
      assert.equal(data.indexListCalls, 2);
      assert.equal(data.createIndexCalls, 1);
    });

    it('se detiene si el estado de los índices no es verificable', () => {
      const data = getScenario(operationalResults, 'unverifiable');

      assert.equal(data.errorCode, 'SKU_INDEX_STATE_UNAVAILABLE');
      assert.equal(data.createIndexCalls, 0);
      assert.equal(data.disconnected, 1);
    });

    it('propaga errores operativos y cierra solo cuando corresponde', () => {
      const data = getScenario(operationalResults, 'errors');

      assert.equal(data.queryError, 'preserved');
      assert.equal(data.indexError, 'preserved');
      assert.equal(data.createError, 'preserved');
      assert.equal(data.verificationError, 'SKU_INDEX_VERIFICATION_FAILED');
      assert.equal(data.connectError, 'preserved');
      assert.equal(data.databaseError, 'SKU_INDEX_DATABASE_UNAVAILABLE');
      assert.equal(data.disconnectedWithoutConnection, 0);
    });

    it('conserva el error original y no afirma cierre correcto si el cierre falla', () => {
      const data = getScenario(operationalResults, 'close');

      assert.equal(data.operationError, 'preserved');
      assert.equal(data.operationWarnings, 1);
      assert.equal(data.successOutcome, 'created');
      assert.equal(data.successWarnings, 1);
      assert.equal(data.disconnected, 1);
    });

    it('no importa ni inicializa el modelo Product', async () => {
      const scriptPath = fileURLToPath(
        new URL('../scripts/create-product-sku-index.js', import.meta.url),
      );
      const source = await readFile(scriptPath, 'utf8');

      assert.doesNotMatch(source, /\bProduct\b/);
      assert.doesNotMatch(source, /mongoose\.model\s*\(/);
    });

    it('no abre una conexión real durante las pruebas', () => {
      assert.equal(mongoose.connection.readyState, 0);
    });
  });
}
