const fs = require('fs');
const crypto = require('crypto');

const password = 'Cholofino2026';
const salt = 'salt_cholofino_secure';
const iterations = 100000;
const keyLength = 32; // 256 bits
const digest = 'sha256';

try {
    const htmlPath = 'c:/Users/USER/Desktop/Trabajo/noticiasCholoFino/Cholofino_VSC_Project/js/admin/dashboard_reconstructed.html';
    const html = fs.readFileSync(htmlPath, 'utf8');

    // 1. Key Derivation (PBKDF2) - Matches WebCrypto defaults
    const key = crypto.pbkdf2Sync(password, salt, iterations, keyLength, digest);

    // 2. Encrypt (AES-GCM)
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const encrypted = Buffer.concat([cipher.update(html, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    // WebCrypto format: Ciphertext + AuthTag
    const finalData = Buffer.concat([encrypted, tag]);

    const payload = {
        iv: Array.from(iv),
        data: Array.from(finalData)
    };

    const json = JSON.stringify(payload);
    const finalCode = `const ENCRYPTED_PAYLOAD = ${json};`;

    fs.writeFileSync('payload.txt', finalCode);
    console.log("Payload written to payload.txt");

} catch (e) {
    console.error("ERROR:", e);
}
