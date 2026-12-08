import { addPersonPhoto } from './media/peopleBank.js';

/**
 * Siembra manual del banco de caras con una foto OFICIAL (perfil institucional, galería de prensa).
 * Uso: npm run pipeline:people-add -- --name="Nombre Apellido" --role="Concejal de Cuenca" --url="https://...jpg" --page="https://...gob.ec/..."
 */
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const name = arg('name');
const url = arg('url');
const page = arg('page') || url || '';
if (!name || !url || !/^https:\/\//.test(url)) {
  console.error('Faltan --name y --url (https).');
  process.exit(1);
}
let host = '';
try {
  host = new URL(page).hostname.replace(/^www\./, '');
} catch {
  host = 'fuente oficial';
}
const ok = addPersonPhoto({
  name,
  role: arg('role'),
  photo: { url, credit: arg('credit') || `Foto: ${name} · ${host}`, sourcePage: page, caption: 'Carga manual' },
});
console.log(ok ? `Agregada foto de ${name}.` : 'No se agregó (nombre inválido o foto repetida).');
