// A document that answers questions. Everything happens in this page: the search
// and the AI (once the reader has downloaded it) runs on this computer.
const $ = (id) => document.getElementById(id);
const doc = JSON.parse($("data").textContent);
const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// The search is in search.js, which stands above this in the finished page.
const table = new Int8Array(bytesOf($("vectors").textContent).buffer);
const minds = Int8Array.from(bytesOf($("minds").textContent)); // what each line means
let mind = null; // the small search AI: a moment after the page opens
const { rank, lacks, english, words, spelled, meaning, dot, like, rare, having, lines, titles, everyWord, ASKING } = makeSearch(doc, table, minds, (question) => mind?.(question));
const LOOK = { floor: 0.85, least: 120, most: 900 }; // the lines that the AI gets first
const FITS = 2.6; // from this score on, a line answers even when it uses other words
const FOREIGN = lines.slice(0, 200).filter((line) => english(line.t)).length > Math.min(200, lines.length) / 2;
const DOUBT = 2.4, TIE = 0.15; // a weak best line, with the next one right behind it: show both
const SURE = 2.2; // below this score, the document may not answer the question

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

// Words that name the document as a whole: "company policy" in one called "Company policies".
const WHOLE = new Set(words(`${doc.title} ${doc.file.replace(/\.\w+$/, "")} ${doc.sections.length < 4 ? doc.sections.join(" ") : ""}
  document agreement contract policy policies rule text page file report guide manual book handbook content contents topic section chapter`));

// "Company policy", alone at the top: that is a name and no answer.
const isTitle = (line) => line.words.length < 6 && !/[.!?:;।。؟]$/.test(line.t);

function kindOf(question) {
  const about = words(question).filter((w) => !ASKING.has(w));
  if ((about.length || /\b(rules|policies|topics|contents)\b/i.test(question)) && about.every((w) => WHOLE.has(w)) && !/\b(when|where|who|how (much|many|long|often)|can|may|must)\b/i.test(question)) return "summary";
  if (/\b(summar\w+|overview)\b|what('s| is) (this|the) (document|agreement|text|page|file)( about)?\W*$/i.test(question)) return "summary";
  return /\b(explain|describe|tell me (more )?about|in detail|rules|policies|types|kinds|all the)\b/i.test(question) ? "explain" : "short";
}

// "comapny" is "company": a word nobody knows becomes one of the document that differs in one
// letter, or in two that changed places.
function repair(question) {
  return question.replace(/\p{L}{4,}/gu, (typed) => {
    const w = typed.toLowerCase().replace(/(.)\1\1+/gu, "$1$1"); // no word has three equal letters
    if (w.length < typed.length) return repair(w);
    if (having.has(words(w)[0]) || WHOLE.has(words(w)[0]) || isWord(w) || !words(w).length) return typed;
    return [...everyWord, ...titleWords].find((x) => x.length > 3 && near(w, x))
      || (typed === w && w.length > 4 && doc.words.find((x) => x.length > 3 && slip(w, x))) || typed;
  });
}
const knownWords = new Set(doc.words);
// "protects" is right when "protect" is a word.
const isWord = (w) => [w, w.replace(/(e?s|e?d|ing|ly|er|or|ion)$/, ""), w.replace(/(s|d|ing|ion)$/, "e"), w.replace(/s$/, "")]
  .some((x) => x.length > 3 && knownWords.has(x));
const titleWords = spelled(`${doc.title} ${doc.sections.join(" ")}`);
// Only "adress" and "addresss" for "address": other words that nobody knows may be names.
const single = (x) => x.replace(/(.)\1+/gu, "$1");
const slip = (a, b) => a[0] === b[0] && Math.abs(a.length - b.length) < 2 && single(a) === single(b);
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const rest = (x, n) => x.slice(i + n);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2));
}

// "And the owner?", "How often?", "When do I get it back?" only make sense after another question.
function follows(question) {
  const q = question.trim().toLowerCase();
  if (/^(and|or|but|also|then|so)\b|^(what|how) about\b/.test(q)) return true;
  const about = words(q).filter((w) => !ASKING.has(w) && !/^(it|that|this|they|them|those|these)$/.test(w));
  return !about.length || (about.length < 4
    // "this rental" names what it means, "is this allowed?" doesn't.
    && (/\b(it|its|they|them|their)\b/.test(q) || /\b(that|this|those|these)\b(?=\W*$| (is|are|was|too|mean|cost|happen|work|include|allowed|possible|also)\b)/.test(q)));
}

// Both questions count, the new one more. What comes next is often close to the last answer,
// but is seldom the same line again.
const BEFORE = { weight: 0.3, close: 0.8, reach: 8, same: 0.5 };
function rankAfter(question, before) {
  const old = new Map(rank(before.text).map((r) => [r.line, r.score])), last = before.line;
  return rank(question).map(({ line, score }) => ({ line, score: score + BEFORE.weight * old.get(line)
    + BEFORE.close * Math.max(0, 1 - Math.abs(line.n - last.n) / BEFORE.reach) - (line === last ? BEFORE.same : 0) }))
    .sort((a, b) => b.score - a.score);
}

function jobFor(question, again = false, before = null) {
  question = repair(question);
  if (before && !(follows(question) && kindOf(question) !== "summary")) before = null;
  const ranked = before ? rankAfter(question, before) : rank(question);
  let kind = again ? "again" : kindOf(question), chosen;
  if (kind === "summary") chosen = overview(5_000);
  else if (kind === "explain") { // the whole section that fits best
    const total = new Map();
    for (const { line, score } of ranked.slice(0, 6)) total.set(line.s, (total.get(line.s) || 0) + score);
    const [best] = [...total].sort((a, b) => b[1] - a[1])[0];
    chosen = lines.filter((line) => line.s === best);
    // In a list of rules a section says little: take the rules that fit.
    if (doc.sections.length < 4 || chosen.length > 14) {
      const some = ranked.filter((r) => r.score >= 0.55 * ranked[0].score && !isTitle(r.line)).slice(0, 6).map((r) => r.line);
      chosen = some.sort((x, y) => x.n - y.n);
    }
    if (chosen.reduce((sum, line) => sum + line.t.length, 0) > 3_600) chosen = choose(ranked.filter((r) => r.line.s === best), { floor: 0, least: 0, most: 3_600 });
  } else if (again === "best") chosen = choose(ranked.slice(0, 2), { floor: 0.5, least: 0, most: 1_000 });
  else chosen = choose(ranked, again ? { floor: 0, least: 0, most: 4_000 } : LOOK);

  let context = "", section = -1;
  for (const line of chosen) {
    if (line.s !== section) context += `${context ? "\n\n" : ""}[Page ${line.p}]${line.title ? `\nSection: ${line.title}` : ""}`;
    context += `\n${line.t}`;
    section = line.s;
  }
  const gone = kind === "short" || again ? missing(question, chosen) : [];
  const other = kind === "short" && ranked[0].score >= FITS; // "synthetics" for "laundry"
  const note = gone.length && !again && !other
    ? `\nThe CONTEXT never mentions: ${gone.join(", ")}. Answer only if it clearly says the same in other words.` : "";
  const full = before ? `${before.text} ${question}` : question; // what it means by itself
  return { question, full, before, kind, again, chosen, ranked, gone, messages: [
    { role: "system", content: doc.prompts[other ? "again" : kind] },
    { role: "user", content: `CONTEXT:\n${context}\n\nQUESTION: ${question}${before ? `\n(It follows the question "${before.text}")` : ""}${note}` },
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
  text = text.replace(/,? (as|which is) (stated|mentioned|described|specified|written|noted) (in|by) [^.\n]*/gi, "");
  if (!text || NOT_THERE.test(text)) return "";
  if (/\b(implies|implying|suggests|presumably|probably)\b/i.test(text) && !/\b(implies|suggests|probably)\b/i.test(job.chosen.map((line) => line.t).join(" "))) return ""; // a guess
  const source = job.chosen.map((line) => `${line.title} ${line.t}`).join(" ");
  const has = new Set(words(source)), asked = new Set(words(job.full));
  const real = numbers(`${source} ${job.full}`);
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
  const figures = [...numbers(text)].some((n) => !numbers(job.full).has(n));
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
  const said = words(text), [source] = sourceOf(text, job), top = job.ranked[0].score;
  if (source && top >= SURE && job.ranked.slice(0, 3).some((r) => r.line === source.line && r.score >= 0.9 * top)) return true;
  if (telling.length && !telling.some((w) => said.includes(w) || source?.line.words.includes(w))) return false;
  // "Internet" is nowhere in the document, so an answer about water needs a reason:
  // the line fits best of all, or has a word that means about the same.
  const others = unsaid(job.question);
  if (!others.length || !source || source.line === job.ranked[0].line) return true;
  const both = new Set([...said, ...source.line.words]);
  return others.some((w) => source.line.spelled.some((x) => like(w, x) >= 0.33))
    || new Set(words(job.full).filter((w) => !ASKING.has(w) && both.has(w) && having.has(w))).size >= 2;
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

// "Not enough space" is often not the disk: a private window gets only a little of it.
const FULL = "The browser has no room for the model. If this is a private window, open this page in a normal one. Otherwise free some space on this computer.";

function explain(error) {
  console.warn("AI:", error);
  const text = String(error?.message || error);
  if (/quota|space/i.test(text)) return FULL;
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
  const sure = words(job.full).some((w) => having.has(w) && !ASKING.has(w));
  for (const again of sure ? ["best", "all"] : ["all"]) {
    const next = jobFor(job.question, again, job.before);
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

const LABEL = /^(\p{Lu}[^:.]{2,32}):\s+(?=\S)/u; // "Laptops: the company ..."

function paper() { // the document, set so that people can find their way in it
  const box = $("document"), pages = lines.at(-1).p, heads = [];
  $("name").textContent = doc.title;
  $("pages").textContent = `${doc.file}, ${pages} ${pages === 1 ? "page" : "pages"}, read on ${doc.made}`;
  $("open").hidden = !$("original").textContent.trim();
  $("open").onclick = () => {
    const [kind, body] = $("original").textContent.split("|");
    window.open(URL.createObjectURL(new Blob([bytesOf(body)], { type: kind })), "_blank");
  };
  // A list of rules gets a row for each rule, other documents one for each section.
  const rules = lines.filter((line) => LABEL.test(line.t)).length >= Math.max(5, lines.length / 4);
  let section = -1, block = null, page = 1, side, row;
  const entry = (name) => {
    side = make("div", box, "", name);
    const left = make("div", side);
    row = null;
    block = null;
    return [left, make("div", side)];
  };
  let left, right;
  for (const line of lines) {
    if (line.p !== page) { make("p", box, `Page ${line.p}`, "page"); page = line.p; }
    if (line.s !== section) {
      section = line.s;
      if (line.title) {
        const [, number = "", name = line.title] = line.title.match(/^(\d+(?:\.\d+)*)[.)]?\s+(.+)/) || [];
        [left, right] = entry("entry");
        if (number) make("div", left, number, "no");
        const head = make("h2", right, name);
        if (!rules) heads.push([line.title, head]);
      } else if (!rules) [left, right] = entry("entry");
    }
    let text = line.t;
    if (rules) {
      const label = text.match(LABEL);
      if (label) text = text.slice(label[0].length).replace(/^./u, (c) => c.toUpperCase());
      [left, right] = entry("entry rule");
      const head = make("h2", left, label?.[1] || "");
      if (label) heads.push([label[1], head]);
    }
    if (!row || line.b !== block) { row = make("p", right); block = line.b; }
    make("span", row, text).id = `line-${line.n}`;
    row.append(" ");
  }
  box.querySelectorAll(".entry").forEach((one) => { if (!one.innerText.trim()) one.remove(); });
  if (heads.length < 3) return;
  $("contents").hidden = false;
  for (const [name, head] of heads.filter(([, head]) => head.isConnected)) {
    make("button", $("contents"), name).onclick = () => head.scrollIntoView({ block: "start" });
  }
}

// What a document is about, for a question about all of it: its sections, or in a list of
// rules the words before each colon ("Laptops: the company ...").
function subjects() {
  const heads = doc.sections.map((name, s) => [name, lines.find((line) => line.s === s)]).filter(([name, line]) => name && line);
  if (heads.length > 3) return heads.slice(0, 30);
  return lines.map((line) => [line.t.match(/^(\p{Lu}[^:.]{2,32}):\s/u)?.[1], line]).filter(([name]) => name).slice(0, 30);
}

function covers() {
  const list = subjects();
  $("covers").replaceChildren();
  for (const [name, line] of list) {
    make("button", $("covers"), name).onclick = () => {
      show([line], true);
      $("from").hidden = $("found").hidden = false;
      $(`line-${line.n}`).scrollIntoView({ block: "center" });
    };
  }
  $("topics").hidden = !list.length;
}

function show(list, scroll, open = 1) { // marks the lines in the document, the best one strongest
  document.querySelectorAll(".at,.best").forEach((old) => { old.className = ""; });
  $("found").replaceChildren();
  $("others").replaceChildren();
  $("from").hidden = !list.length;
  $("also").hidden = list.length <= open;
  $("sheet").classList.toggle("many", open > 1 && list.length > 1);
  $("also").open = false;
  $("count").textContent = list.length === 2 ? "1 more line about this" : `${Math.min(list.length, 3) - 1} more lines about this`;
  list.forEach((line, i) => {
    const there = $(`line-${line.n}`);
    there.className = i < open ? "best" : "at";
    if (i >= Math.max(3, open)) return;
    const button = make("button", make("li", $(i < open ? "found" : "others")));
    make("q", button, line.t);
    make("small", button, line.title ? `${line.title} (page ${line.p})` : `Page ${line.p}`);
    button.onclick = () => {
      document.querySelectorAll(".best").forEach((old) => { old.className = "at"; });
      there.className = "best";
      there.scrollIntoView({ block: "center" });
    };
  });
  if (list.length > Math.max(3, open)) make("li", $("others"), `${list.length - 3} more ${list.length === 4 ? "line is" : "lines are"} marked in the document.`, "rest");
  shown = list;
  const wide = matchMedia("(min-width:901px)").matches;
  if (scroll && list.length && wide) $(`line-${list[0].n}`).scrollIntoView({ block: "center" });
}

// What the AI thinks to itself comes first, between two marks. Nobody needs to see that.
const spoken = (text) => text.replace(/^\s*<think>[\s\S]*?(<\/think>\s*|$)/, "").replace(/^\s*<[a-z/]*$/i, "");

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
let shown = [];
const asked = []; // in this visit, the newest first; it is saved nowhere
const after = new Map(); // which question each follow-up came after, for asking it again

// The best line, and up to two more: those beside it in the same section first, others only if
// they fit almost as well.
function related(ranked) {
  const [{ line: best, score: top }] = ranked, same = (r) => r.line.s === best.s && doc.sections.length > 1;
  const more = ranked.slice(1, 4).filter((r) => r.score >= (same(r) ? 0.75 : 0.85) * top);
  return [best, ...more.sort((a, b) => same(b) - same(a) || b.score - a.score).slice(0, 2).map((r) => r.line)];
}

function questions() { // what else could be asked: earlier questions, then the suggested ones
  const list = [...new Set([...asked, ...doc.ask])].filter((one) => one !== asked[0]).slice(0, 4);
  $("tries").replaceChildren();
  for (const one of list) make("button", $("tries"), one).onclick = () => ask(one, after.get(one) || null);
  $("tries").hidden = !list.length;
}

// ``before`` is the question that this one may follow: the last one, if nothing else is said.
function ask(question, before) {
  question = question.trim();
  if (before === undefined && current && shown.length) before = { text: current.full.slice(-300), line: shown[0] };
  if (!/[\p{L}\p{N}]/u.test(question)) return $("question").focus(); // empty, or only signs
  $("question").value = question;
  if (matchMedia("(min-width:901px)").matches) $("question").select(); // so the next one replaces it
  if (current && !current.done) { current.done = true; ai.engine?.interruptGenerate(); }
  current = jobFor(question, false, before);
  after.set(question, current.before);
  if (asked.includes(question)) asked.splice(asked.indexOf(question), 1);
  asked.unshift(question);
  questions();
  $("result").hidden = false;
  $("stage").classList.add("answered");
  $("stage").scrollTop = 0;
  $("said").hidden = true;
  $("asked").textContent = question;
  $("link").textContent = "Copy a link to this question";
  const { kind, ranked, chosen } = current;
  // Not sure of one line: then the three best stand side by side, and the reader decides.
  const open = kind === "short" && !lacks(current.question) && ranked[0].score < DOUBT
    && ranked.length > 1 && ranked[0].score - ranked[1].score < TIE;
  const best = kind === "explain" ? chosen : kind === "summary" || (FOREIGN && !english(current.question)) ? []
    : open ? ranked.slice(0, 3).filter((r) => r.score >= 0.6 * ranked[0].score).map((r) => r.line) : related(ranked);
  $("from").textContent = open && best.length > 1 ? "One of these lines may help" : "From the document";
  show(best, true, kind === "explain" ? 6 : open ? 3 : 1);
  $("context").hidden = !current.before;
  $("last").textContent = current.before?.text || "";
  $("topics").hidden = true;
  if (kind === "summary") covers();
  $("hint").textContent = hint(current, best.length);
  if (ai.phase === "ready") write(current);
  if (ai.phase === "stored") load();
}

const unsaidOf = (job) => unsaid(job.question).slice(0, 3).map((word) => `"${word}"`).join(" or ");

function hint({ kind, ranked, question }, count, looked = false) { // how sure the search is
  if (kind === "summary") return subjects().length ? "" : "Ask about one thing in the document.";
  if (!english(question) && FOREIGN) return "This document is in another language than your question. Please ask in its language.";
  const gone = lacks(question);
  if (gone) return `I see no ${gone} in this document.${count ? " This comes closest." : ""}`;
  const other = unsaidOf({ question });
  // When the AI found nothing either and a word is missing, a good score can be wrong.
  if (kind === "explain" || (ranked[0].score >= SURE && !(looked && other))) return "";
  return `${looked ? "I found no clear answer. " : ""}${other ? `The document doesn't use the word ${other}.` : ""}${
    count === 1 ? " This line comes closest." : ""}`.trim();
}

function write(job) {
  format("");
  note("Writing …");
  $("said").hidden = false;
  queue = queue.then(async () => {
    if (job !== current || job.done) return;
    try {
      const { text, job: used } = await answer(job, (now) => { if (job === current) format(spoken(now)); });
      if (job !== current) return;
      job.done = true;
      if (text) {
        format(text);
        const from = sourceOf(text, used).map((r) => r.line);
        // The line it comes from is always among those that are shown.
        if (from.length && job.kind === "short" && (!shown.includes(from[0]) || $("sheet").classList.contains("many"))) {
          show([from[0], ...shown.filter((line) => line !== from[0])].slice(0, 3), true); // the AI has decided
          $("from").textContent = "From the document";
        }
        else if (from.length && job.kind === "short" && doc.sections.length > 1) { // the AI agrees with the best line
          const near = shown.filter((line) => line.s === from[0].s);
          if (near.length < shown.length && near[0] === from[0]) show(near, false);
        }
        if (job.kind === "short" && job.ranked[0].score < SURE) $("hint").textContent = "";
        note("Written by AI. If in doubt, the yellow line counts.");
      } else { // the lines have to speak for themselves
        $("said").hidden = true;
        $("hint").textContent = job.kind === "summary" ? hint(job, 0) : hint(job, shown.length, true);
      }
    } catch (error) {
      if (job !== current) return;
      job.done = true;
      drop();
      Object.assign(ai, { phase: "stored", why: explain(error) });
      format("");
      note("The AI stopped. The marked lines still fit your question.", true);
      draw();
    }
  });
}

function draw() {
  const { phase, model, busy } = ai;
  $("state").textContent = busy ? `${busy} … ${Math.round(ai.progress * 100)}%` : ai.why || {
    checking: "Checking this browser …",
    absent: "Want answers in full sentences? Download an AI once. It runs on this computer, so your questions stay here.",
    stored: "The AI is on this computer.",
    loading: `${ai.first ? "Downloading" : "Starting"} the AI … ${Math.round(ai.progress * 100)}%${ai.first ? `. ${ai.progress < 0.05 ? "The first part takes longest. " : ""}Keep this page open.` : ""}`,
    ready: "The AI runs on this computer, so your questions stay here.",
  }[phase];
  $("bar").hidden = !busy && phase !== "loading";
  $("bar").value = ai.progress;
  $("model").hidden = $("get").hidden = Boolean(busy) || (phase !== "absent" && !(phase === "stored" && ai.why));
  $("have").hidden = Boolean(busy) || phase !== "absent";
  $("remove").hidden = Boolean(busy) || !["stored", "ready"].includes(phase);
  $("get").textContent = phase === "stored" ? "Try again" : "Download";
  $("model").value = model.key;
  $("ai").className = phase === "ready" ? "ai ready" : "ai";
}

for (const model of doc.models) make("option", $("model"), `${model.name}, ${model.gb}${model.key === "light" ? ", more mistakes" : ""}`).value = model.key;
$("model").onchange = () => { ai.model = doc.models.find((m) => m.key === $("model").value); draw(); };
$("alone").onclick = () => ask($("asked").textContent, null);
$("form").onsubmit = (event) => { event.preventDefault(); ask($("question").value); };
$("get").onclick = () => load();
$("have").onclick = () => $("file").click();
$("file").onchange = () => { if ($("file").files[0]) bring($("file").files[0]); };
$("remove").onclick = () => remove();
const themed = () => $("theme").setAttribute("aria-label", document.documentElement.dataset.theme === "dark" ? "Switch to light" : "Switch to dark");
$("theme").onclick = () => {
  const root = document.documentElement, theme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = root.style.colorScheme = theme;
  try { localStorage.setItem("askable-theme", theme); } catch { /* storage is off */ }
  themed();
};
themed();
questions();
paper();
try {
  mind = makeMind(new Uint8Array(await new Response(new Blob([bytesOf($("mind").textContent)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()));
} catch (error) { console.warn("The search uses words only:", error); }
$("go").disabled = false;
// A link can open the page with a question: page.html#ask=... The part after "#" is never sent.
const linked = () => { try { return decodeURIComponent(location.hash.match(/^#ask=(.+)/)?.[1] || "").slice(0, 400); } catch { return ""; } };
$("link").hidden = !location.protocol.startsWith("http") || !navigator.clipboard;
$("link").onclick = async () => {
  await navigator.clipboard.writeText(`${location.href.split("#")[0]}#ask=${encodeURIComponent(current.full)}`);
  $("link").textContent = "Link copied";
};
if (linked()) ask(linked());
window.onhashchange = () => { if (linked()) ask(linked()); };
draw();
check();
window.askable = { follows, rankAfter, related, LOOK, say, ask, rank, jobFor, answer, checked, sourceOf, like, ai }; // for the tests
