// Texto dos e-mails da fila (§214). Sem dependências, para testar com `deno test`.
// O e-mail sai como texto puro, sem HTML, link ou cabeçalho de lista: é o formato de
// uma mensagem escrita à mão, que o Gmail tende a deixar na Principal (e não em Promoções).

export const RODAPE = "Se preferir não receber mais meus e-mails, é só responder avisando.";

const SUFIXOS = /(^|[\s\-–.,]+)(LTDA|LIMITADA|EIRELI|EPP|ME|MEI|SLU|SS|S\/A|S\.A|SA)\.?$/i;
const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e", "em", "para", "com"]);

// "12.345.678 PADARIA BOM PAO LTDA - ME" -> "Padaria Bom Pao"
export function nomeEmpresa(bruto: string | null | undefined): string {
  let s = String(bruto ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(/^\d[\d.\/-]*\s+/, "");                       // CNPJ no começo (razão social de MEI)
  for (let i = 0; i < 4 && SUFIXOS.test(s); i++) s = s.replace(SUFIXOS, "").trim();
  if (!s) return "sua empresa";
  if (s !== s.toUpperCase()) return s;                        // já veio escrito à mão: mantém
  return s.toLowerCase().split(" ").map((p, i) => {
    if (i > 0 && MINUSCULAS.has(p)) return p;
    if (p.length <= 4 && !/[aeiouáéíóúâêôãõ]/.test(p)) return p.toUpperCase();  // sigla: BRF, XYZ
    return p.charAt(0).toUpperCase() + p.slice(1);
  }).join(" ");
}

export type Variaveis = { cliente: string; consultor: string; telefone: string };

// Sem telefone cadastrado, some a frase que o cita (em vez de "me chame no .").
export function aplicarVariaveis(t: string, v: Variaveis): string {
  let s = String(t ?? "");
  if (!v.telefone) s = s.replace(/[^.?!\n]*\{\{\s*telefone\s*\}\}[^.?!\n]*[.?!]?/g, "");
  s = s.replace(/\{\{\s*(cliente|consultor|telefone)\s*\}\}/g, (_m, k: keyof Variaveis) => v[k] || "");
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function montarTexto(corpo: string, v: Variaveis): string {
  return aplicarVariaveis(corpo, v) + "\n\n" + RODAPE + "\n";
}
