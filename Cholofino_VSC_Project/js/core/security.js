/**
 * 🛡️ SECURITY CORE MODULE v1.0
 * "Hybrid Defense Strategy" - Soft Lock & Safe Entry
 */

export const Security = {
    /**
     * 🚪 GATEKEEPER: Safe JSON Parser
     * Elimina automáticamente __proto__, constructor y prototype.
     */
    safeJSONParse(text) {
        if (!text) return null;
        try {
            return JSON.parse(text, (key, value) => {
                // Drop dangerous keys immediately
                if (key === "__proto__" || key === "constructor" || key === "prototype") {
                    return undefined;
                }
                return value;
            });
        } catch (e) {
            console.error("Security: JSON Parse Malformed", e);
            return null;
        }
    },

    /**
     * 🛡️ SOFT LOCK: Prevent Prototype Pollution
     * Usa preventExtensions en lugar de freeze para compatibilidad.
     */
    lockdown() {
        try {
            if (!Object.isExtensible(Object.prototype)) return; // Ya bloqueado

            // Bloqueamos agregar NUEVAS propiedades a los prototipos base
            Object.preventExtensions(Object.prototype);
            Object.preventExtensions(Array.prototype);
            Object.preventExtensions(String.prototype);

            console.log("🛡️ SECURITY: Prototipos sellados (Soft Lock Active).");
        } catch (e) {
            console.warn("Security: Lockdown warning", e);
        }
    },

    /**
     * 🧹 SANITIZER: HTML Escaping
     * Reemplazo centralizado para evitar XSS básico.
     */
    sanitize(str) {
        if (typeof str !== 'string') return "";
        return str
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    },

    /**
     * 📦 SAFE OBJECT: Null Prototype
     * Crea objetos diccionarios seguros.
     */
    safeObj() {
        return Object.create(null);
    },

    /**
     * ✅ VALIDATOR: Strict Type Check
     */
    validate(val, type, fallback) {
        if (typeof val === type) return val;
        return fallback;
    }
};
