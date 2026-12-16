// ============================================================
//  Crea un usuario de RONA en MongoDB (colección "rona").
//  La contraseña se guarda cifrada (hash scrypt), nunca en texto plano.
//
//  Uso:  npm run usuario -- <usuario> <contraseña>
//  Ej.:  npm run usuario -- Loly 123
// ============================================================
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { hashPassword } from '../api/rona-api.js';

dotenv.config({ quiet: true });
for (const k of Object.keys(process.env)) {
  if (typeof process.env[k] === 'string') process.env[k] = process.env[k].trim();
}

const [usuario, password] = process.argv.slice(2).map((s) => String(s ?? '').trim());
if (!usuario || !password) {
  console.error('Uso: npm run usuario -- <usuario> <contraseña>');
  process.exit(1);
}
if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(usuario)) {
  console.error('El usuario debe tener de 3 a 30 caracteres (letras, números, _ . -)');
  process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI);
try {
  await client.connect();
  const col = client.db(process.env.MONGODB_DB || process.env.MONGO_DB).collection('rona');
  const existe = await col.findOne({ tipo: 'usuario', usuario });
  if (existe) {
    console.error(`El usuario ${usuario} ya existe (no se ha cambiado nada)`);
    process.exitCode = 1;
  } else {
    await col.insertOne({
      tipo: 'usuario',
      usuario,
      password: hashPassword(password),
      recordatorio: false,
      creado: new Date(),
    });
    console.log(`👤 Usuario ${usuario} creado`);
  }
} finally {
  await client.close();
}
