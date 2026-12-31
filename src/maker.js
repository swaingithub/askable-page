// Makes a page that answers questions from a document, all in this browser.
const $ = (id) => document.getElementById(id);
const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const unzip = (id) => new Response(new Blob([bytesOf($(id).textContent)]).stream().pipeThrough(new DecompressionStream("gzip")));
const shared = JSON.parse($("shared").textContent);
const problem = (plain) => Object.assign(new Error(plain), { plain });

// ---- Reading ------------------------------------------------------------------
let pdfjs;
async function reader() {
  const program = async (id) => import(URL.createObjectURL(new Blob([await unzip(id).text()], { type: "text/javascript" })));
  globalThis.pdfjsWorker ??= await program("pdfworker"); // a page opened from a file can't start it as a worker
  return (pdfjs ??= await program("pdf"));
}

// Each page as rows of text. "big" rows are larger than the rest: headings.
async function readPdf(file) {
  const task = (await reader()).getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, useWasm: false, stopAtErrors: false, isEvalSupported: false });
  try {
    const book = await task.promise, pages = [], heights = new Map();
    for (let number = 1; number <= book.numPages; number++) {
      const sheet = await book.getPage(number), rows = [{ t: "", high: 0 }];
      for (const item of (await sheet.getTextContent()).items) {
        const row = rows.at(-1), high = Math.round((item.height || 0) * 2) / 2;
        row.t += item.str || "";
        if ((item.str || "").trim()) {
          row.high = Math.max(row.high, high);
          heights.set(high, (heights.get(high) || 0) + item.str.length);
        }
        if (item.hasEOL) rows.push({ t: "", high: 0 });
      }
      pages.push(rows);
      sheet.cleanup();
      tell(`Reading page ${number} of ${book.numPages} …`, number / book.numPages);
      if (number % 10 === 0) await new Promise((go) => setTimeout(go)); // let the page breathe
    }
    const usual = [...heights].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
    return pages.map((rows) => rows.map(({ t, high }) => ({ t, big: high >= 1.15 * usual })));
  } catch (error) {
    if (error?.name === "PasswordException") throw problem("This PDF is locked with a password. Save a copy without the password, then use that.");
    if (error?.name === "InvalidPDFException") throw problem("This file isn't a PDF that can be read. It may be damaged.");
    throw error;
  } finally { task.destroy(); }
}

const HEADING = /^(#{1,4}\s+\S.*|\d{1,2}(\.\d{1,2})*[.)]?\s+[A-Z][^.!?:;,]{2,60})$/;
const PAGE_NUMBER = /^[-\s]*(page\s*)?\d+(\s*(of|\/)\s*\d+)?[-\s]*$/i;
const plain = (row) => row.replace(/[^\p{L}\p{M}]+/gu, " ").trim().toLowerCase();

// The same as lines_of in make.py, and headings by their size.
function linesOf(pages) {
  const sections = [""], lines = [];
  let paragraph = 0, open = "", pageOf = 1, title = "";
  const close = () => {
    for (const sentence of open.trim().split(/(?<=[.!?।])\s+(?=\S)/)) {
      if (sentence.trim()) lines.push({ t: sentence.trim(), s: sections.length - 1, p: pageOf, b: paragraph });
    }
    paragraph += 1;
    open = "";
  };
  const count = new Map();
  for (const rows of pages) for (const row of new Set(rows.filter((r) => r.t.length < 120).map((r) => plain(r.t)))) count.set(row, (count.get(row) || 0) + 1);
  const often = (row) => plain(row) && count.get(plain(row)) >= Math.max(3, pages.length / 3);
  pages.forEach((all, i) => {
    const rows = all.map((r) => ({ t: r.t.trim(), big: r.big })).filter((r) => !often(r.t) && !PAGE_NUMBER.test(r.t));
    const widest = Math.max(0, ...rows.map((r) => r.t.length)), first = rows.find((r) => r.t)?.t || "";
    if (!(open && !/[.!?:]$/.test(open) && /^\p{Ll}/u.test(first))) { close(); pageOf = i + 1; }
    for (const [place, { t: row, big }] of rows.entries()) {
      const after = rows[place + 1]?.t || "";
      if (title && !(big && row)) { // the rows of a large heading belong together
        close();
        sections.push(title);
        title = "";
      }
      if (!row) close();
      else if (big && row.length <= 120 && /\p{L}/u.test(row)) { close(); title = `${title} ${row}`.trim(); }
      else if (after && row.length <= 60 && row.length < 0.6 * widest && /^\p{Lu}/u.test(row) && !/[.,;:!?]$/.test(row)
        && (!open || /[.!?:]$/.test(open)) && (/[.!?:]$/.test(after) || after.length > 1.5 * row.length) && !HEADING.test(row)) {
        close(); // "Child lock", above the sentences about it
        sections.push(row);
      } else if (open && open.length < 0.6 * widest && !/[.,;:!?]$/.test(open) && /^\p{Lu}/u.test(row) && !HEADING.test(row)) { close(); open = row; }
      else if (HEADING.test(row) && (!open || /[.!?:]$/.test(open))) { close(); sections.push(row.replace(/^#+\s+/, "")); }
      else {
        open = /[a-z]-$/.test(open) && /^\p{Ll}/u.test(row) ? open.slice(0, -1) + row : `${open} ${row}`.trim();
        if (/[.!?:]$/.test(row) && row.length < 0.8 * widest) close();
      }
    }
    if (!open) pageOf = i + 1;
  });
  close();
  return { sections, lines };
}

// ---- The words the page needs to know -------------------------------------------
const STOP = new Set(shared.stop), size = shared.size;
let table;
async function everyday() {
  return (table ??= { names: $("words").textContent.split(" "), numbers: new Int8Array(await unzip("vectors").arrayBuffer()) });
}
async function wordTable(text) {
  const { names, numbers } = await everyday();
  const rowOf = new Map(names.map((name, row) => [name, row]));
  const own = [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [])];
  const subjects = own.filter((w) => rowOf.has(w) && !STOP.has(w));
  const many = subjects.length > 400; // a long document: common words will do
  const rows = new Set(names.slice(0, many ? 12_000 : 4_000).keys());
  for (const word of own) if (rowOf.has(word)) rows.add(rowOf.get(word));
  if (!many) { // "trash" is rare, but it matters in a document that says "rubbish"
    const unit = (row) => {
      const part = Float32Array.from(numbers.subarray(row * size, (row + 1) * size)), length = Math.hypot(...part) || 1;
      return part.map((x) => x / length);
    };
    const wanted = subjects.map((w) => unit(rowOf.get(w)));
    for (let row = 4_000; row < names.length; row++) {
      if (row % 2_000 === 0) { tell("Learning the words …", row / names.length); await new Promise((go) => setTimeout(go)); }
      const it = unit(row);
      if (wanted.some((other) => { let sum = 0; for (let i = 0; i < size; i++) sum += it[i] * other[i]; return sum >= 0.4; })) rows.add(row);
    }
  }
  const kept = [...rows].sort((a, b) => a - b), vectors = new Int8Array(kept.length * size);
  kept.forEach((row, i) => vectors.set(numbers.subarray(row * size, (row + 1) * size), i * size));
  return { names: kept.map((row) => names[row]), vectors };
}

const base64 = (bytes) => new Promise((ok, fail) => {
  const reads = new FileReader();
  reads.onload = () => ok(reads.result.slice(reads.result.indexOf(",") + 1));
  reads.onerror = () => fail(reads.error);
  reads.readAsDataURL(new Blob([bytes]));
});

// ---- What each line means, found by the small search AI in the background ----------
const READ = `${makeMind}
let think;
self.onmessage = ({ data }) => {
  if (data.model) { think = makeMind(data.model); return; }
  self.postMessage({ first: data.first, minds: data.lines.map((line) => Int8Array.from(think(line), (x) => Math.max(-127, Math.min(127, Math.round(x * 400))))) });
};`;
let readers = [];
function learn({ sections, lines }) {
  readers.forEach((reader) => reader.terminate());
  const all = new Int8Array(lines.length * 384), texts = lines.map((line) => (sections[line.s] ? `${sections[line.s]}: ` : "") + line.t);
  const work = { done: 0, of: lines.length };
  work.result = (async () => {
    const model = new Uint8Array(await unzip("mind").arrayBuffer());
    const program = URL.createObjectURL(new Blob([`const CORE = ${JSON.stringify(CORE)};\n${READ}`], { type: "text/javascript" }));
    let next = 0;
    const mine = readers = Array.from({ length: Math.min(4, Math.ceil(lines.length / 16), Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, () => new Worker(program));
    await Promise.all(mine.map((reader) => new Promise((ok, fail) => {
      const more = () => {
        if (next >= texts.length) { reader.terminate(); return ok(); }
        reader.postMessage({ first: next, lines: texts.slice(next, next += 8) });
      };
      reader.onerror = (event) => fail(new Error(event.message || "the search AI stopped"));
      reader.onmessage = ({ data }) => {
        data.minds.forEach((one, i) => all.set(one, (data.first + i) * 384));
        work.done += data.minds.length;
        work.tell?.();
        more();
      };
      reader.postMessage({ model });
      more();
    })));
    return all;
  })();
  work.result.catch(() => {}); // it is looked at when the page is saved
  return work;
}

// ---- The page ---------------------------------------------------------------------
const safe = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let now = null, busy = false;

function tell(text, share = null, wrong = false) {
  $("state").textContent = text;
  $("state").className = wrong ? "wrong" : "";
  $("bar").hidden = share === null;
  if (share !== null) $("bar").value = share;
}

async function open(file) {
  if (busy || !file) return;
  busy = true;
  $("form").hidden = true;
  $("choose").disabled = true;
  try {
    const kind = file.name.toLowerCase().match(/\.(pdf|txt|md)$/)?.[1];
    if (!kind) throw problem("Only PDF, text and Markdown files work. In Word, choose Save as PDF first.");
    tell("Opening the document …", 0);
    const pages = kind === "pdf" ? await readPdf(file)
      : [(await file.text()).split(/\r?\n/).map((t) => ({ t, big: false }))];
    const { sections, lines } = linesOf(pages);
    const text = lines.map((line) => line.t).join(" ");
    if (text.length < (kind === "pdf" ? 20 : 1)) {
      throw problem(kind === "pdf" ? "This document has no text to read. It may be a scan, which is only pictures of pages." : "This file is empty.");
    }
    const letters = text.match(/\p{L}/gu) || [], latin = text.match(/\p{Script=Latin}/gu) || [];
    now = { file, kind, sections, lines, text, work: learn({ sections, lines }) };
    $("name").textContent = file.name;
    $("about").textContent = [`${pages.length.toLocaleString()} ${pages.length === 1 ? "page" : "pages"}`,
      `${lines.length.toLocaleString()} ${lines.length === 1 ? "sentence" : "sentences"}`,
      ...(sections.length > 1 ? [`${(sections.length - 1).toLocaleString()} ${sections.length === 2 ? "section" : "sections"}`] : [])].join(", ")
      + (latin.length < 0.8 * letters.length ? ". It works best with English, so check a few questions before you send it." : "");
    $("title").value = file.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
    document.querySelectorAll(".ask").forEach((box) => { box.value = ""; });
    $("original").checked = true;
    $("size").textContent = `Readers can open it. Adds ${(file.size * 4 / 3e6).toFixed(1)} MB.`;
    $("form").hidden = false;
    tell("");
    $("drop").hidden = true;
    $("title").focus();
  } catch (error) {
    console.warn(error);
    tell(error.plain || "This document could not be read. Try another one.", null, true);
  } finally {
    busy = false;
    $("choose").disabled = false;
    $("file").value = "";
  }
}

async function build() {
  const { file, kind, sections, lines, text, work } = now;
  work.tell = () => tell(`Learning the document … ${Math.round(100 * work.done / work.of)}%`, work.done / work.of);
  work.tell();
  const minds = await work.result;
  work.tell = null;
  const { names, vectors } = await wordTable([...sections, text].join(" "));
  const title = $("title").value.trim() || file.name;
  const data = { ...shared, title, file: file.name, sections, lines, words: names,
    made: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    ask: [...document.querySelectorAll(".ask")].map((box) => box.value.trim()).filter(Boolean) };
  const parts = {
    TITLE: safe(title), DATA: JSON.stringify(data).replaceAll("<", "\\u003c"), VECTORS: await base64(vectors),
    ORIGINAL: $("original").checked ? `${kind === "pdf" ? "application/pdf" : "text/plain;charset=utf-8"}|${await base64(await file.arrayBuffer())}` : "",
    MINDS: await base64(minds), MIND: $("mind").textContent, LIBRARY: $("library").textContent,
  };
  const page = new TextDecoder().decode(bytesOf($("page").textContent));
  return page.replace(/\{\{(TITLE|DATA|VECTORS|MINDS|MIND|ORIGINAL|LIBRARY)\}\}/g, (_all, name) => parts[name]);
}

async function save(event) {
  event.preventDefault();
  if (busy) return;
  busy = true;
  $("save").disabled = true;
  try {
    tell("Making the page …", 0);
    const page = new Blob([await build()], { type: "text/html" });
    const name = `${($("title").value.trim() || "document").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80)}.html`;
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(page), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    tell(`Saved "${name}" (${(page.size / 1e6).toFixed(1)} MB) in your Downloads folder. Open it in Chrome or Edge and try a question before you send it.`);
    $("state").scrollIntoView({ block: "nearest" });
  } catch (error) {
    console.warn(error);
    tell("The page could not be made. Reload this page and try again.", null, true);
  } finally {
    busy = false;
    $("save").disabled = false;
  }
}

$("choose").onclick = () => $("file").click();
$("file").onchange = () => open($("file").files[0]);
$("form").onsubmit = save;
$("other").onclick = () => { if (busy) return; now = null; $("form").hidden = true; $("drop").hidden = false; tell(""); $("choose").focus(); };
document.ondragover = (event) => { event.preventDefault(); $("drop").classList.add("over"); };
document.ondragleave = (event) => { if (!event.relatedTarget) $("drop").classList.remove("over"); };
document.ondrop = (event) => {
  event.preventDefault();
  $("drop").classList.remove("over");
  $("drop").hidden = false;
  open(event.dataTransfer.files[0]);
};
// The switch for light and dark, and the example beside the title.
const themed = () => $("theme").setAttribute("aria-label", document.documentElement.dataset.theme === "dark" ? "Switch to light" : "Switch to dark");
$("theme").onclick = () => {
  const root = document.documentElement, theme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = root.style.colorScheme = theme;
  try { localStorage.setItem("askable-theme", theme); } catch { /* storage is off */ }
  themed();
};
themed();
const demo = [...$("demo").children], marked = [...document.querySelectorAll(".sheet span")], answers = [2, 1, 0];
const point = (n) => {
  $("typed").textContent = demo[n].textContent;
  demo.forEach((button, i) => button.setAttribute("aria-pressed", i === n));
  marked.forEach((line, i) => line.classList.toggle("on", i === answers[n]));
};
demo.forEach((button, n) => { button.onclick = () => point(n); });
setTimeout(() => point(0), 500);
$("again").onclick = () => { scrollTo({ top: 0 }); if (!$("drop").hidden) $("choose").click(); };
$("choose").textContent = "Choose a file";
$("choose").disabled = false;
$("example").hidden = !location.protocol.startsWith("http"); // a saved copy has no example beside it
window.maker = { linesOf, work: () => now?.work }; // for the tests
