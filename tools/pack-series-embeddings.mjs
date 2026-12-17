// Pack the pinned upstream tokenizer.json and model.safetensors for browser search.
// https://huggingface.co/sentence-transformers/static-retrieval-mrl-en-v1/tree/f60985c706f192d45d218078e49e5a8b6f15283a/0_StaticEmbedding
// Usage: node tools/pack-series-embeddings.mjs <input directory> <output .gz>
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {gzipSync} from "node:zlib";

const [, , input, output] = process.argv;
if (!input || !output) throw new Error("Provide an input directory and output file.");
const {model} = JSON.parse(readFileSync(join(input, "tokenizer.json"), "utf8"));
if (model.type !== "WordPiece" || model.continuing_subword_prefix !== "##") {
  throw new Error("Expected the model's BERT WordPiece vocabulary.");
}
const weights = readFileSync(join(input, "model.safetensors"));
const offset = 8 + Number(weights.readBigUInt64LE(0));
const {"embedding.weight":table} = JSON.parse(weights.toString("utf8", 8, offset));
const [rows, width] = table.shape;
// Matryoshka training supports truncation. Preserve each token's scale when packing.
const dimension = 64;
const vocab = Object.keys(model.vocab).sort((left, right) => model.vocab[left] - model.vocab[right]);
if (table.dtype !== "F32" || rows !== vocab.length || width < dimension) {
  throw new Error("Unexpected embedding dimensions or data type.");
}
const header = Buffer.from(JSON.stringify({dimension, vocab}));
const prefix = Buffer.alloc(4);
prefix.writeUInt32LE(header.length);
const scales = Buffer.alloc(4 * rows);
const tokens = Buffer.alloc(rows * dimension);
for (let row = 0; row < rows; row++) {
  const start = offset + table.data_offsets[0] + row * width * 4;
  const values = Array.from({length:dimension}, (_, column) => weights.readFloatLE(start + 4 * column));
  const scale = Math.max(...values.map(Math.abs)) / 127 || 1;
  scales.writeFloatLE(scale, row * 4);
  for (let column = 0; column < dimension; column++) {
    tokens.writeInt8(Math.round(values[column] / scale), row * dimension + column);
  }
}
writeFileSync(output, gzipSync(Buffer.concat([prefix, header, scales, tokens]), {level:9}));
