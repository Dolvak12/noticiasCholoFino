const fs = require('fs');

try {
    const gatePath = 'gatekeeper.js';
    const payloadPath = 'payload.txt';

    let content = fs.readFileSync(gatePath, 'utf8');
    let payload = fs.readFileSync(payloadPath, 'utf8').trim();

    // Use specific marker
    const marker = "const ENCRYPTED_PAYLOAD = ";
    const endMarker = "};";

    const startIndex = content.indexOf(marker);
    if (startIndex === -1) throw new Error("Marker not found");

    const endIndex = content.indexOf(endMarker, startIndex);
    if (endIndex === -1) throw new Error("End marker not found");

    // Construct new content
    const newContent =
        content.substring(0, startIndex) +
        payload +
        content.substring(endIndex + endMarker.length); // payload includes closing };? Let's check.

    // Payload from txt was: const ENCRYPTED_PAYLOAD = {...};
    // So we should replace the WHOLE line or matching block.

    // My previous cat of payload.txt showed it included "const ENCRYPTED_PAYLOAD = ... ;"
    // Let's verify if payload has the prefix.

    if (payload.startsWith(marker)) {
        // Payload is the full line. We replace the existing full line/block.
        const nextLineIndex = content.indexOf('\n', endIndex);
        const targetEnd = (nextLineIndex !== -1) ? nextLineIndex : content.length;

        // Actually, let's just replace the block identified.
        // If payload has "const ... ;", we replace from "const ..." to ";" in original.

        const newFile =
            content.substring(0, startIndex) +
            payload +
            content.substring(endIndex + endMarker.length);

        fs.writeFileSync(gatePath, newFile);
        console.log("SUCCESS: gatekeeper.js updated.");
    } else {
        // Payload is just the JSON.
        console.log("Payload format mismatch (expected full const line)");
    }

} catch (e) {
    console.error("ERROR:", e);
}
