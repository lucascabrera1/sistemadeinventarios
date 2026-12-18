import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { ApiError } from '../src/utils/ApiError.js';
import {
  assertConnectedMongoTarget,
  assertMongoUriTarget,
} from '../src/utils/mongoTarget.js';

const COLLECTION_NAME = 'products';
const INDEX_NAME = 'sku_unique_idx';
const INDEX_KEY = Object.freeze({ sku: 1 });
const INDEX_OPTIONS = Object.freeze({ unique: true, name: INDEX_NAME });
const SKU_FORMAT_PATTERN = '^[A-Z0-9_-]{3,50}(?![\\s\\S])';
const SKU_AUDIT_PIPELINE = [
  {
    $facet: {
      duplicates: [
        { $group: { _id: '$sku', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        {
          $group: {
            _id: null,
            duplicateSkuGroups: { $sum: 1 },
            duplicateSkuDocuments: { $sum: '$count' },
          },
        },
      ],
      invalid: [
        {
          $match: {
            $expr: {
              $cond: [
                { $eq: [{ $type: '$sku' }, 'string'] },
                {
                  $not: [
                    {
                      $regexMatch: {
                        input: '$sku',
                        regex: SKU_FORMAT_PATTERN,
                      },
                    },
                  ],
                },
                true,
              ],
            },
          },
        },
        { $count: 'documents' },
      ],
    },
  },
];

const pluralize = (count, singular, plural) =>
  `${count} ${count === 1 ? singular : plural}`;

const isNamespaceNotFound = (error) =>
  error?.code === 26 || error?.codeName === 'NamespaceNotFound';

const listIndexes = async (collection) => {
  try {
    return await collection.indexes();
  } catch (error) {
    if (isNamespaceNotFound(error)) {
      return [];
    }

    throw error;
  }
};

const normalizeIndexKey = (key) => {
  if (Array.isArray(key)) {
    return Object.fromEntries(key);
  }

  return key;
};

const isExpectedIndexKey = (key) => {
  const normalizedKey = normalizeIndexKey(key);

  if (!normalizedKey || typeof normalizedKey !== 'object') {
    return false;
  }

  const entries = Object.entries(normalizedKey);

  return entries.length === 1 && entries[0][0] === 'sku' && entries[0][1] === 1;
};

const isExpectedIndex = (index) => {
  if (!index || index.name !== INDEX_NAME || index.unique !== true) {
    return false;
  }

  if (!isExpectedIndexKey(index.key)) {
    return false;
  }

  return (
    index.sparse !== true &&
    index.partialFilterExpression === undefined &&
    index.collation === undefined &&
    index.expireAfterSeconds === undefined &&
    index.hidden !== true
  );
};

const incompatibleIndexError = () =>
  new ApiError(
    409,
    'Existe un índice incompatible con sku_unique_idx. No se realizaron cambios.',
    'SKU_INDEX_INCOMPATIBLE',
  );

const inspectIndexes = (indexes) => {
  if (!Array.isArray(indexes)) {
    throw new ApiError(
      500,
      'No se pudo verificar el estado de los índices.',
      'SKU_INDEX_STATE_UNAVAILABLE',
    );
  }

  const expectedIndex = indexes.find((index) => index.name === INDEX_NAME);

  if (expectedIndex && !isExpectedIndex(expectedIndex)) {
    throw incompatibleIndexError();
  }

  const conflictingIndex = indexes.find(
    (index) =>
      index.name !== INDEX_NAME && isExpectedIndexKey(index.key),
  );

  if (conflictingIndex) {
    throw incompatibleIndexError();
  }

  return expectedIndex ?? null;
};

const skuAuditUnavailableError = () =>
  new ApiError(
    500,
    'No se pudo verificar la validez de los SKU.',
    'SKU_AUDIT_UNAVAILABLE',
  );

const isNonNegativeSafeInteger = (value) =>
  Number.isSafeInteger(value) && value >= 0;

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

const isAuditObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const hasOnlyKeys = (object, allowedKeys) =>
  Object.keys(object).every((key) => allowedKeys.includes(key));

const readDuplicateAudit = (duplicates) => {
  if (duplicates.length === 0) {
    return {
      duplicateSkuGroups: 0,
      duplicateSkuDocuments: 0,
    };
  }

  const [summary] = duplicates;

  if (
    !isAuditObject(summary) ||
    !hasOnlyKeys(summary, [
      '_id',
      'duplicateSkuGroups',
      'duplicateSkuDocuments',
    ]) ||
    (hasOwn(summary, '_id') && summary._id !== null) ||
    !hasOwn(summary, 'duplicateSkuGroups') ||
    !hasOwn(summary, 'duplicateSkuDocuments')
  ) {
    throw skuAuditUnavailableError();
  }

  const { duplicateSkuGroups, duplicateSkuDocuments } = summary;

  if (
    !isNonNegativeSafeInteger(duplicateSkuGroups) ||
    !isNonNegativeSafeInteger(duplicateSkuDocuments) ||
    duplicateSkuGroups === 0 ||
    duplicateSkuDocuments === 0 ||
    duplicateSkuGroups > Math.floor(duplicateSkuDocuments / 2)
  ) {
    throw skuAuditUnavailableError();
  }

  return {
    duplicateSkuGroups,
    duplicateSkuDocuments,
  };
};

const readInvalidAudit = (invalid) => {
  if (invalid.length === 0) {
    return 0;
  }

  const [summary] = invalid;

  if (
    !isAuditObject(summary) ||
    !hasOnlyKeys(summary, ['documents']) ||
    !hasOwn(summary, 'documents')
  ) {
    throw skuAuditUnavailableError();
  }

  const { documents } = summary;

  if (!isNonNegativeSafeInteger(documents) || documents === 0) {
    throw skuAuditUnavailableError();
  }

  return documents;
};

const readSkuAudit = async (collection) => {
  const rows = await collection.aggregate(SKU_AUDIT_PIPELINE).toArray();

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw skuAuditUnavailableError();
  }

  const [audit] = rows;

  if (
    !isAuditObject(audit) ||
    !hasOwn(audit, 'duplicates') ||
    !hasOwn(audit, 'invalid') ||
    !hasOnlyKeys(audit, ['duplicates', 'invalid'])
  ) {
    throw skuAuditUnavailableError();
  }

  const { duplicates, invalid } = audit;

  if (
    !Array.isArray(duplicates) ||
    duplicates.length > 1 ||
    !Array.isArray(invalid) ||
    invalid.length > 1
  ) {
    throw skuAuditUnavailableError();
  }

  return {
    ...readDuplicateAudit(duplicates),
    invalidSkuDocuments: readInvalidAudit(invalid),
  };
};

const skuDataError = ({
  duplicateSkuGroups,
  duplicateSkuDocuments,
  invalidSkuDocuments,
}) => {
  const hasDuplicates = duplicateSkuDocuments > 0;
  const hasInvalid = invalidSkuDocuments > 0;
  const problems = [];

  if (hasDuplicates) {
    const duplicateDocuments = pluralize(
      duplicateSkuDocuments,
      'documento',
      'documentos',
    );
    const duplicateGroups = pluralize(
      duplicateSkuGroups,
      'grupo',
      'grupos',
    );

    problems.push(
      `${duplicateDocuments} con SKU duplicado en ${duplicateGroups}`,
    );
  }

  if (hasInvalid) {
    problems.push(
      `${pluralize(invalidSkuDocuments, 'documento', 'documentos')} con SKU inválido`,
    );
  }

  let code = 'SKU_INVALID';

  if (hasDuplicates && hasInvalid) {
    code = 'SKU_DUPLICATES_AND_INVALID';
  } else if (hasDuplicates) {
    code = 'SKU_DUPLICATES';
  }

  return new ApiError(
    409,
    `Se detectaron ${problems.join(' y ')}. No se creó el índice.`,
    code,
    {
      duplicateSkuGroups,
      duplicateSkuDocuments,
      invalidSkuDocuments,
    },
  );
};

const runCreateProductSkuIndex = async ({
  uri = env.mongodbUri,
  connect = connectDB,
  disconnect = disconnectDB,
} = {}) => {
  if (env.isTest) {
    throw new ApiError(
      500,
      'El script no puede ejecutarse en el entorno de pruebas.',
      'TEST_ENV_FORBIDDEN',
    );
  }

  assertMongoUriTarget(uri);

  let connected = false;

  try {
    const connection = await connect();
    connected = true;

    assertConnectedMongoTarget(connection ?? mongoose.connection);

    const db = connection?.db ?? mongoose.connection.db;

    if (!db) {
      throw new ApiError(
        500,
        'No se pudo obtener la base de datos para crear el índice.',
        'SKU_INDEX_DATABASE_UNAVAILABLE',
      );
    }

    const collection = db.collection(COLLECTION_NAME);

    const skuAudit = await readSkuAudit(collection);

    if (
      skuAudit.duplicateSkuDocuments > 0 ||
      skuAudit.invalidSkuDocuments > 0
    ) {
      throw skuDataError(skuAudit);
    }

    const existingIndex = inspectIndexes(await listIndexes(collection));

    if (existingIndex) {
      return {
        outcome: 'verified',
        indexName: INDEX_NAME,
        message: 'El índice sku_unique_idx ya existe y es correcto.',
      };
    }

    await collection.createIndex(INDEX_KEY, INDEX_OPTIONS);

    const verifiedIndex = inspectIndexes(await listIndexes(collection));

    if (!verifiedIndex) {
      throw new ApiError(
        500,
        'El índice sku_unique_idx no pudo verificarse después de crearlo.',
        'SKU_INDEX_VERIFICATION_FAILED',
      );
    }

    return {
      outcome: 'created',
      indexName: INDEX_NAME,
      message: 'El índice sku_unique_idx fue creado y verificado.',
    };
  } finally {
    if (connected) {
      try {
        await disconnect();
      } catch {
        console.warn('No se pudo cerrar la conexión a MongoDB.');
      }
    }
  }
};

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  runCreateProductSkuIndex()
    .then((result) => {
      console.log(result.message);
    })
    .catch((error) => {
      if (error instanceof ApiError) {
        console.error(error.message);
        process.exitCode = 1;
        return;
      }

      console.error('No se pudo crear el índice de SKU.');
      process.exitCode = 1;
    });
}

export { runCreateProductSkuIndex };
