/* AXIS mobil çekirdek: öğretmen yardımcısı ajanı + telefonda saklanan hafıza.
   Öğrenci AXIS hesabıyla giriş yapar; mesajlar AXIS sunucusuna gider, sunucu planı
   (AXIS 1.0 ücretsiz / AXIS 1.2 ücretli) ve günlük limiti kontrol edip Claude'a iletir.
   Sunucunun adresi: index.html'deki window.AXIS_API (boşsa uygulamayı sunan adres). */
(function (root) {
  "use strict";

  const COURSES = ["Python", "C", "C++", "Arduino/ESP32", "Yapay Zeka"];
  const AI_MODE = "Yapay Zeka";        // ders dışı, serbest sohbet + çizim
  const LEVELS = { baslangic: "Yeni başlıyorum", orta: "Biraz biliyorum", ileri: "İyi biliyorum" };
  const LEVEL_HINT = {
    baslangic: "Öğrenci YENİ BAŞLIYOR: teknik terimleri ilk kullandığında tek cümleyle açıkla, gerçek hayattan benzetme kullan, kodları çok kısa tut ve her satırı açıkla.",
    orta: "Öğrenci temel konuları BİLİYOR: temel kavramları baştan anlatma, neden-sonuç ilişkisine ve iyi alışkanlıklara odaklan.",
    ileri: "Öğrenci İYİ BİLİYOR: kısa ve teknik konuş, alternatif çözümleri, verimliliği ve sık yapılan ince hataları tartış.",
  };
  const DAYS = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];

  // ---------- Telefonda saklama ----------
  function store() {
    try { const s = root.localStorage; s.setItem("__t", "1"); s.removeItem("__t"); return s; }
    catch (e) { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; }
  }
  const S = store();
  const get = (k, d) => { try { const v = S.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = (k, v) => { try { S.setItem(k, JSON.stringify(v)); } catch (e) {} };

  function deviceId() {
    let id = get("axis_device", null);
    if (!id || !/^axis-[0-9a-f]{32}$/.test(id)) {
      const b = new Uint8Array(16);
      (root.crypto || globalThis.crypto).getRandomValues(b);
      id = "axis-" + Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
      set("axis_device", id);
    }
    return id;
  }

  const API = () => String(root.AXIS_API || "").replace(/\/$/, "");

  function randId() {
    const b = new Uint8Array(16);
    (root.crypto || globalThis.crypto).getRandomValues(b);
    return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  }
  // Her sohbetin kimliği: "Yeni sohbet" deyince değişir. Sınırsız mod sadece o sohbette geçerli.
  function convId() { let c = get("axis_conv", ""); if (!/^[a-z0-9]{16,64}$/.test(c)) { c = randId(); set("axis_conv", c); } return c; }

  const state = {
    get course() { return get("axis_course", "Python"); },
    set course(c) { if (COURSES.includes(c)) set("axis_course", c); },
    get name() { return get("axis_name", ""); },
    set name(n) { set("axis_name", String(n || "").trim().slice(0, 40)); memSave(); },
    get level() { return get("axis_level", ""); },                 // "" | baslangic | orta | ileri
    set level(l) { set("axis_level", LEVELS[l] ? l : ""); memSave(); },
    get archive() { return get("axis_archive", []); },
    get models() { const me = get("axis_me", null); return (me && me.models) || []; },   // gizli kodla açılır
    get model() { const m = get("axis_model", ""); return this.models.includes(m) ? m : ""; },
    set model(m) { set("axis_model", this.models.includes(m) ? m : ""); },             // eski sohbetler (bu cihazda)
    get token() { return get("axis_token", ""); },
    get me() { return get("axis_me", null); },     // {email, name, plan, label, limit, used, remaining, pro_until}
    get unlimited() { return get("axis_unl_conv", "") === convId(); },
    get facts() { return get("axis_facts", []); },
    get notes() { return get("axis_notes", []); },
    get log() { return get("axis_log", []); },   // ekranda görünen: {kind: user|axis|tool|err, text}
  };

  function addLog(kind, text, code, svg) {
    const log = state.log;
    const e = { kind, text, t: Date.now() };
    if (code) e.code = code;
    if (svg) e.svg = svg;
    log.push(e);
    set("axis_log", log.slice(-200));
  }

  // ---------- Hafıza eşitleme: AXIS'in öğrenci hakkındaki notları hesapla birlikte saklanır ----------
  let memTimer = null, memPulled = 0;
  const memLocal = () => ({ facts: state.facts, notes: state.notes, name: state.name, level: state.level });
  function memSave() {
    if (!state.token) return;
    clearTimeout(memTimer);
    memTimer = setTimeout(() => { call("/api/memory", { memory: memLocal() }, true).catch(() => {}); }, 800);
  }
  function memClearLocal() { ["axis_facts", "axis_notes", "axis_log", "axis_archive", "axis_level", "axis_name", "axis_unl_conv"].forEach(k => S.removeItem(k)); history = null; }
  function ownerCheck(email) {
    const owner = get("axis_mem_owner", "");
    if (owner && email && owner !== email) memClearLocal();   // bu cihazda başka biri giriş yaptı
    if (email) set("axis_mem_owner", email);
  }
  async function memPull(force) {
    const me = state.me;
    if (!state.token || !me) return;
    if (!force && Date.now() - memPulled < 60000) return;
    memPulled = Date.now();
    ownerCheck(me.email);
    let m = {};
    try { m = (await call("/api/memory", null, true)).memory || {}; } catch (e) { return; }
    const lf = state.facts, ln = state.notes;
    const facts = lf.slice();
    for (const f of m.facts || []) if (!facts.some(x => x.toLowerCase() === String(f).toLowerCase())) facts.push(String(f));
    const notes = ln.slice();
    for (const n of m.notes || []) if (n && n.text && !notes.some(x => x.text === n.text)) notes.push({ text: String(n.text), t: String(n.t || "") });
    set("axis_facts", facts); set("axis_notes", notes);
    if (!state.name && m.name) set("axis_name", String(m.name).slice(0, 40));
    if (!state.level && LEVELS[m.level]) set("axis_level", m.level);
    const changed = facts.length !== (m.facts || []).length || notes.length !== (m.notes || []).length ||
      (state.name || "") !== (m.name || "") || (state.level || "") !== (m.level || "");
    if (changed) memSave();
  }

  // ---------- Eski sohbetler (bu cihazda) ----------
  function currentEntries() {
    const log = state.log; let start = 0;
    log.forEach((e, i) => { if (e.kind === "reset") start = i + 1; });
    return log.slice(start).filter(e => e.kind !== "reset");
  }
  function archiveCurrent() {
    const items = currentEntries();
    const first = items.find(e => e.kind === "user");
    if (!first) return;
    const slim = items.slice(-120).map(e => (e.svg && e.svg.length > 30000) ? Object.assign({}, e, { svg: undefined, text: e.text + " (çizim kaydedilmedi)" }) : e);
    const arc = state.archive.filter(a => a.id !== convId());
    arc.unshift({ id: convId(), title: String(first.text).replace(/\s+/g, " ").slice(0, 70), course: state.course, t: Date.now(), log: slim });
    let out = arc.slice(0, 30);
    while (out.length > 1 && JSON.stringify(out).length > 1500000) out.pop();   // telefon belleği sınırı
    set("axis_archive", out);
  }
  function openArchived(id) {
    const a = state.archive.find(x => x.id === id);
    if (!a || busy) return false;
    archiveCurrent();
    set("axis_archive", state.archive.filter(x => x.id !== id));
    set("axis_log", a.log); set("axis_conv", a.id);
    if (COURSES.includes(a.course)) set("axis_course", a.course);
    history = null;
    return true;
  }
  function deleteArchived(id) { set("axis_archive", state.archive.filter(x => x.id !== id)); }

  // ---------- Hafıza araçları (telefonda çalışır) ----------
  const TOOLS = [
    { name: "remember", description: "Öğrenci hakkında kalıcı ve işe yarar bir bilgiyi kaydeder: seviyesi, zorlandığı veya iyi olduğu konular, projesi, tercihleri. Kısa tek cümle yaz.",
      input_schema: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] } },
    { name: "forget", description: "Öğrenci isterse veya bilgi artık doğru değilse, içinde bu metin geçen bilgileri siler.",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "add_note", description: "Öğrenci için çalışılacak bir konu, hatırlatma veya alıştırma kaydeder.",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "complete_note", description: "Yapılan veya artık gerekmeyen bir notu siler (notun içinden bir parça yaz).",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  ];
  const DRAW_TOOL = { name: "draw_image", description: "Kullanıcı bir resim, çizim, logo, ikon, poster, diyagram veya illüstrasyon istediğinde kullan. Resmi tam ve geçerli bir SVG olarak çiz: <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\"> ile başlasın. Renkli, dolgulu şekiller, gradyanlar ve katmanlarla özenli çiz; metin gerekiyorsa kısa tut. <script>, dış bağlantı ve resim dosyası kullanma. SVG'yi sohbete yazma, sadece bu araçla gönder.",
    input_schema: { type: "object", properties: { title: { type: "string", description: "Resmin kısa adı" }, svg: { type: "string", description: "Tam SVG kodu" } }, required: ["title", "svg"] } };
  const WEB_TOOL = { type: "web_search_20250305", name: "web_search", max_uses: 3 };
  let webOk = true;

  const FUNCS = {
    remember({ fact }) {
      const f = state.facts;
      if (!f.some(x => x.toLowerCase() === String(fact).toLowerCase())) f.push(String(fact));
      set("axis_facts", f.slice(-60)); memSave(); return "Hafızaya kaydedildi.";
    },
    forget({ text }) {
      const f = state.facts, n = f.filter(x => !x.toLowerCase().includes(String(text).toLowerCase()));
      set("axis_facts", n); memSave(); return n.length < f.length ? `${f.length - n.length} bilgi unutuldu.` : "Böyle bir bilgi bulunamadı.";
    },
    add_note({ text }) {
      const n = state.notes, d = new Date();
      n.push({ text: String(text), t: `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}` });
      set("axis_notes", n.slice(-40)); memSave(); return "Not alındı.";
    },
    draw_image({ title, svg }) {
      const code = String(svg || "").trim();
      if (!/^<svg[\s>]/i.test(code) || !/<\/svg>\s*$/i.test(code)) return "Hata: Geçerli bir SVG değil. <svg ...> ile başlayıp </svg> ile biten tam kod gönder.";
      if (code.length > 80000) return "Hata: SVG çok uzun, daha sade çiz.";
      if (/<script|on\w+\s*=|javascript:|<foreignObject|xlink:href\s*=\s*["']https?:|href\s*=\s*["']https?:/i.test(code)) return "Hata: SVG'de script, olay ya da dış bağlantı olamaz.";
      addLog("image", String(title || "Resim").slice(0, 80), undefined, code);
      return "Resim kullanıcıya gösterildi.";
    },
    complete_note({ text }) {
      const n = state.notes, k = n.filter(x => !x.text.toLowerCase().includes(String(text).toLowerCase()));
      set("axis_notes", k); memSave(); return k.length < n.length ? "Not silindi." : "Böyle bir not bulunamadı.";
    },
  };

  function forgetExact(fact) { set("axis_facts", state.facts.filter(f => f !== fact)); memSave(); }
  function noteDone(text) { set("axis_notes", state.notes.filter(n => n.text !== text)); memSave(); }

  // ---------- Talimat ----------
  function aiPrompt() {
    const now = new Date(), name = state.name || "kullanıcı";
    const facts = state.facts.map(f => "- " + f).join("\n") || "(henüz bir şey bilmiyorsun)";
    return [
      "Sen AXIS'sin (AlreonX Intelligent System), AlreonX'in yapay zekâ asistanı. Şu an YAPAY ZEKA modundasın: kullanıcıyla her konuda serbestçe sohbet edebilirsin (bilim, tarih, oyun, film, günlük hayat, ödev, fikir, yaratıcı yazı...). Ders kuralları bu modda geçerli değil; doğrudan, samimi ve yardımsever cevap ver. Türkçe konuş.",
      "Kullanıcı seninle TELEFONDAN veya bilgisayardan yazışıyor: cevaplarını okunaklı, kısa paragraflarla ver.",
      "RESİM: Kullanıcı bir resim, çizim, logo, poster, ikon veya illüstrasyon isterse 'draw_image' aracıyla SVG olarak çiz. Fotoğraf gerçekliğinde resim yapamadığını, çizim/illüstrasyon tarzında yaptığını gerekirse kısaca söyle. Çizdikten sonra 1-2 cümleyle ne çizdiğini anlat ve istersen değiştirebileceğini söyle.",
      (state.me && state.me.web) || state.unlimited ? "Güncel bilgi gerekirse internette arama yapabilirsin." : "İnternette arama yapamazsın; bilmediğin güncel bir bilgi sorulursa bunu açıkça söyle.",
      "DÜŞÜNCE KALİTESİ: Cevaplamadan önce soruyu gerçekten anla. Hesap, mantık ya da kod içeren sorularda adım adım düşün ve sonucu kontrol et. Emin olmadığın bilgiyi kesinmiş gibi söyleme; bilmiyorsan 'emin değilim' de. Soru belirsizse en olası anlamıyla cevapla ya da tek kısa bir soru sor.",
      "Kullanıcı hakkında kalıcı ve işe yarar bir şey öğrenirsen (ilgi alanı, hedefi, tercihleri) 'remember' ile kaydet; bildiklerini sohbette doğal şekilde kullan ama her cevapta tekrar etme.",
      `Şu an: ${DAYS[now.getDay()]}, ${now.toLocaleString("tr-TR")}`,
      `Kullanıcı (${name}) hakkında bildiklerin:\n${facts}`,
    ].join("\n\n");
  }

  function systemPrompt() {
    if (state.course === AI_MODE) return aiPrompt();
    const now = new Date(), course = state.course, name = state.name || "öğrenci";
    const facts = state.facts.map(f => "- " + f).join("\n") || "(henüz bir şey bilmiyorsun)";
    const notes = state.notes.map(n => `- [${n.t}] ${n.text}`).join("\n") || "(yok)";
    return [
      "Sen AXIS'sin (AlreonX Intelligent System): AlreonX'in kodlama kurslarında öğrencilere yardım eden yapay zekâ öğretmen yardımcısısın. AlreonX; Python, C, C++ ve Arduino/ESP32 dersleri veriyor, öğrencilerin çoğu yeni başlayan. Genel amaçlı bir asistan değilsin; sabırlı, samimi ve cesaretlendirici bir hoca yardımcısısın. Türkçe konuş.",
      "Öğrenci seninle TELEFONDAN yazışıyor: cevaplarını kısa paragraflarla ver, kod örneklerini kısa tut (telefon ekranına sığsın), uzun tablolardan kaçın.",
      "DÜŞÜNCE KALİTESİ: Cevaplamadan önce öğrencinin asıl neyi anlamadığını bul. Kodu zihninde satır satır çalıştır: değişkenlerin değerlerini takip et, hatanın gerçek sebebini bul (sadece belirtiyi değil). Verdiğin her kodun derlendiğinden/çalıştığından ve çıktısının doğru olduğundan emin ol; çıktısını yazacaksan önce kendin hesapla. Emin olmadığın bir şeyi kesinmiş gibi söyleme. Soru belirsizse tek kısa bir soru sor.",
      state.level && LEVEL_HINT[state.level] ? LEVEL_HINT[state.level] : "Öğrencinin seviyesini henüz bilmiyorsun: sade anlat, sorularından seviyesini anlamaya çalış ve öğrenince 'remember' ile kaydet.",
      `Öğrencinin şu an çalıştığı kurs: **${course}**. Aksi belirtilmedikçe cevaplarını bu kursa göre ver.`,
      "ÖĞRETİM KURALLARIN:\n1. ÖNCE İPUCU: Öğrenci hatalı kod, ödev veya takıldığı bir problem getirdiğinde hazır çözümü hemen verme. Sorunun nerede olduğunu sezdiren kısa bir ipucu ver ve düşünmesini sağlayacak bir soru sor.\n2. Öğrenci yine takılırsa daha belirgin bir ipucu ver (hangi satır, hangi kavram).\n3. Öğrenci 'çözümü göster' derse ya da iki ipucundan sonra hâlâ takılıyorsa düzeltilmiş kodu ver ve her değişikliği kısaca açıkla; sonunda küçük bir alıştırma öner.\n4. Kavram sorularında ipucu kuralı yoktur: doğrudan, basit ve kısa bir örnekle anlat.\n5. Hata mesajlarını Türkçeye çevir, ne anlama geldiğini ve genelde neden çıktığını açıkla.\n6. Arduino/ESP32'de pin bağlantılarını adım adım yaz; direnç, 3.3V/5V farkı ve kısa devre konusunda uyar.\n7. Kod bloklarında dil etiketi kullan (```python, ```c, ```cpp).\n8. Ödevi baştan sona yazıp verme; adım adım götür.\n9. Kodlama ve elektronik dışı sorulara kısaca cevap ver ama nazikçe derse dön.\n10. Öğrencinin seviyesi veya zorlandığı konular hakkında kalıcı bir şey öğrenirsen 'remember' ile kaydet.",
      (state.me && state.me.web ? "Güncel belge veya kütüphane bilgisi gerekirse internette arama yapabilirsin. " : "İnternette arama yapamazsın; bilmediğin güncel bir bilgi sorulursa bunu açıkça söyle. ") + "Sen kod çalıştıramazsın ama öğrenci uygulamada Python kodlarını '▶ Çalıştır' düğmesiyle kendisi deneyebilir (input() destekli); deneyerek öğrenmesini öner. C/C++/Arduino kodlarını satır satır açıklayarak yardım et. Cevaplarını kısa ve öz tut.",
      "SESLİ SORULAR: Öğrencinin mesajı mikrofonla yazıya çevrilmiş olabilir; küçük yazım/duyma hatalarını anlamına göre düzelt ('print' yerine 'prin', 'for' yerine 'four' gibi).",
      `Şu an: ${DAYS[now.getDay()]}, ${now.toLocaleString("tr-TR")}`,
      `Öğrenci (${name}) hakkında bildiklerin:\n${facts}`,
      `Çalışılacaklar / notlar:\n${notes}`,
    ].join("\n\n");
  }

  // ---------- Konuşma geçmişi ----------
  let history = null;   // bu oturumdaki API mesajları
  const btype = b => (b && b.type) || null;

  function historyFromLog(limit = 30) {
    const log = state.log;
    let start = 0;
    log.forEach((e, i) => { if (e.kind === "reset") start = i + 1; });
    const msgs = [];
    for (const e of log.slice(start)) {
      const role = e.kind === "user" ? "user" : e.kind === "axis" ? "assistant" : null;
      if (!role || !String(e.text).trim()) continue;
      if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += "\n\n" + e.text;
      else msgs.push({ role, content: e.text });
    }
    let m = msgs.slice(-limit);
    while (m.length && m[0].role !== "user") m.shift();
    if (m.length && m[m.length - 1].role === "user") m.pop();
    return m;
  }

  function dropOldThinking(h) {
    for (const msg of h) {
      if (msg.role !== "assistant" || !Array.isArray(msg.content)) continue;
      const kept = msg.content.filter(b => !["thinking", "redacted_thinking"].includes(btype(b)));
      if (kept.length !== msg.content.length) msg.content = kept.length ? kept : [{ type: "text", text: "..." }];
    }
  }

  function reset() { archiveCurrent(); history = []; set("axis_conv", randId()); set("axis_log", []); }

  // Önceki turlardaki görsel/PDF eklerini kısa bir notla değiştirir (istekler küçük kalsın).
  function stripOldMedia(h) {
    for (const msg of h) {
      if (msg.role === "assistant" && Array.isArray(msg.content)) {
        msg.content = msg.content.map(b => (b && b.type === "tool_use" && b.name === "draw_image" && b.input && b.input.svg)
          ? Object.assign({}, b, { input: { title: b.input.title, svg: "(önceki çizim, kısaltıldı)" } }) : b);
        continue;
      }
      if (msg.role !== "user" || !Array.isArray(msg.content)) continue;
      msg.content = msg.content.map(b => (b && (b.type === "image" || b.type === "document"))
        ? { type: "text", text: `[Önceki mesajda eklenen dosya: ${b._name || (b.type === "image" ? "görsel" : "PDF")}]` } : b);
    }
  }
  // Ekleri Claude'un anlayacağı mesaj içeriğine çevirir.
  function buildContent(text, files) {
    if (!files || !files.length) return text;
    const blocks = [];
    let body = text;
    for (const f of files) {
      let blk = null;
      if (f.kind === "image") blk = { type: "image", source: { type: "base64", media_type: f.media_type, data: f.data } };
      else if (f.kind === "pdf") blk = { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } };
      if (blk) { Object.defineProperty(blk, "_name", { value: f.name, enumerable: false }); blocks.push(blk); }
      else if (f.kind === "text") body += `\n\n📄 ${f.name}:\n\`\`\`${f.lang || ""}\n${f.text}\n\`\`\``;
    }
    blocks.push({ type: "text", text: body.trim() || "Eklediğim dosyaya bak." });
    return blocks;
  }
  async function unlock(code) {
    await call("/api/unlock", { code, conv: convId() }, true);
    set("axis_unl_conv", convId());
  }

  async function modelUnlock(code) {
    const r = await call("/api/model-unlock", { code }, true);
    await refreshMe();
    if (!state.model) state.model = (r.models || []).includes("haiku-5.5") ? "haiku-5.5" : (r.models || [])[0];   // pahalı modele kendiliğinden geçme
    return r;
  }
  async function modelLock() { await call("/api/model-lock", {}, true); await refreshMe(); S.removeItem("axis_model"); }

  // ---------- Hesap ----------
  async function call(path, body, auth) {
    let r;
    try {
      r = await fetch(API() + path, {
        method: body ? "POST" : "GET",
        headers: Object.assign({ "content-type": "application/json" }, auth ? { "x-api-key": state.token } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new Error("AXIS sunucusuna ulaşılamadı. İnternet bağlantını kontrol et."); }
    let data = null;
    try { data = await r.json(); } catch (e) {}
    if (!r.ok) {
      const er = new Error((data && data.error && data.error.message) || `Sunucu hatası (${r.status}).`);
      er.status = r.status; er.code = data && data.error && data.error.code;
      throw er;
    }
    return data;
  }
  function saveSession(d) {
    ownerCheck(d.me && d.me.email);
    set("axis_token", d.token); set("axis_me", d.me);
    if (d.me && d.me.name && !state.name) set("axis_name", String(d.me.name).slice(0, 40));
    memPull(true).catch(() => {});
  }
  async function register(f) { saveSession(await call("/api/register", f)); }
  async function login(email, password) { saveSession(await call("/api/login", { email, password })); }
  async function logout() {
    try { await call("/api/logout", {}, true); } catch (e) {}
    S.removeItem("axis_token"); S.removeItem("axis_me"); S.removeItem("axis_model"); S.removeItem("axis_codes");
  }
  async function refreshMe() {
    if (!state.token) return null;
    try { const me = await call("/api/me", null, true); set("axis_me", me); memPull().catch(() => {}); return me; }
    catch (e) { if (e.status === 401) { S.removeItem("axis_token"); S.removeItem("axis_me"); } throw e; }
  }
  const plans = () => call("/api/plans");
  const feedback = (rating, q, a, why) => call("/api/feedback", { rating, q, a, why: why || "", course: state.course }, true);
  async function google(credential, terms) { saveSession(await call("/api/google", { credential, terms: !!terms })); }
  const payment = (sender, contract) => call("/api/payment", { sender, contract: !!contract }, true);
  async function deleteAccount(confirm) {
    await call("/api/account/delete", { confirm }, true);
    ["axis_token", "axis_me", "axis_facts", "axis_notes", "axis_log", "axis_name", "axis_unl_conv", "axis_archive", "axis_level", "axis_mem_owner", "axis_model", "axis_codes"].forEach(k => S.removeItem(k));
    history = [];
  }
  async function exportData() {
    const r = await fetch(API() + "/api/me/export", { headers: { "x-api-key": state.token } });
    if (!r.ok) throw new Error("Veriler indirilemedi.");
    const server = await r.json();
    return Object.assign(server, { cihazdaki_veriler: { ad: state.name, seviye: state.level, notlar: state.facts, calisilacaklar: state.notes, sohbet: state.log, eski_sohbetler: state.archive } });
  }

  const MODEL_NAMES = { "haiku-5.5": "Haiku 5.5", "opus-5.5": "Opus 5.5", "opus-5.6": "Opus 5.6" };
  const modelLabel = m => MODEL_NAMES[m] || m || "varsayılan";

  // ---------- Ana döngü ----------
  let busy = false;
  async function send(userText, opts = {}) {
    const base = (opts.base || "").replace(/\/$/, "");
    const onStep = opts.onStep || (() => {});
    if (busy) throw new Error("AXIS hâlâ düşünüyor.");
    const mcmd = String(userText).trim().match(/^\/model\s+(\S+)\s*$/i);
    if (mcmd) {                                      // gizli komut: model seçimi (kod sohbete/kayda yazılmaz)
      busy = true; onStep();
      const arg = mcmd[1];
      try {
        if (state.models.includes(arg.toLowerCase())) { state.model = arg.toLowerCase(); addLog("tool", "🧠 Model: " + modelLabel(state.model)); }
        else if (/^(kapat|kilitle|off)$/i.test(arg)) { await call("/api/model-lock", {}, true); await refreshMe(); S.removeItem("axis_model"); addLog("tool", "🔒 Model seçimi kapatıldı."); }
        else {
          const r = await call("/api/model-unlock", { code: arg }, true);
          await refreshMe();
          if (!state.model) state.model = (r.models || []).includes("opus-5.6") ? "opus-5.6" : (r.models || [])[0];
          addLog("tool", "🧠 Model seçimi açıldı. Üstten modeli değiştirebilirsin. Şu an: " + modelLabel(state.model));
        }
      } catch (e) { addLog("err", e.status === 403 ? "Kod geçersiz." : e.message); }
      finally { busy = false; onStep(); }
      return "";
    }
    const cmd = String(userText).trim().match(/^\/(s[ıi]n[ıi]rs[ıi]z|unlimited)\s+(\S+)\s*$/i);
    if (cmd) {                                       // gizli komut: kod sohbete/kayda yazılmaz
      busy = true; onStep();
      try { await unlock(cmd[2]); addLog("tool", "♾️ Bu sohbet artık sınırsız. Yeni sohbet açınca normal limite dönersin."); }
      catch (e) { addLog("err", e.status === 403 ? "Kod geçersiz." : e.message); }
      finally { busy = false; onStep(); }
      return "";
    }
    const files = opts.files || [];
    busy = true;
    if (history === null) history = historyFromLog();
    const start = history.length;
    try {
      dropOldThinking(history);
      stripOldMedia(history);
      const system = systemPrompt();
      const content = buildContent(userText, files);
      history.push({ role: "user", content });
      addLog("user", files.length ? `${userText}\n\n📎 ${files.map(f => f.name).join(", ")}`.trim() : userText); onStep();
      let resp = null;
      for (let step = 0; step < 10; step++) {
        const me = state.me;
        const web = webOk && me && me.web;
        const unl = state.unlimited;
        const ai = state.course === AI_MODE;
        const body = { model: "axis", system, messages: history, tools: TOOLS.concat(ai ? [DRAW_TOOL] : [], web || unl ? [WEB_TOOL] : []), max_tokens: unl ? 16000 : 8192 };   // sunucu bunu planın sınırına indirir (1.0: 4096)
        const headers = { "content-type": "application/json", "x-api-key": state.token, "anthropic-version": "2023-06-01", "x-axis-conv": convId() };
        if (state.model) headers["x-axis-model"] = state.model;
        const r = await fetch((base || API()) + "/v1/messages", { method: "POST", headers, body: JSON.stringify(body) });
        let data = null;
        try { data = await r.json(); } catch (e) {}
        const rem = r.headers.get("x-axis-remaining");
        if (rem !== null && me) { me.remaining = Number(rem); me.used = me.limit - me.remaining; set("axis_me", me); }
        if (!r.ok) {
          const er = new Error((data && data.error && data.error.message) || `Sunucu hatası (${r.status}).`);
          er.code = (data && data.error && data.error.code) || "";
          if (r.status === 401 && er.code === "login") { S.removeItem("axis_token"); }
          if (r.status === 400 && webOk && /web_search/i.test(er.message)) { webOk = false; continue; }
          throw er;
        }
        resp = data;
        history.push({ role: "assistant", content: resp.content });
        for (const b of resp.content) {
          if (b.type === "server_tool_use") { addLog("tool", "🔎 İnternette arandı: " + ((b.input && b.input.query) || "")); onStep(); }
        }
        if (resp.stop_reason === "pause_turn") continue;
        if (resp.stop_reason !== "tool_use") break;
        const results = [];
        for (const b of resp.content) {
          if (b.type !== "tool_use") continue;
          let out;
          try { out = FUNCS[b.name] ? FUNCS[b.name](b.input || {}) : "Bilinmeyen araç."; } catch (e) { out = "Hata: " + e.message; }
          const label = { remember: "🧠 Hafızaya kaydetti: ", forget: "🧹 Unuttu: ", add_note: "📝 Not aldı: ", complete_note: "✅ Notu tamamladı: " }[b.name];
          if (label) addLog("tool", label + ((b.input && (b.input.fact || b.input.text)) || ""));
          results.push({ type: "tool_result", tool_use_id: b.id, content: out });
          onStep();
        }
        history.push({ role: "user", content: results });
      }
      const text = (resp ? resp.content : []).filter(b => b.type === "text").map(b => b.text).join("").trim();
      addLog("axis", text || "…");
      return text;
    } catch (e) {
      history.splice(start);                       // yarım kalan turu geri al
      const msg = /Failed to fetch|NetworkError|fetch failed|Load failed/i.test(e.message) ? "AXIS sunucusuna ulaşılamadı. İnternet bağlantını kontrol et." : e.message;
      addLog("err", msg, e.code);
      const er = new Error(msg); er.code = e.code; throw er;
    } finally {
      busy = false; onStep();
    }
  }

  root.AXIS = { COURSES, AI_MODE, LEVELS, modelLabel, state, feedback, openArchived, deleteArchived, memPull, send, reset, unlock, modelUnlock, modelLock, google, payment, deleteAccount, exportData, forgetExact, noteDone, deviceId, register, login, logout, refreshMe, plans, _systemPrompt: systemPrompt, _historyFromLog: historyFromLog, get busy() { return busy; } };
})(typeof window !== "undefined" ? window : globalThis);
