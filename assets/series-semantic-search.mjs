const modelUrl = new URL("./series-embeddings-v1.bin.gz", import.meta.url);
let modelPromise;

async function loadModel() {
  const response = await fetch(modelUrl, {signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error("Series embeddings unavailable");
  const body = await response.arrayBuffer();
  const signature = new Uint8Array(body, 0, 2);
  const bytes = signature[0] === 31 && signature[1] === 139
    ? await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
    : body;
  const view = new DataView(bytes);
  const end = 4 + view.getUint32(0, true);
  const {dimension, vocab} = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, end - 4)));
  const scales = Float32Array.from(vocab, (_, row) => view.getFloat32(end + row * 4, true));
  const weights = new Int8Array(bytes, end + scales.byteLength);
  if (weights.length !== scales.length * dimension) throw new Error("Invalid series embeddings");
  return {dimension, tokens:new Map(vocab.map((term, row) => [term, row])), scales, weights};
}

function normalize(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function wordPieces(word, vocab) {
  const exact = vocab.get(word);
  if (exact !== undefined) return [exact];
  if (word.length > 32) return [];
  const pieces = [];
  for (let start = 0; start < word.length;) {
    const prefix = start ? "##" : "";
    let end = word.length;
    while (end > start && !vocab.has(prefix + word.slice(start, end))) end--;
    if (end === start) return [];
    pieces.push(vocab.get(prefix + word.slice(start, end)));
    start = end;
  }
  return pieces;
}

function embed(text, {dimension, tokens, scales, weights}) {
  const words = normalize(text).match(/[a-z0-9]+/g) || [];
  const vector = new Float32Array(dimension);
  for (const word of words) for (const row of wordPieces(word, tokens)) {
    const scale = scales[row];
    const offset = row * dimension;
    for (let column = 0; column < dimension; column++) {
      vector[column] += weights[offset + column] * scale;
    }
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!norm) return null;
  for (let column = 0; column < dimension; column++) vector[column] /= norm;
  return vector;
}

function definition(item) {
  if (item.id === "cpi_detail_setg01") return "Price paid for a ride on a commercial passenger jet";
  return item.definition?.split(/\bSource:|https?:/i)[0].slice(0, 230).trim();
}

const commonWords = new Set("the and for with from that what want how big its are was this those show number count rate many people data chart series over ago measure typical total".split(" "));
function keywords(text) {
  return (normalize(text).match(/[a-z]{3,}|\d+/g) || [])
    .filter(word => !commonWords.has(word))
    .map(word => word.length > 4 ? word.replace(/(?:ing|ed|s)$/, "") : word);
}

function makeIndex(entries, extraAliases, model, includePriceDetails) {
  const frequency = new Map();
  const documents = entries.flatMap(({item, aliases}) => {
    const detail = item.detail_kind || /^(?:pce|cpi)_(?:detail|contrib)_/.test(item.id);
    const price = item.measure_type === "cpi_detail" || item.detail_kind === "price";
    if (item.unavailable || item.quantity_index || item.projection_vintage ||
        (detail && !(includePriceDetails && price))) return [];
    const names = new Set();
    const terms = [item.name, item.provider_name, ...aliases,
      ...(extraAliases[item.id]?.split(" | ") || []), definition(item)];
    for (const term of terms) {
      if (typeof term !== "string" || !/\b[a-z]{2}/i.test(term)) continue;
      names.add(term.toLowerCase().trim());
    }
    const vectors = [...names].map(text => embed(text, model)).filter(Boolean);
    if (!vectors.length) return [];
    const words = new Set([...names].flatMap(keywords));
    for (const word of words) frequency.set(word, (frequency.get(word) || 0) + 1);
    return [{item, vectors, words}];
  });
  return {documents, frequency};
}

const indexes = new WeakMap();
const priceIndexes = new WeakMap();

export async function relatedSeries(text, entries, extraAliases) {
  if (!globalThis.DecompressionStream) return [];
  const model = await (modelPromise ||= loadModel().catch(error => {
    modelPromise = undefined;
    throw error;
  }));
  const query = embed(text, model);
  if (!query) return [];
  const priceDetails = /\b(?:cpi|inflation|prices?|costs?|airfares?|fares?)\b/i.test(text);
  const cache = priceDetails ? priceIndexes : indexes;
  if (!cache.has(entries)) cache.set(entries, makeIndex(entries, extraAliases, model, priceDetails));
  const {documents, frequency} = cache.get(entries);
  const weights = [...new Set(keywords(text))].map(word =>
    [word, Math.log1p(documents.length / (1 + (frequency.get(word) || 0)))]);
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0) || 1;
  const results = documents.map(({item, vectors, words}) => {
    let best = -1;
    for (const vector of vectors) {
      let score = 0;
      for (let i = 0; i < vector.length; i++) score += query[i] * vector[i];
      best = Math.max(best, score);
    }
    const overlap = weights.reduce((sum, [word, weight]) => sum + (words.has(word) ? weight : 0), 0) / total;
    return {item, score:best + 0.22 * overlap};
  });
  return results.sort((a, b) => b.score - a.score);
}
