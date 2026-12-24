/* AXIS: Python kodunu telefonda/tarayıcıda çalıştıran işçi (Web Worker).
   Pyodide (tarayıcıda çalışan Python) ilk kullanımda CDN'den bir kez indirilir, sonra önbellekten gelir.
   Sunucuya hiçbir şey gönderilmez; kod öğrencinin cihazında çalışır. */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";
let py = null;

async function boot() {
  if (py) return py;
  self.postMessage({ t: "status", m: "Python hazırlanıyor (ilk seferde biraz sürer)…" });
  importScripts(PYODIDE + "pyodide.js");
  py = await loadPyodide({ indexURL: PYODIDE });
  return py;
}

// Pyodide hatasından öğrencinin anlayacağı kısmı al: kendi iç dosyalarını gizle.
function tidy(msg) {
  const lines = String(msg || "").split("\n");
  const i = lines.findIndex(l => l.includes('File "<exec>"'));
  const keep = i >= 0 ? ["Traceback (most recent call last):"].concat(lines.slice(i)) : lines;
  return keep.join("\n").replace(/File "<exec>"/g, 'Kodunda').trim();
}

self.onmessage = async e => {
  const { code, stdin } = e.data || {};
  try {
    const p = await boot();
    self.postMessage({ t: "status", m: "Çalışıyor…" });
    const raw = String(stdin || "").replace(/\r/g, "").replace(/\n$/, "");
    const lines = raw ? raw.split("\n") : [];
    let i = 0, asked = 0;
    p.setStdin({ stdin: () => { asked++; return i < lines.length ? lines[i++] : undefined; } });   // undefined = girdi bitti (EOF)
    p.setStdout({ batched: s => self.postMessage({ t: "out", m: s }) });
    p.setStderr({ batched: s => self.postMessage({ t: "err", m: s }) });
    // Yeni bir çalıştırma için temiz değişken alanı
    const ns = p.globals.get("dict")();
    try {
      await p.runPythonAsync(String(code || ""), { globals: ns });
    } finally { ns.destroy(); }
    self.postMessage({ t: "done", asked });
  } catch (err) {
    let m = tidy(err && err.message ? err.message : err);
    if (/EOFError/.test(m)) m += "\n\n💡 Program input() ile bir değer istedi ama girilecek değer kalmadı. Çalıştırmadan önce 'Girdiler' kutusuna her satıra bir değer yaz.";
    self.postMessage({ t: "err", m });
    self.postMessage({ t: "done", failed: true });
  }
};
