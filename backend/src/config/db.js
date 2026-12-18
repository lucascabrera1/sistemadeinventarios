import mongoose from 'mongoose';
import { env } from './env.js';

let listenersRegistered = false;

const registerConnectionListeners = () => {
  if (listenersRegistered) {
    return;
  }

  listenersRegistered = true;

  mongoose.connection.on('connected', () => {
    console.log(`MongoDB conectado en ${mongoose.connection.host}/${mongoose.connection.name}`);
  });

  mongoose.connection.on('error', (error) => {
    console.error(`Error de conexión MongoDB: ${error.message}`);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('MongoDB desconectado');
  });
};

export const connectDB = async () => {
  registerConnectionListeners();

  await mongoose.connect(env.mongodbUri, {
    serverSelectionTimeoutMS: 5000,
  });

  return mongoose.connection;
};

export const disconnectDB = async () => {
  await mongoose.connection.close();
};
