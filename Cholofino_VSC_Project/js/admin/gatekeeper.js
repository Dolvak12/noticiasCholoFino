
// 🛡️ GATEKEEPER v4.0 (HASH-LOCK)
// SHA-256 | VISIBILITY TOGGLE | ANTI-BRUTE FORCE

// Hash for 'cholofino2026.'
const LOCK_HASH = "e019a88729f3a5264e09be58fd11f04a787c4e41b7fe5a6e8c85e0f7f8211fd38";

let idleTime = 0;
let idleInterval = null;

export async function unlockVault(password) {
  try {
    // 1. COMPUTE HASH
    const enc = new TextEncoder();
    const data = enc.encode(password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

    // 2. VERIFY
    if (hashHex !== LOCK_HASH) {
      // ARTIFICIAL DELAY (ANTI-BRUTE FORCE)
      await new Promise(r => setTimeout(r, 2000));
      return false;
    }

    // 3. UNLOCK GATES (VISIBILITY TOGGLE)
    const vault = document.getElementById('vault-gate');
    const root = document.getElementById('admin-root');

    if (vault && root) {
      vault.style.opacity = '0';
      setTimeout(() => vault.style.display = 'none', 500);

      root.style.display = 'block';
      root.style.opacity = '0';
      requestAnimationFrame(() => {
        root.style.transition = 'opacity 0.5s ease';
        root.style.opacity = '1';
      });
    }

    // 4. ACTIVATE DEFENSES
    startAutoLock();
    return true;

  } catch (e) {
    console.error("Gatekeeper Security Fault:", e);
    return false;
  }
}

function startAutoLock() {
  // Reset timer on activity
  document.addEventListener('mousemove', resetTimer);
  document.addEventListener('keypress', resetTimer);

  if (idleInterval) clearInterval(idleInterval);

  idleInterval = setInterval(() => {
    idleTime++;
    if (idleTime >= 5) { // 5 MINUTES
      secureLock();
    }
  }, 60000); // Check every minute
}

function resetTimer() {
  idleTime = 0;
}

function secureLock() {
  // LOCK DOWN
  const vault = document.getElementById('vault-gate');
  const root = document.getElementById('admin-root');
  const inp = document.getElementById('vault-pass');

  if (root) root.style.display = 'none';
  if (vault) {
    vault.style.display = 'flex';
    vault.style.opacity = '1';
  }
  if (inp) inp.value = '';

  // CLEANUP
  if (idleInterval) clearInterval(idleInterval);
  document.removeEventListener('mousemove', resetTimer);
  document.removeEventListener('keypress', resetTimer);

  alert("🔒 Sesión Cerrada por Inactividad (Protocolo de Seguridad)");
}

// INIT UI HANDLERS
const btn = document.getElementById('vault-submit');
const inp = document.getElementById('vault-pass');

if (btn && inp) {
  btn.addEventListener('click', async () => {
    const errorMsg = document.getElementById('vault-error');
    if (errorMsg) errorMsg.style.display = 'none';

    // DISABLE INPUT DURING CHECK
    btn.disabled = true;
    btn.textContent = "Verificando...";
    inp.disabled = true;

    const success = await unlockVault(inp.value);

    if (!success) {
      if (errorMsg) {
        errorMsg.style.display = 'block';
        errorMsg.textContent = "⛔ CLAVE INCORRECTA";
      }
      inp.value = '';
      inp.disabled = false;
      inp.focus();
      btn.textContent = "INVOCAR SISTEMA";
    }

    btn.disabled = false;
  });

  inp.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') btn.click();
  });
}

// Global logout exposure
window.logout = function () {
  location.reload();
};
