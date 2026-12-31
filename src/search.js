// The search: which lines of a document answer a question? No page and no AI is needed here.
// makeSearch(doc, table, minds, think) takes the document, the meaning of its words, what each
// line means as a whole, and the small AI that says the same about a question (see mind.js).
const WEIGHTS = { word: 1, title: 0.7, near: 0.33, mean: 0.5, kind: 0.25, from: 0.2, other: 0.65, heading: 0.1, asking: 0.15, mind: 4, thing: 1.2, name: 2 };

function makeSearch(doc, table, minds, think, W = WEIGHTS) {
  const STOP = new Set(doc.stop), ASKING = new Set(doc.asking), size = doc.size;
  const ODD = { knives: "knife", children: "child", kids: "child", kid: "child", feet: "foot", teeth: "tooth", men: "man", women: "woman", wives: "wife" };
  const stem = (w) => ODD[w] || (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y`
    : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  const split = (text) => text.toLowerCase().normalize("NFC").replace(/(\d),(?=\d{3}\b)/g, "$1").match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const words = (text) => split(text).filter((w) => !STOP.has(w)).map(stem);
  const spelled = (text) => [...new Set(split(text).filter((w) => !STOP.has(w)))];

  // ---- Meaning: the average of the words, or word by word ----
  const rowOf = new Map(doc.words.map((word, row) => [word, row]));
  const unit = (v) => { const length = Math.hypot(...v) || 1; return v.map((x) => x / length); };
  function dot(a, b) { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i] * b[i]; return sum; }
  function meaning(text) {
    const sum = new Float32Array(size);
    for (const part of split(text)) {
      const row = rowOf.get(part);
      if (row !== undefined) for (let i = 0; i < size; i++) sum[i] += table[row * size + i];
    }
    return unit(sum);
  }
  const vectorOf = new Map();
  const vector = (w) => { if (!vectorOf.has(w)) vectorOf.set(w, meaning(w)); return vectorOf.get(w); };
  const like = (a, b) => (a === b ? 1 : dot(vector(a), vector(b)));

  const lines = doc.lines.map((line, n) => ({ ...line, n, words: words(line.t), spelled: spelled(line.t),
    meaning: meaning(line.t), title: doc.sections[line.s],
    name: n < 3 && line.t.length < 90 && !/[.!?:;,।。؟]$/.test(line.t) }));
  const titles = doc.sections.map((name) => ({ words: words(name), spelled: spelled(name) }));
  const having = new Map();
  for (const line of lines) for (const w of new Set(line.words)) having.set(w, (having.get(w) || 0) + 1);
  const rare = (w) => Math.log(1 + (lines.length - (having.get(w) || 0) + 0.5) / ((having.get(w) || 0) + 0.5));
  const everyWord = [...new Set([...lines, ...titles].flatMap((part) => part.spelled))];

  // ---- What kind of answer a question wants, and whether a line has one ----
  const NUMBER = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|once|twice|double)\b/i;
  const TIME = /\d\s*(am|pm|o'clock|hours?|minutes?|seconds?|days?|weeks?|months?|years?)\b|\d:\d\d|\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december) \d|\b(daily|weekly|monthly|yearly|annually|midnight|noon|every|once|twice)\b|\b(before|after|within|until|from|by|when|as soon as)\b/i;
  const MONEY = /[$€£₹%]|\b(rupees?|euros?|dollars?|pounds?|usd|eur|inr|percent|free|nothing|costs?|fee|price|paid)\b/i;
  const RULE = /\b(may|can|cannot|must|not|no|only|never|allowed|forbidden|permitted|required|needs?|unless|except|excluded|included|nobody|void)\b/i;
  const PLACE = /\b(in|at|on|behind|under|next|near|into|to|floor|room|desk|office|building|hall)\b/i;
  // A document has an address without calling it one: "flat 4B, Rose Garden Road 12".
  const THINGS = [
    { name: "phone number", asked: /\b(phone|telephone|mobile|cell) ?(number|no\.?)?\b|\bcall (you|them|him|her)\b/i,
      is: (t) => /(?:\+|\b0|\()\d[\d ()/-]{6,}\d\b|\b\d{3,5}[ -]\d{3,5}[ -]?\d{2,5}\b|\b\d{10}\b/.test(t) },
    { name: "e-mail address", asked: /\be-?mails?\b/i, is: (t) => /[\w.+-]+@[\w-]+\.\w/.test(t) },
    { name: "address", asked: /\baddress(es)?\b|\blocat(ed|ion)\b|\b(where is|which) (the |my |your |this )?(flat|house|home|office|building|property|company|shop|hotel|school|apartment|room)\b/i,
      is: (t) => /\d/.test(t) && /\b\p{Lu}[\p{L}.]+ (Road|Rd|Street|St|Avenue|Ave|Lane|Square|Boulevard|Drive|Highway|Nagar|Marg|Colony|Sector|Block|Plaza|Park|Gate|Way)\b|\b(Sector|Block|Plot|Flat|P\.? ?O\.? Box) \d|\p{L}(straße|strasse|platz|weg) \d/u.test(t) },
    { name: "name", asked: /\bwho (is|are|was|owns|wrote|made|will be)\b|\bnames?\b/i, quiet: true,
      is: (t) => /[\p{Ll},(:] \p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+|\b(Mr|Mrs|Ms|Dr|Prof)\.? \p{Lu}\p{Ll}/u.test(t) },
    { name: "place", asked: /^\W*(so |and |hi,? )?where('s| is| are) (the|your|my|this) [\p{L}-]+\W*$/iu, quiet: true, is: (t) => THINGS[2].is(t) },
  ];
  const thingOf = (question) => THINGS.find((thing) => thing.asked.test(question));
  // What a question asks for that is nowhere in the document, like "phone number".
  const lacks = (question) => {
    const thing = thingOf(question);
    return thing && !thing.quiet && !doc.lines.some((line) => thing.is(line.t)) ? thing.name : "";
  };

  function kindsOf(question) {
    const q = question.toLowerCase(), kinds = [];
    if (/\b(how much (is|does|do i|will|are|money)|cost|price|fee|fine|charge)\b/.test(q)) kinds.push((t) => (MONEY.test(t) && NUMBER.test(t) ? 1 : NUMBER.test(t) ? 0.6 : 0));
    else if (/\bhow (many|much|big|large|old|far|high|heavy|small|fast)\b/.test(q)) kinds.push((t) => (NUMBER.test(t) ? 1 : 0));
    if (/\b(when|how (long|often|late|early|soon)|what time|which day|what day)\b/.test(q)) kinds.push((t) => (TIME.test(t) ? (NUMBER.test(t) ? 1 : 0.8) : 0));
    if (/^(can|may|could|am i|are|is|do i|does|must|should|will|do you)\b/.test(q)) kinds.push((t) => (RULE.test(t) ? 1 : 0));
    if (/\bwhere\b/.test(q)) kinds.push((t) => (PLACE.test(t) ? 1 : 0));
    return kinds;
  }

  // The search AI knows English. In Hindi it would only add noise, so there the words decide.
  const english = (text) => (text.match(/\p{Script=Latin}/gu) || []).length * 2 >= (text.match(/\p{L}/gu) || []).length;

  function rank(question) {
    const asked = spelled(question).map((w) => {
      const s = stem(w), known = having.has(s) || titles.some((title) => title.words.includes(s));
      return { w, s, worth: (ASKING.has(s) ? W.asking : 1) * (known ? rare(s) : W.other * rare(s)) };
    });
    const all = asked.reduce((sum, a) => sum + a.worth, 0) || 1;
    // For each word of the question, how well every word of the document fits it.
    for (const a of asked) {
      a.near = new Map();
      for (const x of everyWord) {
        const fit = stem(x) === a.s ? 1 : Math.min(0.9, (like(a.w, x) - W.from) / (1 - W.from));
        if (fit > 0) a.near.set(x, fit);
      }
    }
    const best = (a, list) => list.reduce((top, x) => Math.max(top, a.near.get(x) || 0), 0);
    const inTitle = titles.map((title) => asked.map((a) => best(a, title.spelled)));
    const inLine = lines.map((line) => asked.map((a) => best(a, line.spelled)));
    const wanted = unit(meaning(question).map((x, i) => x + meaning(asked.filter((a) => !ASKING.has(a.s)).map((a) => a.w).join(" "))[i]));
    const close = lines.map((line) => dot(line.meaning, wanted));
    const mean = close.reduce((a, b) => a + b, 0) / close.length;
    const spread = Math.sqrt(close.reduce((sum, c) => sum + (c - mean) ** 2, 0) / close.length) || 1;
    const kinds = kindsOf(question), thing = thingOf(question), mind = english(question) ? think?.(question) : undefined;
    return lines.map((line, i) => {
      let fit = 0;
      asked.forEach((a, k) => {
        const own = inLine[i][k];
        const near = Math.max(lines[i - 1]?.s === line.s ? inLine[i - 1][k] : 0, lines[i + 1]?.s === line.s ? inLine[i + 1][k] : 0);
        fit += a.worth * Math.max(W.word * own, W.title * inTitle[line.s][k], W.near * near);
      });
      let score = fit / all + W.mean * Math.min(Math.max((close[i] - mean) / spread / 4, 0), 1);
      if (mind) {
        let sum = 0;
        for (let k = 0, at = i * mind.length; k < mind.length; k++) sum += mind[k] * minds[at + k];
        score += W.mind * sum / 400;
      }
      if (kinds.length) score += W.kind * Math.max(...kinds.map((kind) => kind(line.t)));
      if (thing?.is(line.t)) score += W.thing;
      if (line.words.length < 3) score -= W.heading; // a heading or a crumb
      if (line.name) score -= W.name; // the name of the document is no answer
      return { line, score };
    }).sort((a, b) => b.score - a.score);
  }
  return { rank, lacks, english, words, spelled, meaning, dot, like, unit, rare, having, lines, titles, everyWord, stem, ASKING };
}
