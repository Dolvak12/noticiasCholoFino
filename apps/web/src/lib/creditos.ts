/**
 * El crédito guarda el nombre técnico del generador ("cloudflare-flux-2-ref"). Al lector
 * se le dice lo que importa: que es una ilustración hecha con IA y no una foto del hecho.
 */
export function creditoLegible(credito: string): string {
  return credito.replace(
    /^Ilustración editorial Cholofino · Archivo referencial(?: \([^)]*\))?/,
    'Ilustración hecha con IA · Cholofino · No es una foto del hecho'
  );
}
