// A document that answers questions. Everything happens in this page: the search
// is below, and the AI (once the reader has downloaded it) runs on this computer.
const $ = (id) => document.getElementById(id);
const doc = JSON.parse($("data").textContent);
const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// ---- Words ----------------------------------------------------------------
const STOP = new Set(doc.stop), ASKING = new Set(doc.asking);
const stem = (w) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y`
  : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const words = (text) => (text.toLowerCase().normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) || [])
  .filter((w) => !STOP.has(w)).map(stem);

// The meaning of a text is the average of its words: "trash" is close to "rubbish".
const table = new Int8Array(bytesOf($("vectors").textContent).buffer);
const rowOf = new Map(doc.words.map((word, row) => [word, row]));
function meaning(text) {
  const sum = new Float32Array(doc.size);
  for (const part of text.match(/[\p{L}\p{M}\p{N}]+|[!-/:-@[-`{-~]/gu) || []) {
    const row = rowOf.get(part.toLowerCase()); // "Rubbish is ..." is about rubbish
    if (row !== undefined) for (let i = 0; i < doc.size; i++) sum[i] += table[row * doc.size + i];
  }
  return unit(sum);
}
function unit(v) {
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
}
function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
const telling = (text) => text.replace(/[?,;:]/g, " ").split(/\s+/).filter((w) => words(w).length).join(" ");
function meaningOfQuestion(text) { // as it is, and only its words that say something
  const [a, b] = [meaning(text), meaning(telling(text))];
  return unit(a.map((x, i) => x + b[i]));
}

// ---- Search ---------------------------------------------------------------
const spelled = (text) => [...new Set((text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => words(w).length))];
const vectorOf = new Map();
const like = (a, b) => { // how much two words mean the same
  for (const w of [a, b]) if (!vectorOf.has(w)) vectorOf.set(w, meaning(w));
  return dot(vectorOf.get(a), vectorOf.get(b));
};
const lines = doc.lines.map((line, n) => ({
  spelled: spelled(line.t),
  ...line, n, words: words(line.t), meaning: meaning(line.t), title: doc.sections[line.s],
}));
for (const line of lines) {
  line.often = new Map();
  for (const w of line.words) line.often.set(w, (line.often.get(w) || 0) + 1);
}
const everyWord = [...new Set(lines.flatMap((line) => line.spelled))];
const titles = doc.sections.map((name) => ({ words: words(name), meaning: meaning(name) }));
const having = new Map();
for (const line of lines) for (const w of new Set(line.words)) having.set(w, (having.get(w) || 0) + 1);
const average = lines.reduce((sum, line) => sum + line.words.length, 0) / lines.length || 1;
const rare = (w) => Math.log(1 + (lines.length - (having.get(w) || 0) + 0.5) / ((having.get(w) || 0) + 0.5));

function rank(question) {
  const asked = words(question), wanted = meaningOfQuestion(question);
  const ceiling = asked.reduce((sum, w) => sum + rare(w), 0) * 2.5 || 1;
  const close = lines.map((line) => dot(line.meaning, wanted));
  const mean = close.reduce((a, b) => a + b, 0) / close.length;
  const spread = Math.sqrt(close.reduce((sum, c) => sum + (c - mean) ** 2, 0) / close.length) || 1;
  // Words the document never uses count where it has one that means about the same.
  const others = unsaid(question);
  const alike = others.map((w) => [rare(words(w)[0]),
    new Map(everyWord.map((x) => [x, like(w, x)]).filter(([, best]) => best >= 0.45))]);
  const own = lines.map((line, i) => {
    let score = 0;
    for (const w of asked) {
      const often = line.often.get(w);
      if (often) score += rare(w) * often * 2.5 / (often + 1.5 * (0.25 + 0.75 * line.words.length / average));
    }
    for (const [worth, near] of alike) {
      const best = near.size ? Math.max(0, ...line.spelled.map((x) => near.get(x) || 0)) : 0;
      if (best) score += 2.5 * worth * (best - 0.3) / 0.7;
    }
    return Math.min(2 * score / ceiling, 1) + 0.5 * Math.min(Math.max((close[i] - mean) / spread / 4, 0), 1);
  });
  const sections = titles.map((title) => {
    const about = asked.filter((w) => !ASKING.has(w));
    const named = about.filter((w) => title.words.includes(w)).length / (about.length || 1);
    return 0.3 * named + 0.3 * Math.max(0, dot(title.meaning, wanted));
  });
  return lines.map((line, i) => {
    const near = Math.max(0, ...[i - 1, i + 1].filter((n) => lines[n]?.s === line.s).map((n) => own[n]));
    return { line, score: own[i] + 0.45 * near * (own[i] > 0.1 ? 1 : 0.6) + sections[line.s] };
  }).sort((a, b) => b.score - a.score);
}

function choose(ranked, { floor, least, most }) {
  const kept = [];
  let used = 0;
  for (const { line, score } of ranked) {
    if (score < floor * ranked[0].score && used >= least) break;
    if (used + line.t.length > most) continue;
    kept.push(line);
    used += line.t.length;
  }
  return kept.sort((a, b) => a.n - b.n);
}

// All of a short document. Of a long one, the start of each section, or lines from everywhere.
function overview(most) {
  const place = new Map(), at = (line) => { place.set(line.s, (place.get(line.s) ?? -1) + 1); return place.get(line.s); };
  const letters = lines.reduce((sum, line) => sum + line.t.length, 0);
  const step = Math.max(1, Math.ceil(letters / most));
  const order = letters <= most ? lines.map((line) => ({ line, score: 1 }))
    : doc.sections.length > 4 ? lines.map((line) => ({ line, score: 1 / (1 + at(line)) })).sort((a, b) => b.score - a.score)
    : lines.map((line, i) => ({ line, score: i < 5 || i % step === 0 ? 1 : 0.5 })).sort((a, b) => b.score - a.score);
  return choose(order, { floor: 0, least: 0, most });
}

// Words of the question that the lines don't have, like "Airbnb".
function missing(question, chosen) {
  const there = new Set(chosen.flatMap((line) => [...line.words, ...titles[line.s].words]));
  const known = [...new Set(chosen.flatMap((line) => `${line.title} ${line.t}`.split(/[^\p{L}\p{M}\p{N}]+/u)))]
    .filter((w) => words(w).length).map((w) => meaning(w.toLowerCase()));
  return question.split(/\s+/).map((w) => w.replace(/^\W+|\W+$/g, "")).filter((typed) => {
    if (!words(typed).some((w) => !ASKING.has(w) && !there.has(w))) return false;
    const it = meaning(typed.toLowerCase());
    return Math.max(0, ...known.map((k) => dot(k, it))) < 0.35;
  }).slice(0, 5);
}

function kindOf(question) {
  if (/\b(summar\w+|overview)\b|what('s| is) (this|the) (document|agreement|text|page|file)( about)?\W*$/i.test(question)) return "summary";
  return /\b(explain|describe|tell me (more )?about|in detail|rules)\b/i.test(question) ? "explain" : "short";
}

function jobFor(question, again = false) {
  const ranked = rank(question);
  let kind = again ? "again" : kindOf(question), chosen;
  if (kind === "summary") chosen = overview(5_000);
  else if (kind === "explain") { // the whole section that fits best
    const total = new Map();
    for (const { line, score } of ranked.slice(0, 6)) total.set(line.s, (total.get(line.s) || 0) + score);
    const [best] = [...total].sort((a, b) => b[1] - a[1])[0];
    chosen = lines.filter((line) => line.s === best);
    if (chosen.reduce((sum, line) => sum + line.t.length, 0) > 3_600) chosen = choose(ranked.filter((r) => r.line.s === best), { floor: 0, least: 0, most: 3_600 });
  } else if (again === "best") chosen = choose(ranked.slice(0, 2), { floor: 0.5, least: 0, most: 1_000 });
  else chosen = choose(ranked, again ? { floor: 0, least: 0, most: 4_000 } : { floor: 0.65, least: 300, most: 1_400 });

  let context = "", section = -1;
  for (const line of chosen) {
    if (line.s !== section) context += `${context ? "\n\n" : ""}[Page ${line.p}]${line.title ? `\nSection: ${line.title}` : ""}`;
    context += `\n${line.t}`;
    section = line.s;
  }
  const gone = kind === "short" || again ? missing(question, chosen) : [];
  const note = gone.length && !again
    ? `\nThe CONTEXT never mentions: ${gone.join(", ")}. Answer only if it clearly says the same in other words.` : "";
  return { question, kind, again, chosen, ranked, gone, messages: [
    { role: "system", content: doc.prompts[kind] },
    { role: "user", content: `CONTEXT:\n${context}\n\nQUESTION: ${question}${note}` },
  ] };
}

// ---- What the AI says is checked against the lines it was given -------------
const NUMBERS = "one two three four five six seven eight nine ten eleven twelve".split(" ");
function numbers(text) {
  const found = new Set((text.match(/\d[\d,]*/g) || []).map((n) => n.replace(/,/g, "").replace(/^0+/, "")));
  NUMBERS.forEach((word, i) => { if (i && new RegExp(`\\b${word}\\b`, "i").test(text)) found.add(String(i + 1)); });
  return found;
}
const NOT_THERE = /could not find|\b(documents?|context|text|agreement|passages?) (does|do) not (\w+ )?(mention|contain|say|specify|state|provide|include)|\bnot (mentioned|specified|stated)\b/i;

function checked(text, job) {
  text = text.replace(/^\s*<think>[\s\S]*?(<\/think>|$)/, "").replace(/^\W*(Section|Page \d+)\b.*:?.*\n+/gm, (row) => (/^\W*Section:/.test(row) ? "" : row)).trim();
  text = text.replace(/^the (?:provided )?(?:context|document) (?:explicitly |clearly )?(?:states|says|mentions|specifies) that\s+(\w)/i, (_all, first) => first.toUpperCase());
  text = text.replace(/^according to the (provided )?(context|document),?\s+(\w)/i, (_all, _p, _c, first) => first.toUpperCase());
  // The smallest AI only names a line. That counts when it is the line that fits best.
  const named = text.match(/^\W*the line that decides it is:?\s*["“]?(.+?)["”]?$/im);
  if (named) {
    text = named[1];
    if (sourceOf(text, job)[0]?.line !== job.ranked[0].line) return "";
  }
  text = text.replace(/^\W*Section: [^"“\n]*["“]([^"”\n]+)["”]?/i, "$1"); // Section: 4. Repairs, where the text states "..."
  // "It does not mention blue, but it states that walls may be ...": the second half is the answer.
  const half = text.match(/^[^.\n]*\bnot\b[^.\n]*?,? but (?:it|the (?:document|context|agreement))?\s*(?:does )?(?:states?|says?|mentions?|specif(?:y|ies)) that (.+)/is);
  if (half) {
    text = half[1][0].toUpperCase() + half[1].slice(1);
    if (sourceOf(text, job)[0]?.line !== job.ranked[0].line) return "";
  }
  if (!text || NOT_THERE.test(text)) return "";
  if (/\b(implies|implying|suggests|presumably|probably)\b/i.test(text) && !/\b(implies|suggests|probably)\b/i.test(job.chosen.map((line) => line.t).join(" "))) return ""; // a guess
  const source = job.chosen.map((line) => `${line.title} ${line.t}`).join(" ");
  const has = new Set(words(source)), asked = new Set(words(job.question));
  const real = numbers(`${source} ${job.question}`);
  const good = (part) => {
    if ([...numbers(part.replace(/^\s*\d+[.)]\s/, ""))].some((n) => !real.has(n))) return false; // made up
    if (job.kind === "short" || job.again) return true;
    const said = [...new Set(words(part))];
    const known = said.filter((w) => has.has(w) || asked.has(w)).length;
    return known >= 0.6 * said.length;
  };
  text = text.split("\n").map((row) => row.split(/(?<=[.!?])\s+(?=\S)/).filter(good).join(" "))
    .filter((row, i, all) => row.replace(/[-*\s]/g, "") && all.indexOf(row) === i).join("\n");
  text = text.replace(/^(additionally|also|however|furthermore|moreover),?\s+(\w)/i, (_all, _word, first) => first.toUpperCase());
  if (job.kind === "explain") { // a second point from the same line only twists it
    const used = new Set();
    text = text.split("\n").filter((row) => {
      if (!/^\s*[-*•]/.test(row)) return true;
      const line = sourceOf(row, job)[0]?.line;
      return line && !used.has(line) && used.add(line);
    }).join("\n");
  }
  // "Living in the flat" is only the heading above the line that answers.
  const all = words(text), above = titles[job.ranked[0].line.s].words;
  if (all.length && above.length && all.every((w) => above.includes(w)) && !/^\s*who\b/i.test(job.question)) return "";
  const fresh = [...new Set(words(text))].filter((w) => !asked.has(w));
  const backed = fresh.filter((w) => has.has(w)).length;
  const figures = [...numbers(text)].some((n) => !numbers(job.question).has(n));
  if (!text || (fresh.length >= 3 && backed < fresh.length / 4)) return "";
  if (job.gone.length && backed < 2 && !figures) return ""; // "The internet is not included"
  return rightLine(text, job) ? text : "";
}

// "The tenant pays for bulbs" is no answer about a pipe, when another line has pipes.
function rightLine(text, job) {
  if (job.kind === "explain" || job.kind === "summary") return true;
  const telling = [...new Set(words(job.question))].filter((w) => {
    const often = job.chosen.filter((line) => line.words.includes(w)).length;
    return w.length > 2 && !ASKING.has(w) && often > 0 && often <= 2;
  });
  const said = words(text), [source] = sourceOf(text, job);
  if (telling.length && !telling.some((w) => said.includes(w) || source?.line.words.includes(w))) return false;
  // "Internet" is nowhere in the document, so an answer about water needs a reason:
  // the line fits best of all, or has a word that means about the same.
  const others = unsaid(job.question);
  if (!others.length || !source || source.line === job.ranked[0].line) return true;
  const both = new Set([...said, ...source.line.words]);
  return others.some((w) => source.line.spelled.some((x) => like(w, x) >= 0.33))
    || new Set(words(job.question).filter((w) => !ASKING.has(w) && both.has(w) && having.has(w))).size >= 2;
}

// Words of a question that are nowhere in the document.
const unsaid = (question) => spelled(question).filter((w) => !words(w).some((x) => having.has(x) || ASKING.has(x))
  && !everyWord.some((x) => x.length > 3 && x.slice(0, 4) === w.slice(0, 4) && like(w, x) > 0.5));

function sourceOf(text, job) { // the lines that share most with the answer
  const said = new Set(words(text)), figures = numbers(text);
  return job.chosen.map((line) => {
    const both = [...new Set(line.words)].filter((w) => said.has(w)).reduce((sum, w) => sum + rare(w), 0);
    return { line, score: both + 2 * [...numbers(line.t)].filter((n) => figures.has(n)).length };
  }).sort((a, b) => b.score - a.score).filter((r, i, all) => r.score > 0 && r.score >= 0.4 * all[0].score);
}

// ---- The AI on this computer -------------------------------------------------
const KEPT = "askable-ai:";
const ai = { phase: "checking", model: doc.models.at(-1), engine: null, worker: null, progress: 0, why: "", busy: "" };
const kept = (model, value) => {
  try {
    if (value === undefined) return localStorage.getItem(KEPT + model.key) === model.files;
    if (value) localStorage.setItem(KEPT + model.key, model.files); else localStorage.removeItem(KEPT + model.key);
  } catch { /* storage is off */ }
  return false;
};
const place = (name) => (name.endsWith(".wasm") ? ["webllm/wasm", ai.model.program]
  : [name === "mlc-chat-config.json" ? "webllm/config" : "webllm/model", ai.model.files + name]);
const weight = (list) => list.reduce((sum, [, size]) => sum + size, 0);

async function check() {
  let chip = null;
  const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
  try { chip = phone ? null : await navigator.gpu?.requestAdapter(); } catch { /* none */ }
  const good = chip?.features.has("shader-f16") && chip.limits.maxStorageBuffersPerShaderStage >= 10
    && chip.limits.maxComputeWorkgroupStorageSize >= 32768;
  if (!good) Object.assign(ai, { phase: "no", why: phone
    ? "Search works here. Written answers need a computer."
    : "Search works here. For written answers, open this page in a new version of Chrome or Edge on a newer computer." });
  else {
    ai.chip = chip.limits;
    let stored = [];
    try { if ((await caches.keys()).some((n) => n.startsWith("webllm/model"))) stored = doc.models.filter((m) => kept(m)); } catch { /* none */ }
    if (stored.length) ai.model = stored.at(-1);
    ai.phase = stored.length ? "stored" : "absent";
  }
  draw();
  if (ai.phase === "stored") load(); // it is on this computer, so have it ready
}

let library; // the program that runs the AI, unpacked once
const unpacked = () => (library ??= new Response(new Blob([bytesOf($("library").textContent)]).stream()
  .pipeThrough(new DecompressionStream("gzip"))).text());
const program = (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
// A page opened from a file may only start plain workers, and those only import what they made.
const WORKER = `let ready;
self.onmessage = (message) => {
  if (!message.data?.library) return void ready.then((handler) => handler.onmessage(message));
  const address = URL.createObjectURL(new Blob([message.data.library], { type: "text/javascript" }));
  ready = import(address).then((library) => new library.WebWorkerMLCEngineHandler());
  ready.catch((error) => setTimeout(() => { throw error; }));
};`;
let main;
const imported = async () => (main ??= import(program(await unpacked())));

function settings(web) {
  const known = web.prebuiltAppConfig.model_list.find((m) => m.model_id === ai.model.id);
  return { ...web.prebuiltAppConfig, model_list: [{ ...known, model: ai.model.files,
    model_lib: ai.model.program, integrity: ai.model.integrity }] };
}

function explain(error) {
  console.warn("AI:", error);
  const text = String(error?.message || error);
  if (/quota|space/i.test(text)) return "There isn't enough free space on this computer.";
  if (error?.name === "NotReadableError") return "The file could not be read. Move it to your Downloads folder and choose it again.";
  if (/damaged/.test(text)) return "This file is damaged or has been changed, so it isn't used.";
  if (/fetch|network|cache\.add/i.test(text)) return "The download stopped. Check your internet, then try again.";
  if (/memory|device|buffer|disposed/i.test(text)) return "The graphics chip ran out of memory. Close other tabs, or choose the Light model.";
  return `The AI stopped: ${text.slice(0, 140)}`;
}

function drop() { ai.worker?.terminate(); ai.worker = ai.engine = null; }

async function load() {
  if (ai.phase !== "absent" && ai.phase !== "stored") return;
  const before = ai.phase;
  Object.assign(ai, { phase: "loading", first: before === "absent", progress: 0, why: "" });
  draw();
  try {
    if (ai.first) navigator.storage?.persist?.().catch(() => {});
    const web = await imported();
    ai.worker = new Worker(program(WORKER));
    ai.worker.postMessage({ library: await unpacked() });
    const broken = new Promise((_ok, fail) => { ai.worker.onerror = (e) => fail(new Error(e.message || "its program could not start")); });
    ai.engine = await Promise.race([broken, web.CreateWebWorkerMLCEngine(ai.worker, ai.model.id, {
      appConfig: settings(web), initProgressCallback: (now) => { ai.progress = now.progress; draw(); },
    })]);
    kept(ai.model, true);
    ai.phase = "ready";
  } catch (error) {
    drop();
    Object.assign(ai, { phase: before, why: explain(error) });
  }
  draw();
  if (ai.phase === "ready" && current && !current.done) write(current);
}

async function bring(file) { // the file that DocuAsk saved in Downloads
  const model = doc.models.find((m) => weight(m.list) === file.size);
  if (!model) { ai.why = 'This isn\'t the right file. Its name starts with "DocuAsk private AI".'; return draw(); }
  Object.assign(ai, { model, busy: "Copying and checking the file", progress: 0, why: "" });
  draw();
  try {
    let start = 0;
    for (const [name, size, sha256] of model.list) {
      const bytes = await file.slice(start, start += size).arrayBuffer();
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (hash !== sha256) throw new Error("the file is damaged or has been changed");
      const [cache, url] = place(name);
      const type = name.endsWith(".json") ? "application/json" : name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
      await (await caches.open(cache)).put(url, new Response(bytes, { headers: { "Content-Type": type } }));
      ai.progress = start / file.size;
      draw();
    }
    kept(model, true);
    ai.phase = "stored";
  } catch (error) { ai.why = explain(error); }
  ai.busy = "";
  draw();
  if (ai.phase === "stored") load();
}

async function remove() {
  drop();
  const web = await imported();
  await web.deleteModelAllInfoInCache(ai.model.id, settings(web)).catch(() => {});
  kept(ai.model, false);
  Object.assign(ai, { phase: "absent", why: "" });
  draw();
}

async function say(job, onText = () => {}) {
  await ai.engine.resetChat();
  const long = job.kind === "explain" || job.kind === "summary";
  const parts = await ai.engine.chat.completions.create({
    messages: job.messages, stream: true, temperature: 0, max_tokens: long ? 600 : 160,
    ...(long ? { frequency_penalty: 0.4 } : {}), extra_body: { enable_thinking: false },
  });
  let text = "";
  for await (const part of parts) {
    text += part.choices[0]?.delta?.content || "";
    onText(text);
    const end = text.slice(-1500); // stuck: a line for the second time, or a word for the sixth
    if (/(^|\n)(.{12,})\n(\s*\2)(\n|$)/.test(end) || /(\S{2,})(\s+\1){5}/.test(end)) ai.engine.interruptGenerate();
  }
  return text;
}

// The answer to a job, after a second look with more text when nothing was found.
async function answer(job, onText) {
  const text = checked(await say(job, onText), job);
  if (text || job.kind === "summary") return { text, job };
  // Only the two best lines, then as much as it can read. With no word in common, the best are a guess.
  const sure = words(job.question).some((w) => having.has(w) && !ASKING.has(w));
  for (const again of sure ? ["best", "all"] : ["all"]) {
    const next = jobFor(job.question, again);
    onText?.("");
    const found = checked(await say(next, onText), next);
    if (found || again === "all") return { text: found, job: next };
  }
}

// ---- The page -----------------------------------------------------------------
let current = null, queue = Promise.resolve();
const make = (tag, parent, text = "", name = "") => {
  const made = Object.assign(document.createElement(tag), { textContent: text, className: name });
  parent.append(made);
  return made;
};

function paper() {
  const box = $("document"), pages = lines.at(-1).p;
  make("h1", box, doc.title);
  const about = make("p", box, `${pages} ${pages === 1 ? "page" : "pages"}. Made from ${doc.file} on ${doc.made}. `, "about");
  if (!$("original").textContent.trim()) return fillPaper(box);
  const open = make("button", about, "Open the original", "link");
  open.onclick = () => {
    const [kind, body] = $("original").textContent.split("|");
    window.open(URL.createObjectURL(new Blob([bytesOf(body)], { type: kind })), "_blank");
  };
  fillPaper(box);
}

function fillPaper(box) {
  let section = 0, block = null, page = 1, row;
  for (const line of lines) {
    if (line.p !== page) { make("p", box, `Page ${line.p}`, "page"); page = line.p; block = null; }
    if (line.s !== section) { make("h2", box, line.title); section = line.s; block = null; }
    if (line.b !== block) { row = make("p", box); block = line.b; }
    make("span", row, line.t).id = `line-${line.n}`;
    row.append(" ");
  }
}

function show(list, scroll) { // marks the lines in the document, the best one strongest
  document.querySelectorAll(".at,.best").forEach((old) => { old.className = ""; });
  $("found").replaceChildren();
  list.forEach((line, i) => {
    const there = $(`line-${line.n}`);
    there.className = i ? "at" : "best";
    const button = make("button", make("li", $("found")));
    make("q", button, line.t);
    make("small", button, line.title ? `${line.title} (page ${line.p})` : `Page ${line.p}`);
    button.onclick = () => {
      document.querySelectorAll(".best").forEach((old) => { old.className = "at"; });
      there.className = "best";
      there.scrollIntoView({ block: "center" });
    };
  });
  $("where").hidden = !list.length;
  const wide = matchMedia("(min-width:901px)").matches;
  if (scroll && list.length && wide) $(`line-${list[0].n}`).scrollIntoView({ block: "center" });
}

function format(text) { // only elements and text, so nothing in an answer can run
  const box = $("answer");
  box.replaceChildren();
  let list = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    const row = item ? make("li", list ??= make("ul", box)) : make("p", box);
    if (!item) list = null;
    (item ? item[1] : line).split("**").forEach((part, i) => { if (part) row.append(i % 2 ? Object.assign(document.createElement("strong"), { textContent: part }) : part); });
  }
}

const note = (text, wrong = false) => { $("note").textContent = text; $("note").className = wrong ? "note wrong" : "note"; };

function ask(question) {
  question = question.trim();
  if (!question) return $("question").focus();
  $("question").value = question;
  if (matchMedia("(min-width:901px)").matches) $("question").select(); // so the next one replaces it
  if (current && !current.done) { current.done = true; ai.engine?.interruptGenerate(); }
  current = jobFor(question);
  $("result").hidden = false;
  $("tries").hidden = true;
  $("asked").textContent = question;
  format("");
  const best = current.kind === "explain" ? current.chosen : current.ranked.slice(0, 3).filter((r, _i, all) => r.score >= 0.55 * all[0].score).map((r) => r.line);
  show(best, true);
  if (ai.phase === "ready") write(current);
  else {
    const unknown = unsaidOf(current);
    note(`${ai.phase === "loading" ? "The AI is starting. Until then: " : ""}${unknown
      ? `The document doesn't use the word ${unknown}. These lines come closest, but may not answer you.`
      : "These lines fit your question best."}`);
  }
  if (ai.phase === "stored") load();
}

const unsaidOf = (job) => (job.kind === "summary" ? [] : unsaid(job.question)).slice(0, 3)
  .map((word) => `"${word}"`).join(" or ");

function write(job) {
  note("Writing …");
  queue = queue.then(async () => {
    if (job !== current || job.done) return;
    try {
      const { text, job: used } = await answer(job, (now) => { if (job === current) format(now); });
      if (job !== current) return;
      job.done = true;
      if (text) {
        format(text);
        let from = sourceOf(text, used).map((r) => r.line);
        if (!from.length) from = job.ranked.slice(0, 2).map((r) => r.line);
        show((used.kind === "explain" ? from : from.slice(0, 3)), true);
        const other = unsaidOf(job);
        note(`${other ? `The document doesn't use the word ${other}. ` : ""}Written by a small AI on this computer. It can be wrong, so check the marked lines.`);
      } else {
        const near = job.ranked.slice(0, 2).filter((r) => r.score >= 0.45).map((r) => r.line);
        format(near.length ? "The AI found no clear answer." : doc.none);
        show(near, false);
        const other = unsaidOf(job);
        note(`${other ? `The document doesn't use the word ${other}. ` : ""}${near.length ? "These lines come closest:" : "Try asking with other words."}`);
      }
    } catch (error) {
      if (job !== current) return;
      job.done = true;
      drop();
      Object.assign(ai, { phase: "stored", why: explain(error) });
      format("");
      note("The AI stopped. These lines fit your question best.", true);
      draw();
    }
  });
}

function draw() {
  const { phase, model, busy } = ai;
  $("state").textContent = busy ? `${busy} … ${Math.round(ai.progress * 100)}%` : ai.why || {
    checking: "Checking this browser …",
    absent: "Search works now. For written answers, download an AI once. It runs on this computer, so your questions stay here.",
    stored: "The AI is on this computer.",
    loading: `${ai.first ? "Downloading" : "Starting"} the AI … ${Math.round(ai.progress * 100)}%${ai.first ? `. ${ai.progress < 0.05 ? "The first part takes longest. " : ""}Keep this page open.` : ""}`,
    ready: "The AI runs on this computer. Your questions stay here.",
  }[phase];
  $("bar").hidden = !busy && phase !== "loading";
  $("bar").value = ai.progress;
  $("model").hidden = $("get").hidden = Boolean(busy) || (phase !== "absent" && !(phase === "stored" && ai.why));
  $("have").hidden = Boolean(busy) || phase !== "absent";
  $("remove").hidden = Boolean(busy) || !["stored", "ready"].includes(phase);
  $("get").textContent = phase === "stored" ? "Try again" : "Download";
  $("model").value = model.key;
}

for (const model of doc.models) make("option", $("model"), `${model.name}, ${model.gb}${model.key === "light" ? ", more mistakes" : ""}`).value = model.key;
$("model").onchange = () => { ai.model = doc.models.find((m) => m.key === $("model").value); draw(); };
$("form").onsubmit = (event) => { event.preventDefault(); ask($("question").value); };
$("get").onclick = () => load();
$("have").onclick = () => $("file").click();
$("file").onchange = () => { if ($("file").files[0]) bring($("file").files[0]); };
$("remove").onclick = () => remove();
for (const question of doc.ask) make("button", $("tries"), question, "link").onclick = () => ask(question);
$("opening").remove();
paper();
$("go").disabled = false;
draw();
check();
window.askable = { ask, rank, jobFor, answer, checked, sourceOf, like, ai }; // for the tests
