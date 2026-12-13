import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const PY_BIN = process.platform === 'win32' ? 'python' : 'python3';

describe('PR #59 · Transcripción YouTube nativa Gemini y relay open source', () => {
  it('yt_transcribe.py y yt_relay_server.py compilan limpio en Python', () => {
    for (const rel of ['scripts/yt_transcribe.py', 'scripts/yt_relay_server.py']) {
      execFileSync(PY_BIN, ['-m', 'py_compile', resolve(PIPELINE_ROOT, rel)], { stdio: 'pipe' });
    }
  });

  it('parse_gemini_timestamped_lines ajusta timestamps relativos y filtra SIN_AUDIO / chyrons numéricos', () => {
    const scriptPath = resolve(PIPELINE_ROOT, 'scripts/yt_transcribe.py');
    const out = execFileSync(
      PY_BIN,
      [
        '-c',
        `import importlib.util, json
spec = importlib.util.spec_from_file_location("yt_transcribe", r"${scriptPath}")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
raw = """[00:05] Lluvias en Cuenca afectaron vías rurales.
[00:12] 33.6
[00:18] SIN_AUDIO
[00:20] Lluvias en Cuenca afectaron vías rurales.
[01:15] El ECU 911 reportó atención en Sayausí."""
segs = mod.parse_gemini_timestamped_lines(raw, window_start_sec=720.0)
print(json.dumps(segs))`,
      ],
      { encoding: 'utf-8' }
    );
    const parsed = JSON.parse(out.trim()) as Array<[number, string]>;
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0]?.[0], 725);
    assert.equal(parsed[0]?.[1], 'Lluvias en Cuenca afectaron vías rurales.');
    assert.equal(parsed[1]?.[0], 795);
    assert.equal(parsed[1]?.[1], 'El ECU 911 reportó atención en Sayausí.');
  });

  it('try_gemini_youtube realiza failover tras HTTP 503, respeta corte temprano de EOF y tolera HTTP 400 EOF', () => {
    const scriptPath = resolve(PIPELINE_ROOT, 'scripts/yt_transcribe.py');
    const out = execFileSync(
      PY_BIN,
      [
        '-c',
        `import importlib.util, io, json, os, urllib.error, urllib.request
spec = importlib.util.spec_from_file_location("yt_transcribe", r"${scriptPath}")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

calls = []
class FakeResp:
    def __init__(self, body):
        self._body = body.encode("utf-8")
    def read(self):
        return self._body
    def __enter__(self):
        return self
    def __exit__(self, *a):
        return False

def fake_urlopen(req, timeout=60):
    calls.append(req.full_url.split("?")[0].rsplit("/", 1)[-1])
    if "gemini-3.5-flash-lite:generateContent" in req.full_url:
        raise urllib.error.HTTPError(req.full_url, 503, "Busy", {}, io.BytesIO(b'{"error":{"code":503}}'))
    payload = json.loads(req.data.decode("utf-8"))
    start_off = payload["contents"][0]["parts"][0]["video_metadata"]["start_offset"]
    if start_off == "0s":
        text = "\\n".join([
            "[00:05] Empezamos con el reporte de Cuenca hoy.",
            "[00:18] La EMOV ejecuta controles en la avenida Ordóñez Lasso.",
            "[00:35] El Tranvía opera con intervalos regulares de seis minutos.",
            "[01:02] Se recomienda precaución por llovizna en Sayausí.",
        ])
        return FakeResp(json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]}))
    raise urllib.error.HTTPError(req.full_url, 400, "EOF", {}, io.BytesIO(b'{"error":{"status":"INVALID_ARGUMENT"}}'))

orig = urllib.request.urlopen
urllib.request.urlopen = fake_urlopen
os.environ["GEMINI_API_KEY"] = "test-dummy-key"
mod.time.sleep = lambda _s: None
try:
    res = mod.try_gemini_youtube("gap43fQi5-0")
    print(json.dumps({"res": res, "calls": calls}))
finally:
    urllib.request.urlopen = orig`,
      ],
      { encoding: 'utf-8' }
    );
    const data = JSON.parse(out.trim()) as {
      res: { ok: boolean; engine: string; count: number };
      calls: string[];
    };
    assert.equal(data.res.ok, true);
    assert.equal(data.res.engine, 'gemini-native-gemini-3.1-flash-lite');
    assert.equal(data.res.count, 4);
    assert.equal(data.calls.filter((c) => c === 'gemini-3.1-flash-lite:generateContent').length, 1);
  });

  it('yt_relay_server.validate_video_id valida exactamente IDs de 11 caracteres y bloquea inyecciones', () => {
    const relayPath = resolve(PIPELINE_ROOT, 'scripts/yt_relay_server.py');
    const out = execFileSync(
      PY_BIN,
      [
        '-c',
        `import importlib.util, json
spec = importlib.util.spec_from_file_location("yt_relay_server", r"${relayPath}")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps({
  "valid1": mod.validate_video_id("gap43fQi5-0"),
  "valid2": mod.validate_video_id(" rafSSgC9-no "),
  "bad_short": mod.validate_video_id("abc"),
  "bad_path": mod.validate_video_id("../etc/pass"),
  "bad_shell": mod.validate_video_id("abc;rm -rf "),
}))`,
      ],
      { encoding: 'utf-8' }
    );
    const parsed = JSON.parse(out.trim()) as Record<string, string | null>;
    assert.equal(parsed.valid1, 'gap43fQi5-0');
    assert.equal(parsed.valid2, 'rafSSgC9-no');
    assert.equal(parsed.bad_short, null);
    assert.equal(parsed.bad_path, null);
    assert.equal(parsed.bad_shell, null);
  });
});
