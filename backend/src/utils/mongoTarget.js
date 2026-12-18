import { ApiError } from './ApiError.js';

const ALLOWED_MONGO_TARGET = Object.freeze({
  hostname: '127.0.0.1',
  port: '27018',
  databaseName: 'inventario',
  replicaSet: 'rs0',
});

const targetError = (code, message) => new ApiError(500, message, code);

const assertMongoUriTarget = (uri) => {
  if (typeof uri !== 'string' || !uri.startsWith('mongodb://')) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar mongodb://',
    );
  }

  let parsedUri;

  try {
    parsedUri = new URL(uri);
  } catch {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB no es válida',
    );
  }

  if (parsedUri.protocol !== 'mongodb:') {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar el protocolo mongodb://',
    );
  }

  if (parsedUri.host.includes(',')) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB no puede declarar múltiples hosts',
    );
  }

  if (parsedUri.hostname.toLowerCase() !== ALLOWED_MONGO_TARGET.hostname) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar el host 127.0.0.1',
    );
  }

  if (parsedUri.port !== ALLOWED_MONGO_TARGET.port) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar el puerto 27018',
    );
  }

  let databaseName;

  try {
    databaseName = decodeURIComponent(parsedUri.pathname.replace(/^\/+/, ''));
  } catch {
    throw targetError(
      'TARGET_INVALID',
      'El nombre de la base de MongoDB no es válido',
    );
  }

  if (databaseName !== ALLOWED_MONGO_TARGET.databaseName) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar la base inventario',
    );
  }

  const replicaSetValues = parsedUri.searchParams.getAll('replicaSet');

  if (
    replicaSetValues.length !== 1 ||
    replicaSetValues[0] !== ALLOWED_MONGO_TARGET.replicaSet
  ) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB debe usar un único replicaSet=rs0',
    );
  }

  const directConnectionValues = parsedUri.searchParams.getAll(
    'directConnection',
  );

  if (directConnectionValues.length > 1) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB no puede repetir directConnection',
    );
  }

  if (directConnectionValues.some((value) => value.toLowerCase() === 'true')) {
    throw targetError(
      'TARGET_INVALID',
      'La URI de MongoDB no puede usar directConnection=true',
    );
  }

  return {
    hostname: parsedUri.hostname,
    port: parsedUri.port,
    databaseName,
    replicaSet: replicaSetValues[0],
  };
};

const assertConnectedMongoTarget = (connection) => {
  if (
    !connection ||
    String(connection.host).toLowerCase() !== ALLOWED_MONGO_TARGET.hostname
  ) {
    throw targetError(
      'TARGET_CONNECTION_INVALID',
      'La conexión de MongoDB no apunta al host 127.0.0.1',
    );
  }

  if (String(connection.port) !== ALLOWED_MONGO_TARGET.port) {
    throw targetError(
      'TARGET_CONNECTION_INVALID',
      'La conexión de MongoDB no apunta al puerto 27018',
    );
  }

  if (connection.name !== ALLOWED_MONGO_TARGET.databaseName) {
    throw targetError(
      'TARGET_CONNECTION_INVALID',
      'La conexión de MongoDB no apunta a la base inventario',
    );
  }

  return {
    hostname: String(connection.host),
    port: String(connection.port),
    databaseName: connection.name,
  };
};

export {
  ALLOWED_MONGO_TARGET,
  assertConnectedMongoTarget,
  assertMongoUriTarget,
};
