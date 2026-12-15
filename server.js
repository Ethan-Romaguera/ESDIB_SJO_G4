import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';
import { crearRonaApi, crearAzure } from './api/rona-api.js';

// Cargar variables de entorno desde .env (se quitan espacios sobrantes)
dotenv.config({ quiet: true });
for (const k of Object.keys(process.env)) {
  if (typeof process.env[k] === 'string') process.env[k] = process.env[k].trim();
}

// Configuración de entorno
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB || process.env.MONGO_DB;
const port = process.env.PORT || 4000;

// Sin MongoDB la web no puede funcionar
if (!MONGODB_URI || !MONGODB_DB) {
  console.error('Faltan variables de entorno: MONGODB_URI y MONGO_DB (o MONGODB_DB)');
  process.exit(1);
}

// Azure Blob Storage (imágenes). Si falla, la web sigue funcionando con las imágenes locales.
const azure = crearAzure(process.env);

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Middlewares de seguridad y utilidades
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "connect-src": ["'self'", "http://127.0.0.1:4000", "http://localhost:4000", "https://esdibdemo.azurewebsites.net"],
      // https: cubre las imágenes de Azure Blob y las teselas del mapa (Esri)
      "img-src": ["'self'", "https:", "data:"],
    }
  }
}));
app.use(cors({ origin: true, credentials: true })); // Habilitar CORS
app.use(express.json()); // Parsear JSON
app.use(morgan('dev')); // Logs HTTP

// ---------- Web RONA ----------
// index.html está en la raíz del proyecto: se sirve SOLO ese archivo.
// El resto de carpetas públicas se sirven por separado. NUNCA la raíz entera,
// para que no se puedan descargar .env, server.js, etc.
const enviarInicio = (req, res) => res.sendFile(path.join(__dirname, 'index.html'));
app.get(['/', '/index.html'], enviarInicio);
app.use(express.static(path.join(__dirname, 'html'), { index: false })); // /donar.html, /mapa.html...
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/img', express.static(path.join(__dirname, 'img')));
app.use('/vendor', express.static(path.join(__dirname, 'vendor')));

// ---------- MongoDB ----------
let client;
let db;
async function connectToMongo() {
  client = new MongoClient(MONGODB_URI);
  await client.connect();
  db = client.db(MONGODB_DB);
  console.log('✅ Conectado a MongoDB');
}

// API de RONA (MongoDB colección "rona" + Azure Blob)
app.use('/api/rona', crearRonaApi(() => db, azure));

// Comprobador para saber si el servidor responde
app.get('/health', (req, res) => res.json({ ok: true }));

// ---------- Arranque ----------
connectToMongo()
  .then(async () => {
    if (azure && await azure.comprobar()) console.log('✅ Conectado a Azure Blob Storage');
    else console.warn('⚠️  Azure Blob Storage no disponible (' + (azure?.error || 'sin configurar') + '). Se usarán las imágenes locales.');
    app.listen(port, (err) => {
      // En Express 5 el callback también se llama si falla (p. ej. puerto ocupado)
      if (err) {
        console.error(err.code === 'EADDRINUSE'
          ? `❌ El puerto ${port} ya está en uso: cierra el otro servidor (¿otra terminal con npm start?) y vuelve a intentarlo.`
          : `❌ No se pudo arrancar el servidor: ${err.message}`);
        process.exit(1);
      }
      console.log(`🚀 Web y API en http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error('No se pudo conectar a MongoDB:', err);
    process.exit(1);
  });

// Cierre
process.on('SIGINT', async () => {
  try {
    await client?.close();
  } finally {
    process.exit(0);
  }
});
