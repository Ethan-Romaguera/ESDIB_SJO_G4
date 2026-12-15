// ============================================================
//  API de RONA
//  Todo se guarda en la colección "rona" de MongoDB; cada documento
//  lleva un campo "tipo": punto | producto | reto | usuario | sesion | donacion.
//  Las imágenes (productos y fotos de donaciones) van a Azure Blob Storage.
// ============================================================
import express from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { ObjectId } from 'mongodb';
import {
  BlobServiceClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
} from '@azure/storage-blob';

// ---------- Contraseñas (hash scrypt, nunca en texto plano) ----------
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function checkPassword(password, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const calc = crypto.scryptSync(String(password), salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === calc.length && crypto.timingSafeEqual(real, calc);
}

// ---------- Azure Blob Storage ----------
// Se usa la cadena de conexión (incluye la clave de la cuenta) para subir
// archivos y para firmar URLs de lectura temporales (SAS de 2 horas).
export function crearAzure(env) {
  const cadena = (env.AZURE_STORAGE_CONNECTION_STRING || '').trim();
  const nombreContenedor = (env.AZURE_BLOB_CONTAINER || '').trim();
  if (!cadena || !nombreContenedor) return null;
  try {
    const servicio = BlobServiceClient.fromConnectionString(cadena);
    const contenedor = servicio.getContainerClient(nombreContenedor);
    const cred = servicio.credential instanceof StorageSharedKeyCredential ? servicio.credential : null;
    return {
      contenedor,
      disponible: false, // se comprueba al arrancar
      async comprobar() {
        try {
          await contenedor.createIfNotExists();
          this.disponible = true;
        } catch (e) {
          this.disponible = false;
          this.error = e.code || e.message;
        }
        return this.disponible;
      },
      async subir(nombreBlob, buffer, mime) {
        const blob = contenedor.getBlockBlobClient(nombreBlob);
        await blob.uploadData(buffer, { blobHTTPHeaders: { blobContentType: mime } });
        return nombreBlob;
      },
      url(nombreBlob) {
        if (!cred) return null;
        const sas = generateBlobSASQueryParameters({
          containerName: nombreContenedor,
          blobName: nombreBlob,
          permissions: BlobSASPermissions.parse('r'),
          startsOn: new Date(Date.now() - 5 * 60 * 1000),
          expiresOn: new Date(Date.now() + 2 * 60 * 60 * 1000),
        }, cred).toString();
        return `${contenedor.getBlockBlobClient(nombreBlob).url}?${sas}`;
      },
    };
  } catch (e) {
    console.warn('⚠️  Azure no configurado correctamente:', e.message);
    return null;
  }
}

// ---------- Router ----------
export function crearRonaApi(getDb, azure) {
  const router = express.Router();
  const col = () => getDb().collection('rona');

  const subida = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      const ok = /^image\/(png|jpe?g|webp)$/i.test(file.mimetype);
      cb(ok ? null : new Error('La foto debe ser PNG, JPG o WEBP'), ok);
    },
  });

  // URL de la imagen de un producto: Azure si está disponible, si no la copia local
  function urlImagen(imagen) {
    if (!imagen) return null;
    if (imagen.blob && azure?.disponible) {
      const u = azure.url(imagen.blob);
      if (u) return u;
    }
    return imagen.local || null;
  }

  function productoPublico(p) {
    const recibido = Math.min(p.recibido, p.objetivo);
    const faltan = Math.max(0, p.objetivo - p.recibido);
    return {
      id: p._id,
      nombre: p.nombre,
      unidad: p.unidad,
      medida: p.medida,
      categoria: p.categoria,
      requisitos: p.requisitos,
      punto: p.punto,
      objetivo: p.objetivo,
      recibido: p.recibido,
      faltan,
      faltanTexto: `${formatoNumero(faltan)} ${p.medida}`,
      progreso: Math.round((recibido / p.objetivo) * 100),
      imagen: urlImagen(p.imagen),
      paginaInfo: p.paginaInfo || null,
    };
  }

  function donacionPublica(d) {
    return {
      id: String(d._id),
      referencia: d.referencia,
      producto: d.producto,
      cantidad: d.cantidad,
      horario: d.horario,
      nota: d.nota || null,
      estado: d.estado,
      fecha: d.fecha,
      foto: d.foto?.blob && azure?.disponible ? azure.url(d.foto.blob) : null,
    };
  }

  // ----- Sesión: token en cabecera Authorization: Bearer <token> -----
  async function usuarioDeSesion(req) {
    const m = /^Bearer\s+([a-f0-9]{64})$/i.exec(req.get('authorization') || '');
    if (!m) return null;
    const sesion = await col().findOne({ tipo: 'sesion', token: m[1], expira: { $gt: new Date() } });
    if (!sesion) return null;
    return col().findOne({ tipo: 'usuario', usuario: sesion.usuario });
  }

  const requiereSesion = (handler) => async (req, res) => {
    try {
      const usuario = await usuarioDeSesion(req);
      if (!usuario) return res.status(401).json({ error: 'Inicia sesión para continuar' });
      req.usuario = usuario;
      await handler(req, res);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Error del servidor' });
    }
  };

  async function estadisticasUsuario(usuario) {
    const donaciones = await col().find({ tipo: 'donacion', usuario }).toArray();
    const recibidas = donaciones.filter((d) => d.estado === 'recibida').length;
    return { intenciones: donaciones.length, recibidas, medallas: recibidas > 0 ? 1 : 0 };
  }

  function usuarioPublico(u, stats) {
    return { usuario: u.usuario, recordatorio: Boolean(u.recordatorio), ...stats };
  }

  // ---------- GET /api/rona/datos — todo lo público de la web ----------
  router.get('/datos', async (req, res) => {
    try {
      const docs = await col().find({ tipo: { $in: ['punto', 'producto', 'reto'] } }).toArray();
      const puntos = {};
      const productos = {};
      let reto = null;
      for (const d of docs) {
        if (d.tipo === 'punto') {
          puntos[d._id] = {
            id: d._id, num: d.num, nombre: d.nombre, calle: d.calle, cp: d.cp,
            municipio: d.municipio, lat: d.lat, lng: d.lng,
          };
        } else if (d.tipo === 'producto') {
          productos[d._id] = productoPublico(d);
        } else if (d.tipo === 'reto') {
          reto = { id: d._id, titulo: d.titulo, objetivo: d.objetivo, actual: d.actual, descripcion: d.descripcion };
        }
      }
      const totalDonaciones = await col().countDocuments({ tipo: 'donacion' });
      res.json({ puntos, productos, reto, totalDonaciones, azure: Boolean(azure?.disponible) });
    } catch (e) {
      console.error('GET /api/rona/datos', e);
      res.status(500).json({ error: 'No se pudieron cargar los datos' });
    }
  });

  // ---------- Inicio de sesión ----------
  router.post('/login', async (req, res) => {
    try {
      const usuario = String(req.body?.usuario || '').trim();
      const password = String(req.body?.password || '');
      if (!usuario || !password) return res.status(400).json({ error: 'Escribe usuario y contraseña' });
      const u = await col().findOne({ tipo: 'usuario', usuario });
      if (!u || !checkPassword(password, u.password)) {
        return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
      }
      const token = crypto.randomBytes(32).toString('hex');
      await col().insertOne({
        tipo: 'sesion', token, usuario: u.usuario,
        creada: new Date(), expira: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });
      res.json({ token, usuario: usuarioPublico(u, await estadisticasUsuario(u.usuario)) });
    } catch (e) {
      console.error('POST /api/rona/login', e);
      res.status(500).json({ error: 'Error al iniciar sesión' });
    }
  });

  router.post('/logout', async (req, res) => {
    const m = /^Bearer\s+([a-f0-9]{64})$/i.exec(req.get('authorization') || '');
    if (m) await col().deleteOne({ tipo: 'sesion', token: m[1] }).catch(() => {});
    res.json({ ok: true });
  });

  router.get('/me', requiereSesion(async (req, res) => {
    res.json(usuarioPublico(req.usuario, await estadisticasUsuario(req.usuario.usuario)));
  }));

  router.patch('/me', requiereSesion(async (req, res) => {
    const recordatorio = Boolean(req.body?.recordatorio);
    await col().updateOne({ _id: req.usuario._id }, { $set: { recordatorio } });
    res.json({ ok: true, recordatorio });
  }));

  // ---------- Donaciones ----------
  router.get('/donaciones', requiereSesion(async (req, res) => {
    const lista = await col().find({ tipo: 'donacion', usuario: req.usuario.usuario }).sort({ fecha: -1 }).toArray();
    res.json(lista.map(donacionPublica));
  }));

  // Crear una donación (con foto opcional, que se sube a Azure)
  router.post('/donaciones', (req, res, next) => {
    subida.single('foto')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message });
      next();
    });
  }, requiereSesion(async (req, res) => {
    const productoId = String(req.body?.producto || '');
    const cantidad = Number.parseInt(req.body?.cantidad, 10);
    const horario = String(req.body?.horario || '');
    const nota = String(req.body?.nota || '').trim().slice(0, 300);

    const producto = await col().findOne({ tipo: 'producto', _id: productoId });
    if (!producto) return res.status(400).json({ error: 'Elige un producto válido' });
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 100) {
      return res.status(400).json({ error: 'La cantidad debe estar entre 1 y 100' });
    }
    if (!['mañana', 'tarde'].includes(horario)) return res.status(400).json({ error: 'Elige una franja horaria' });

    const total = await col().countDocuments({ tipo: 'donacion' });
    const doc = {
      tipo: 'donacion',
      usuario: req.usuario.usuario,
      producto: productoId,
      cantidad,
      horario,
      nota: nota || null,
      estado: 'pendiente',
      referencia: 'RONA-' + String(total + 1).padStart(4, '0'),
      fecha: new Date(),
    };
    const { insertedId } = await col().insertOne(doc);
    doc._id = insertedId;

    // Foto opcional → Azure Blob Storage
    let avisoFoto = null;
    if (req.file) {
      if (azure?.disponible) {
        try {
          const ext = req.file.mimetype.split('/')[1].replace('jpeg', 'jpg');
          const blob = `donaciones/${insertedId}/${crypto.randomBytes(8).toString('hex')}.${ext}`;
          await azure.subir(blob, req.file.buffer, req.file.mimetype);
          doc.foto = { blob, mime: req.file.mimetype, tamano: req.file.size };
          await col().updateOne({ _id: insertedId }, { $set: { foto: doc.foto } });
        } catch (e) {
          console.error('Subida a Azure', e.message);
          avisoFoto = 'La donación se ha guardado, pero la foto no se pudo subir a Azure.';
        }
      } else {
        avisoFoto = 'La donación se ha guardado, pero Azure no está disponible y la foto no se ha subido.';
      }
    }

    // Suma la aportación a la campaña (y al reto de kits si es de higiene)
    await col().updateOne({ _id: productoId }, { $inc: { recibido: cantidad } });
    if (producto.categoria === 'Higiene') {
      await col().updateOne({ tipo: 'reto', _id: 'kits-higiene' }, { $inc: { actual: 1 } });
    }

    res.status(201).json({ donacion: donacionPublica(doc), aviso: avisoFoto });
  }));

  // Simular que el punto ha recibido la donación
  router.post('/donaciones/:id/recibir', requiereSesion(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'ID no válido' });
    const filtro = { _id: new ObjectId(req.params.id), tipo: 'donacion', usuario: req.usuario.usuario };
    const r = await col().updateOne(filtro, { $set: { estado: 'recibida', recibidaEn: new Date() } });
    if (!r.matchedCount) return res.status(404).json({ error: 'Donación no encontrada' });
    res.json({ ok: true });
  }));

  return router;
}

function formatoNumero(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
}
