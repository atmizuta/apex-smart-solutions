// §238: áudio do cliente vira texto pelo Groq (Whisper). Qualquer falha (sem chave, limite do plano grátis, rede) devolve
// null e o atendimento segue como antes: o agente pede para o cliente escrever. Nunca logar o texto (logs públicos).
const URL_GROQ = "https://api.groq.com/openai/v1/audio/transcriptions";
const MAX_TEXTO = 4000;

export async function transcrever(bytes: Uint8Array, chave: string, log: (m: string) => void, buscar: typeof fetch = fetch): Promise<string | null> {
  if (!chave) return null;
  try {
    const f = new FormData();
    f.append("file", new Blob([bytes as BlobPart], { type: "audio/ogg" }), "audio.ogg");
    f.append("model", "whisper-large-v3");
    f.append("language", "pt");
    f.append("temperature", "0");
    f.append("response_format", "verbose_json");
    const r = await buscar(URL_GROQ, { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: f, signal: AbortSignal.timeout(12000) });
    if (!r.ok) { log(`transcrição HTTP ${r.status}`); return null; }   // 429 = passou do limite
    const j = await r.json() as { text?: string; segments?: { no_speech_prob?: number }[] };
    // sem fala, o Whisper inventa frases prontas: se todos os trechos parecem silêncio, não vale
    if (j.segments?.length && j.segments.every((s) => (s.no_speech_prob ?? 0) > 0.6)) return null;
    return j.text?.trim().slice(0, MAX_TEXTO) || null;
  } catch (e) {
    log(`transcrição falhou: ${(e as Error).name}`);
    return null;
  }
}
