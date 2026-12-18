import mongoose from 'mongoose';
import { ApiError } from '../utils/ApiError.js';

export const checkHealth = async () => {
  const connection = mongoose.connection;

  if (connection.readyState !== 1 || !connection.db) {
    throw new ApiError(
      503,
      'MongoDB no está disponible',
      'DATABASE_UNAVAILABLE',
    );
  }

  try {
    await connection.db.admin().ping();
  } catch {
    throw new ApiError(
      503,
      'MongoDB no respondió al ping',
      'DATABASE_UNAVAILABLE',
    );
  }

  return {
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database: {
      status: 'connected',
      name: connection.name,
    },
  };
};
