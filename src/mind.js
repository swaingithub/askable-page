// A small AI for search only: it turns a sentence into 384 numbers that say what it means.
// It is all-MiniLM-L6-v2 (Apache Licence 2.0), made smaller for this page: 4 bits for each
// weight and the 12,000 most common word parts. Nothing here needs a library.
const CORE = "AGFzbQEAAAABCQFgBX9/f39/AAIIAQFtAW0CAAEDAgEABwgBBHJvd3MAAAqZAgGWAgICfwR7A0D9DAAAAAAAAAAAAAAAAAAAAAAhB/0MAAAAAAAAAAAAAAAAAAAAACEI/QwAAAAAAAAAAAAAAAAAAAAAIQn9DAAAAAAAAAAAAAAAAAAAAAAhCiABIQUgASAEQQRsaiEGA0AgByAA/QACACAF/QACAP3mAf3kASEHIAggAP0AAhAgBf0AAhD95gH95AEhCCAJIAD9AAIgIAX9AAIg/eYB/eQBIQkgCiAA/QACMCAF/QACMP3mAf3kASEKIABBwABqIQAgBUHAAGoiBSAGSQ0ACyACIAcgCP3kASAJIAr95AH95AEhByAH/R8AIAf9HwGSIAf9HwIgB/0fA5KSOAIAIAJBBGohAiADQQFrIgMNAAsL"; // many dot products, see tools/kernel.py

function makeMind(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headEnd = 4 + view.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, headEnd)));
  const H = 384, HEADS = 12, EACH = H / HEADS, GROUP = 64, LONGEST = head.places;
  const half = (at) => { // a number of 16 bits
    const n = view.getUint16(headEnd + at, true), up = (n >> 10) & 31, rest = n & 1023;
    return (n >> 15 ? -1 : 1) * (up ? 2 ** (up - 15) * (1 + rest / 1024) : 2 ** -24 * rest);
  };
  const part = (name, kind) => head.parts.find((p) => p.name === name && p.kind === kind);

  // ---- Memory for the core: the weights first, then room to work ----
  const total = head.parts.filter((p) => p.kind === "q4" && p.name !== "words").reduce((sum, p) => sum + p.shape[0] * p.shape[1], 0);
  const ROOM = 2 * 4 * H * 4;
  const memory = new WebAssembly.Memory({ initial: Math.ceil((total * 4 + ROOM) / 65536) });
  const floats = new Float32Array(memory.buffer);
  let rows;
  try {
    const core = Uint8Array.from(atob(CORE), (c) => c.charCodeAt(0));
    rows = new WebAssembly.Instance(new WebAssembly.Module(core), { m: { m: memory } }).exports.rows;
  } catch { // an old browser: the same, slower
    rows = (w, x, y, count, cols) => {
      w /= 4; x /= 4; y /= 4;
      for (let r = 0; r < count; r++, w += cols) {
        let sum = 0;
        for (let i = 0; i < cols; i++) sum += floats[w + i] * floats[x + i];
        floats[y + r] = sum;
      }
    };
  }
  function open(p, from, count, put) { // 4 bits each, with one scale for every 64
    const scale = part(p.name, "scale").at, at = headEnd + p.at;
    for (let i = 0; i < count; i += GROUP) {
      const by = half(scale + ((from + i) / GROUP) * 2);
      for (let k = 0; k < GROUP; k += 2) {
        const two = bytes[at + (from + i + k) / 2];
        put(i + k, ((two & 15) - 8) * by);
        put(i + k + 1, ((two >> 4) - 8) * by);
      }
    }
  }
  let free = 0;
  const weight = {}, list = {};
  for (const p of head.parts) {
    if (p.kind === "f16") list[p.name] = Float32Array.from({ length: p.shape.reduce((a, b) => a * b) }, (_x, i) => half(p.at + 2 * i));
    if (p.kind !== "q4" || p.name === "words") continue;
    const start = free;
    open(p, 0, p.shape[0] * p.shape[1], (i, value) => { floats[start + i] = value; });
    weight[p.name] = { at: start * 4, rows: p.shape[0], cols: p.shape[1] };
    free += p.shape[0] * p.shape[1];
  }
  const inPlace = total, outPlace = total + 4 * H; // the longest row has 4 * H numbers

  // ---- Text to word parts, as BERT does it ----
  const place = new Map(head.vocab.split("\n").map((word, i) => [word, i]));
  const NONE = place.get("[UNK]"), START = place.get("[CLS]"), STOP_AT = place.get("[SEP]");
  function parts(text) {
    const plain = text.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
      .replace(/[\p{P}$+<=>^`|~]|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu, " $& ");
    const ids = [START];
    for (const word of plain.split(/\s+/)) {
      if (!word) continue;
      const found = [];
      for (let from = 0; from < word.length;) {
        let to = word.length, id;
        while (to > from && (id = place.get((from ? "##" : "") + word.slice(from, to))) === undefined) to -= 1;
        if (to === from) { found.length = 0; found.push(NONE); break; }
        found.push(id);
        from = to;
      }
      ids.push(...(word.length > 100 ? [NONE] : found));
      if (ids.length >= LONGEST) break;
    }
    return [...ids.slice(0, LONGEST - 1), STOP_AT];
  }

  // ---- The model ----
  function level(x, name) {
    const w = list[`${name}.weight`], b = list[`${name}.bias`];
    let mean = 0, spread = 0;
    for (let i = 0; i < H; i++) mean += x[i];
    mean /= H;
    for (let i = 0; i < H; i++) spread += (x[i] - mean) ** 2;
    spread = 1 / Math.sqrt(spread / H + 1e-12);
    for (let i = 0; i < H; i++) x[i] = (x[i] - mean) * spread * w[i] + b[i];
  }
  function dense(name, x, y) {
    const w = weight[`${name}.weight`], b = list[`${name}.bias`];
    floats.set(x, inPlace);
    rows(w.at, inPlace * 4, outPlace * 4, w.rows, w.cols);
    for (let i = 0; i < w.rows; i++) y[i] = floats[outPlace + i] + b[i];
  }
  function curve(x) { // GELU
    const a = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * a);
    const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
    return x * 0.5 * (1 + (x < 0 ? -e : e));
  }
  const words = part("words", "q4");

  return function think(text) {
    const ids = parts(text), L = ids.length;
    const row = () => Array.from({ length: L }, () => new Float32Array(H));
    const x = row(), q = row(), k = row(), v = row(), mixed = new Float32Array(H), out = new Float32Array(H), inner = new Float32Array(4 * H);
    ids.forEach((id, n) => {
      open(words, id * H, H, (i, value) => { x[n][i] = value + list.places[n * H + i]; });
      level(x[n], "e.LayerNorm");
    });
    for (let l = 0; l < 6; l++) {
      for (let n = 0; n < L; n++) {
        dense(`${l}.attention.self.query`, x[n], q[n]);
        dense(`${l}.attention.self.key`, x[n], k[n]);
        dense(`${l}.attention.self.value`, x[n], v[n]);
      }
      for (let n = 0; n < L; n++) {
        mixed.fill(0);
        for (let h = 0; h < H; h += EACH) {
          const look = new Float32Array(L);
          let top = -Infinity, sum = 0;
          for (let m = 0; m < L; m++) {
            let s = 0;
            for (let i = h; i < h + EACH; i++) s += q[n][i] * k[m][i];
            top = Math.max(top, look[m] = s / Math.sqrt(EACH));
          }
          for (let m = 0; m < L; m++) sum += look[m] = Math.exp(look[m] - top);
          for (let m = 0; m < L; m++) for (let i = h, by = look[m] / sum; i < h + EACH; i++) mixed[i] += by * v[m][i];
        }
        dense(`${l}.attention.output.dense`, mixed, out);
        for (let i = 0; i < H; i++) out[i] += x[n][i];
        level(out, `${l}.attention.output.LayerNorm`);
        dense(`${l}.intermediate.dense`, out, inner);
        for (let i = 0; i < 4 * H; i++) inner[i] = curve(inner[i]);
        dense(`${l}.output.dense`, inner, mixed);
        for (let i = 0; i < H; i++) mixed[i] += out[i];
        level(mixed, `${l}.output.LayerNorm`);
        q[n].set(mixed); // the questions of this word are done, so its place is free
      }
      for (let n = 0; n < L; n++) x[n].set(q[n]);
    }
    const mean = new Float32Array(H);
    for (const one of x) for (let i = 0; i < H; i++) mean[i] += one[i];
    const length = Math.hypot(...mean) || 1;
    return mean.map((value) => value / length);
  };
}
