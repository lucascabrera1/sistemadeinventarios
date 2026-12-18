import mongoose from 'mongoose';
import { env } from '../../src/config/env.js';

const TEST_DB_NAME = 'inventario_test';
const TEST_DB_PORT = '27018';
const ALLOWED_TEST_HOSTS = Object.freeze(['127.0.0.1', 'localhost']);
const ALLOWED_TEST_COLLECTIONS = Object.freeze(['users', 'revokedtokens']);

const assertSafeTestDatabase = (uri = env.mongodbUri) => {
  if (!env.isTest) {
    throw new Error('Las pruebas solo pueden ejecutarse con NODE_ENV=test');
  }

  if (typeof uri !== 'string' || !uri.startsWith('mongodb://')) {
    throw new Error('La URI de pruebas debe comenzar con mongodb://');
  }

  let parsedUri;

  try {
    parsedUri = new URL(uri);
  } catch {
    throw new Error('La URI de pruebas no es válida');
  }

  if (parsedUri.protocol !== 'mongodb:') {
    throw new Error('La URI de pruebas debe usar el protocolo mongodb://');
  }

  if (!parsedUri.hostname) {
    throw new Error('La URI de pruebas debe declarar un host');
  }

  if (
    !ALLOWED_TEST_HOSTS.includes(parsedUri.hostname.toLowerCase())
  ) {
    throw new Error(
      `La URI de pruebas debe usar uno de los hosts permitidos: ${ALLOWED_TEST_HOSTS.join(', ')}`,
    );
  }

  if (parsedUri.port !== TEST_DB_PORT) {
    throw new Error(`La URI de pruebas debe usar el puerto ${TEST_DB_PORT}`);
  }

  let databaseName;

  try {
    databaseName = decodeURIComponent(parsedUri.pathname.replace(/^\/+/, ''));
  } catch {
    throw new Error('El nombre de la base de pruebas no es válido');
  }

  if (databaseName !== TEST_DB_NAME) {
    throw new Error(`La URI de pruebas debe usar la base ${TEST_DB_NAME}`);
  }

  return {
    hostname: parsedUri.hostname,
    port: parsedUri.port,
    databaseName,
  };
};

const assertActiveTestDatabase = () => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('No hay una conexión activa a la base de pruebas');
  }

  if (mongoose.connection.name !== TEST_DB_NAME) {
    throw new Error(`Conexión rechazada: la base no es ${TEST_DB_NAME}`);
  }

  if (String(mongoose.connection.port) !== TEST_DB_PORT) {
    throw new Error(`Conexión rechazada: el puerto no es ${TEST_DB_PORT}`);
  }

  if (!mongoose.connection.db) {
    throw new Error('Conexión rechazada: la base de datos no está disponible');
  }
};

const connectTestDB = async () => {
  assertSafeTestDatabase();

  if (mongoose.connection.readyState !== 0) {
    assertActiveTestDatabase();
    return mongoose.connection;
  }

  await mongoose.connect(env.mongodbUri, {
    serverSelectionTimeoutMS: 5000,
  });

  assertActiveTestDatabase();

  return mongoose.connection;
};

const resetTestDB = async () => {
  assertActiveTestDatabase();

  const database = mongoose.connection.db;

  await Promise.all(
    ALLOWED_TEST_COLLECTIONS.map((collectionName) =>
      database.collection(collectionName).deleteMany({}),
    ),
  );
};

const disconnectTestDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
};

export {
  ALLOWED_TEST_COLLECTIONS,
  assertSafeTestDatabase,
  connectTestDB,
  disconnectTestDB,
  resetTestDB,
};
