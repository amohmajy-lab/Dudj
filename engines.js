/* =====================================================================
   محركات السماع
   - browser : التعرّف على الكلام المدمج في المتصفح (سريع، مجاني، يحتاج إنترنت)
   - whisper : ذكاء اصطناعي يعمل على جهاز المستخدم (أدق مع موديل Tarteel، يُحمَّل أول مرة)
   كل محرك له: available, start(onPartial), stop() => Promise<نص>
   ===================================================================== */

const Engines = {};

/* ---------- ١) محرك المتصفح ---------- */
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, finalText = "", resolveStop = null, onPart = null;
  Engines.browser = {
    name: "سريع",
    available: !!SR,
    start(onPartial) {
      finalText = ""; onPart = onPartial;
      rec = new SR();
      rec.lang = "ar-SA";
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = e => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalText += " " + t; else interim += " " + t;
        }
        onPart && onPart((finalText + interim).trim());
      };
      rec.onend = () => { if (resolveStop) { resolveStop(finalText.trim()); resolveStop = null; } };
      return new Promise((res, rej) => {
        rec.onerror = ev => { if (ev.error === "no-speech" || ev.error === "aborted") return; rej(new Error(ev.error)); };
        rec.onstart = () => res();
        try { rec.start(); } catch (err) { rej(err); }
      });
    },
    stop() {
      return new Promise(res => {
        if (!rec) return res(finalText.trim());
        resolveStop = res;
        try { rec.stop(); } catch (e) { res(finalText.trim()); }
        setTimeout(() => { if (resolveStop) { resolveStop(finalText.trim()); resolveStop = null; } }, 2500);
      });
    }
  };
})();

/* ---------- ٢) محرك Whisper داخل المتصفح ---------- */
(() => {
  let asr = null, loading = null, stream = null, recorder = null, chunks = [];
  Engines.whisper = {
    name: "دقيق",
    available: !!(navigator.mediaDevices && window.MediaRecorder),
    loaded: () => !!asr,
    async load(onProgress) {
      if (asr) return asr;
      if (loading) return loading;
      loading = (async () => {
        const { pipeline, env } = await import(CONFIG.transformersUrl);
        env.allowLocalModels = false;
        const files = {};
        const progress_callback = p => {
          if (p.status === "progress" && p.file) {
            files[p.file] = [p.loaded || 0, p.total || 0];
            const vals = Object.values(files);
            const loaded = vals.reduce((a, v) => a + v[0], 0), total = vals.reduce((a, v) => a + v[1], 0);
            onProgress && onProgress(loaded, total);
          }
        };
        let device = "wasm";
        try { if (navigator.gpu && await navigator.gpu.requestAdapter()) device = "webgpu"; } catch (e) {}
        try {
          asr = await pipeline("automatic-speech-recognition", CONFIG.whisperModel, { device, progress_callback });
        } catch (e) {
          if (device === "webgpu") asr = await pipeline("automatic-speech-recognition", CONFIG.whisperModel, { device: "wasm", progress_callback });
          else throw e;
        }
        return asr;
      })();
      try { return await loading; } finally { loading = null; }
    },
    async start(onPartial) {
      if (!asr) await this.load();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
      recorder.start();
      onPartial && onPartial("… جارٍ التسجيل، اضغط «انتهيت» بعد القراءة");
    },
    async stop() {
      if (!recorder) return "";
      await new Promise(r => { recorder.onstop = r; recorder.stop(); });
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      recorder = null;
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const audio = buf.getChannelData(0);
      ctx.close && ctx.close();
      let out;
      try {
        out = await asr(audio, { language: "arabic", task: "transcribe", chunk_length_s: 30, stride_length_s: 5 });
      } catch (e) {
        out = await asr(audio, { chunk_length_s: 30, stride_length_s: 5 }); // بعض الموديلات المعدّلة لا تقبل تحديد اللغة
      }
      return (out && out.text ? out.text : "").trim();
    }
  };
})();

/* ---------- الصوت الذي يصحّح ---------- */
const Voice = {
  voice: null,
  init() {
    if (!("speechSynthesis" in window)) return;
    const pick = () => {
      const vs = speechSynthesis.getVoices();
      this.voice = vs.find(v => /^ar(-|_|$)/i.test(v.lang) && /google|natural|neural|online/i.test(v.name))
        || vs.find(v => /^ar/i.test(v.lang)) || null;
    };
    pick(); speechSynthesis.onvoiceschanged = pick;
  },
  available() { return "speechSynthesis" in window && !!this.voice; },
  stop() { try { speechSynthesis.cancel(); } catch (e) {} if (this._audio) { this._audio.pause(); this._audio = null; } },
  say(text) {
    return new Promise(res => {
      if (!("speechSynthesis" in window)) return res();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = (this.voice && this.voice.lang) || "ar-SA";
      if (this.voice) u.voice = this.voice;
      u.rate = 0.9;
      u.onend = u.onerror = () => res();
      speechSynthesis.speak(u);
    });
  },
  play(url) {
    return new Promise((res, rej) => {
      const a = new Audio(url); this._audio = a;
      a.onended = () => res(); a.onerror = () => rej(new Error("no clip"));
      a.play().catch(rej);
    });
  },
  /* items: [{text, clip}] — يُشغَّل مقطع المُقرئ إن وُجد، وإلا الصوت الآلي */
  async sequence(items) {
    this.stop();
    for (const it of items) {
      if (it.clip) { try { await this.play(it.clip); continue; } catch (e) {} }
      await this.say(it.text);
    }
  }
};
Voice.init();
