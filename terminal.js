/* AXIS terminali: sohbet kutusuna "cd ls" yazınca açılır.
   cd ls sınırsız  → bu sohbeti sınırsız yapar      cd ls model → model seçimini açar
   Gizli kod ilk seferde sorulur (ekranda gizli), sunucu doğrularsa bu cihazda saklanır; "cd ls unut" siler. */
(function () {
  "use strict";
  const KEY = "axis_codes";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; } };
  const store = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} };
  const norm = s => String(s).trim().toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/\s+/g, " ");
  let el, out, inp, ps, form, asking = null, busy = false;

  const css = document.createElement("style");
  css.textContent = `
  #term { position: fixed; inset: 0; z-index: 18; background: rgba(0,0,0,.6); display: none; align-items: center; justify-content: center; padding: 16px; }
  #term.open { display: flex; }
  #term .win { width: min(640px, 100%); height: min(420px, 75vh); display: flex; flex-direction: column; background: #03060c; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; font: 14px/1.55 ui-monospace, Menlo, Consolas, monospace; color: var(--text); }
  #term .bar { display: flex; justify-content: space-between; align-items: center; padding: 6px 6px 6px 14px; background: var(--panel2); color: var(--dim); font-size: 13px; }
  #term .bar button { width: 40px; height: 36px; color: var(--dim); font-size: 16px; }
  #term .out { flex: 1; overflow-y: auto; padding: 12px 14px 4px; white-space: pre-wrap; overflow-wrap: anywhere; }
  #term .ok { color: #9be58a; } #term .bad { color: #ff8f8f; } #term .dim { color: var(--dim); } #term .cmd { color: #5fd0ff; }
  #term form { display: flex; gap: 8px; align-items: center; padding: 8px 14px 12px; margin: 0; }
  #term form span { color: #9be58a; flex: none; }
  #term input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; color: var(--text); font: inherit; font-size: 16px; padding: 6px 0; }`;
  document.head.appendChild(css);

  function build() {
    el = document.createElement("div"); el.id = "term"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "AXIS terminali");
    el.innerHTML = '<div class="win"><div class="bar"><span>axis terminal</span><button type="button" aria-label="Kapat">✕</button></div><div class="out" aria-live="polite"></div><form autocomplete="off"><span></span><input aria-label="Komut" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"></form></div>';
    document.body.appendChild(el);
    out = el.querySelector(".out"); inp = el.querySelector("input"); ps = el.querySelector("form span"); form = el.querySelector("form");
    el.querySelector("button").onclick = close;
    el.addEventListener("click", e => { if (e.target === el) close(); });
    el.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    form.addEventListener("submit", e => {
      e.preventDefault();
      const v = inp.value.trim(); inp.value = "";
      if (busy || !v) return;
      if (asking) { const k = asking; print("Kod: ••••••", "dim"); ask(null); redeem(k, v); }
      else run(v);
    });
    ask(null);
    print('Komutları görmek için "cd ls" yaz.', "dim");
  }
  function print(t, cls) { const d = document.createElement("div"); if (cls) d.className = cls; d.textContent = t; out.appendChild(d); out.scrollTop = out.scrollHeight; }
  function ask(kind) {
    asking = kind; ps.textContent = kind ? "Kod:" : "axis>"; inp.type = kind ? "password" : "text";
    if (kind) inp.setAttribute("autocomplete", "new-password"); else inp.setAttribute("autocomplete", "off");
  }
  function close() { ask(null); inp.value = ""; el.classList.remove("open"); render(); }

  function help() {
    print("sınırsız        bu sohbeti sınırsız yapar\nmodel           model seçimini açar\nmodel haiku     Haiku 5.5'e geçer (en ucuz)\nmodel opus      Opus 5.6'ya geçer\nmodel kapat     model seçimini kapatır\ndurum           neyin açık olduğunu gösterir\nunut            kayıtlı kodları bu cihazdan siler\nçık             terminali kapatır");
  }
  function status() {
    const s = AXIS.state;
    print("Bu sohbet: " + (s.unlimited ? "sınırsız ♾️" : "normal limit"));
    print("Model: " + (s.models.length ? AXIS.modelLabel(s.model) + "  (açık: " + s.models.join(", ") + ")" : "seçim kapalı"));
  }
  async function redeem(kind, code) {
    if (/\s/.test(code)) { print("Kodda boşluk olamaz. Tekrar dene.", "bad"); ask(kind); return; }
    busy = true; print("Sunucuya soruluyor…", "dim");
    try {
      if (kind === "sinirsiz") { await AXIS.unlock(code); print("♾️ Bu sohbet artık sınırsız. Yeni sohbette tekrar: cd ls sınırsız", "ok"); }
      else { await AXIS.modelUnlock(code); print("🧠 Model seçimi açıldı. Şu an: " + AXIS.modelLabel(AXIS.state.model), "ok"); }
      const c = load(); c[kind] = code; store(c);
    } catch (e) {
      if (e.status === 403) { const c = load(); delete c[kind]; store(c); print("Kod geçersiz. Render'daki değerle aynı olmalı.", "bad"); }
      else if (e.status) print(e.message, "bad");
      else print(await why(), "bad");
    } finally { busy = false; render(); }
  }
  // Cevap gelmediyse: sunucu mu kapalı, yoksa sadece bu istek mi bozuk?
  async function why() {
    try { const r = await fetch(String(window.AXIS_API || "") + "/health", { cache: "no-store" }); if (r.ok) return "Sunucu açık ama kod isteğine cevap vermedi. Bir dakika sonra tekrar dene; sürerse Render > Logs'a bak."; } catch (e) {}
    return "Sunucuya ulaşılamadı. Yeniden başlıyor olabilir, bir dakika sonra tekrar dene.";
  }
  async function run(raw) {
    print("axis> " + raw, "cmd");
    const c = norm(raw).replace(/^cd ls ?/, "");
    if (!AXIS.state.token) return print("Önce AXIS hesabına giriş yap.", "bad");
    if (AXIS.busy) return print("AXIS cevap yazıyor, bitince dene.", "bad");
    if (!c || c === "yardim") return help();
    if (c === "cik" || c === "çik" || c === "exit") return close();
    if (c === "durum") return status();
    if (c === "unut") { store({}); return print("Kayıtlı kodlar bu cihazdan silindi.", "ok"); }
    if (c === "sinirsiz") {
      if (AXIS.state.unlimited) return print("Bu sohbet zaten sınırsız ♾️", "ok");
      return start("sinirsiz");
    }
    const m = c.match(/^model(?: (\S+))?$/);
    if (m) {
      if (m[1] === "kapat") {
        busy = true;
        try { await AXIS.modelLock(); print("🔒 Model seçimi kapatıldı.", "ok"); } catch (e) { print(e.message, "bad"); } finally { busy = false; render(); }
        return;
      }
      if (!AXIS.state.models.length) return start("model");
      if (!m[1]) { status(); return print("Değiştirmek için: cd ls model haiku", "dim"); }
      const hit = AXIS.state.models.filter(x => x === m[1] || x.startsWith(m[1] + "-")).sort().pop();
      if (!hit) return print("Böyle bir model yok. Açık olanlar: " + AXIS.state.models.join(", "), "bad");
      AXIS.state.model = hit; render(); return print("🧠 Model: " + AXIS.modelLabel(hit), "ok");
    }
    print('Bilinmeyen komut. Liste için "cd ls" yaz.', "bad");
  }
  function start(kind) {
    const saved = load()[kind];
    if (saved) return redeem(kind, saved);
    print(kind === "model" ? "Model kodunu yaz (ekranda görünmez):" : "Sınırsız kodunu yaz (ekranda görünmez):"); ask(kind); inp.focus();
  }
  // Sohbet kutusundan gelen metin terminal komutuysa true döner ve AXIS'e gönderilmez.
  window.axisTerminal = function (text) {
    if (!/^cd ls( |$)/.test(norm(text))) return false;
    if (!el) build();
    el.classList.add("open"); run(text); inp.focus();
    return true;
  };
})();
