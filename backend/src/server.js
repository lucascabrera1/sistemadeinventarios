import http from 'node:http';
import app from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';

const startServer = async () => {
  await connectDB();

  const server = http.createServer(app);

  server.listen(env.port, () => {
    console.log(`API escuchando en http://localhost:${env.port}`);
  });

  const shutdown = (signal) => {
    console.log(`\n${signal} recibido. Cerrando servidor...`);

    server.close(async () => {
      try {
        await disconnectDB();
        console.log('MongoDB desconectado. Cierre completado.');
        process.exit(0);
      } catch (error) {
        console.error('Error al cerrar la conexión a MongoDB:', error);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

process.on('unhandledRejection', (reason) => {
  console.error('Promesa rechazada sin manejar:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Excepción no capturada:', error);
  process.exit(1);
});

startServer().catch((error) => {
  console.error('No se pudo iniciar el servidor:', error);
  process.exit(1);
});
