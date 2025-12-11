// js/core/storage.js
export const storage = {
  /**
   * get(): COMPATIBLE con tu versión actual.
   * - Devuelve string (tal cual en localStorage) o fallback.
   */
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch {
      return fallback;
    }
  },

  /**
   * set(): compatible y mejorado
   * - Si value es string => guarda string
   * - Si es objeto/array => guarda JSON
   */
  set(key, value) {
    try {
      const toStore =
        typeof value === "string" ? value : JSON.stringify(value);
      localStorage.setItem(key, toStore);
      return true;
    } catch {
      return false;
    }
  },

  /**
   * getJSON(): para leer objetos guardados con JSON.
   */
  getJSON(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },

  /**
   * setJSON(): guarda forzando JSON.
   */
  setJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  },
};
