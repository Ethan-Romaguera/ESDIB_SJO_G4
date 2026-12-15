// ============================================================
//  Carga los datos iniciales de RONA en MongoDB (colección "rona")
//  y sube las imágenes de los productos a Azure Blob Storage.
//
//  Uso:  npm run seed
//  Se puede ejecutar varias veces: actualiza puntos, productos y reto
//  sin tocar las donaciones. El usuario de prueba solo se crea si no existe.
// ============================================================
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';
import { hashPassword, crearAzure } from '../api/rona-api.js';

dotenv.config({ quiet: true });
for (const k of Object.keys(process.env)) {
  if (typeof process.env[k] === 'string') process.env[k] = process.env[k].trim();
}

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const reiniciar = process.argv.includes('--reiniciar'); // vuelve a poner los contadores iniciales

// ---------- Datos ----------
// Direcciones reales de Mallorca; los puntos RONA son ficticios.
const puntos = [
  { _id: 'centro', num: 1, nombre: 'Punto RONA · Centro', calle: "Plaça d'Espanya, s/n", cp: '07002', municipio: 'Palma', lat: 39.5755, lng: 2.6545 },
  { _id: 'norte', num: 2, nombre: 'Punto RONA · Norte', calle: 'Plaça Major, s/n', cp: '07460', municipio: 'Pollença', lat: 39.8769, lng: 3.0157 },
  { _id: 'este', num: 3, nombre: 'Punto RONA · Este', calle: 'Plaça de Sa Bassa, s/n', cp: '07500', municipio: 'Manacor', lat: 39.5696, lng: 3.2093 },
];

// objetivo/recibido van en la "medida" del producto (L, kg, unidades...)
const productos = [
  { _id: 'leche', nombre: 'Leche UHT', unidad: 'envases de 1 L', medida: 'L', categoria: 'Alimentos', punto: 'centro',
    objetivo: 100, recibido: 60, archivo: 'leche.svg',
    requisitos: 'Envase cerrado de 1 L, sin daños. Comprueba la fecha indicada en el envase.' },
  { _id: 'arroz', nombre: 'Arroz', unidad: 'paquetes de 1 kg', medida: 'kg', categoria: 'Alimentos', punto: 'centro',
    objetivo: 12, recibido: 7, archivo: 'arroz.svg', paginaInfo: 'arroz.html',
    requisitos: 'Paquete cerrado, seco y dentro de fecha. Preferible formato 1 kg.' },
  { _id: 'higiene', nombre: 'Jabón de manos', unidad: 'envases', medida: 'unidades', categoria: 'Higiene', punto: 'norte',
    objetivo: 40, recibido: 15, archivo: 'higiene.svg',
    requisitos: 'Productos nuevos, precintados y con etiquetado legible.' },
  { _id: 'panales', nombre: 'Pañales · talla 4', unidad: 'paquetes', medida: 'paquetes', categoria: 'Infantil', punto: 'este',
    objetivo: 33, recibido: 15, archivo: 'producto.svg',
    requisitos: 'Paquetes cerrados de talla 4. No se aceptan unidades sueltas.' },
];

const reto = {
  _id: 'kits-higiene', titulo: '100 kits de higiene', objetivo: 100, actual: 70,
  descripcion: 'Cada kit incluye productos de higiene solicitados por la entidad.',
};

const usuarioPrueba = { usuario: 'EthanRS', password: '123' };

// ---------- Ejecución ----------
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const col = client.db(process.env.MONGODB_DB || process.env.MONGO_DB).collection('rona');
console.log('✅ Conectado a MongoDB');

// Índices útiles
await col.createIndex({ tipo: 1 });
await col.createIndex({ tipo: 1, usuario: 1 });
await col.createIndex({ token: 1 }, { unique: true, partialFilterExpression: { tipo: 'sesion' } });

// Azure: subir imágenes de productos
const azure = crearAzure(process.env);
const azureOk = azure ? await azure.comprobar() : false;
console.log(azureOk ? '✅ Conectado a Azure Blob Storage' : `⚠️  Azure no disponible (${azure?.error || 'sin configurar'}): se usarán las imágenes locales`);

for (const p of puntos) {
  await col.updateOne({ _id: p._id }, { $set: { tipo: 'punto', ...p } }, { upsert: true });
}
console.log(`📍 ${puntos.length} puntos`);

for (const { archivo, objetivo, recibido, ...p } of productos) {
  const imagen = { local: `/img/ilustraciones/${archivo}` };
  if (azureOk) {
    const buffer = await fs.readFile(path.join(raiz, 'img', 'ilustraciones', archivo));
    imagen.blob = await azure.subir(`productos/${archivo}`, buffer, 'image/svg+xml');
  }
  const set = { tipo: 'producto', ...p, objetivo, imagen };
  const update = reiniciar
    ? { $set: { ...set, recibido } }
    : { $set: set, $setOnInsert: { recibido } }; // no pisa lo ya donado
  await col.updateOne({ _id: p._id }, update, { upsert: true });
}
console.log(`📦 ${productos.length} productos${azureOk ? ' (imágenes subidas a Azure)' : ''}`);

{
  const { actual, ...r } = reto;
  const update = reiniciar ? { $set: { tipo: 'reto', ...reto } } : { $set: { tipo: 'reto', ...r }, $setOnInsert: { actual } };
  await col.updateOne({ _id: reto._id }, update, { upsert: true });
}
console.log('🤝 1 reto colectivo');

const existe = await col.findOne({ tipo: 'usuario', usuario: usuarioPrueba.usuario });
if (!existe) {
  await col.insertOne({
    tipo: 'usuario',
    usuario: usuarioPrueba.usuario,
    password: hashPassword(usuarioPrueba.password),
    recordatorio: false,
    creado: new Date(),
  });
  console.log(`👤 Usuario ${usuarioPrueba.usuario} creado`);
} else {
  console.log(`👤 Usuario ${usuarioPrueba.usuario} ya existía (no se ha tocado)`);
}

if (reiniciar) {
  const r = await col.deleteMany({ tipo: { $in: ['donacion', 'sesion'] } });
  console.log(`🧹 Reiniciado: ${r.deletedCount} donaciones/sesiones borradas`);
}

await client.close();
console.log('Listo.');
