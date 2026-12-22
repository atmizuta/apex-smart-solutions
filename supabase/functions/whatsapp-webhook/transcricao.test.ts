import { test } from "node:test";
import assert from "node:assert/strict";
import { transcrever } from "./transcricao.ts";

const audio = new Uint8Array([1, 2, 3]);
const resp = (corpo: unknown, status = 200) => (async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;

test("§238 transcrever: manda o arquivo em português e devolve o texto", async () => {
  let url = "", init: RequestInit = {};
  const t = await transcrever(audio, "zz", () => {}, (async (u: string, i: RequestInit) => { url = u; init = i; return new Response(JSON.stringify({ text: " Quero duas linhas ", segments: [{ no_speech_prob: 0.01 }] })); }) as unknown as typeof fetch);
  assert.equal(t, "Quero duas linhas");
  assert.match(url, /^https:\/\/api\.groq\.com\//);
  const f = init.body as FormData;
  assert.deepEqual([f.get("language"), (f.get("file") as File).name, (f.get("file") as File).size], ["pt", "audio.ogg", 3]);
});

test("§238 transcrever: sem chave, limite, silêncio, vazio ou rede fora → null, sem estourar e sem texto no log", async () => {
  const logs: string[] = [], log = (m: string) => { logs.push(m); };
  let chamou = false;
  assert.equal(await transcrever(audio, "", log, (async () => { chamou = true; }) as unknown as typeof fetch), null);
  assert.equal(chamou, false);
  assert.equal(await transcrever(audio, "zz", log, resp({ error: "limite" }, 429)), null);
  assert.equal(await transcrever(audio, "zz", log, resp({ text: "Legendas pela comunidade", segments: [{ no_speech_prob: 0.9 }] })), null);
  assert.equal(await transcrever(audio, "zz", log, resp({ text: "  " })), null);
  assert.equal(await transcrever(audio, "zz", log, (async () => { throw new TypeError("segredo zz"); }) as unknown as typeof fetch), null);
  assert.deepEqual(logs, ["transcrição HTTP 429", "transcrição falhou: TypeError"]);
});
