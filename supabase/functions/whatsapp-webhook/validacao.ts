// §220: monta o modelo apex_validacao_link e lê a resposta da Cloud API. Sem rede: testado com node:test.
export const MODELO = "apex_validacao_link";
export type ItemValidacao = { id: number; telefone: string; empresa: string | null; consultor: string | null; cnpj: string };

// a Meta recusa parâmetro com quebra de linha ou espaços seguidos
const limpar = (s: string | null, padrao: string, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max) || padrao;

export function corpoModelo(it: ItemValidacao) {
  return {
    messaging_product: "whatsapp", to: it.telefone, type: "template",
    template: {
      name: MODELO, language: { code: "pt_BR" },
      components: [
        { type: "body", parameters: [{ type: "text", text: limpar(it.empresa, "cliente", 60) }, { type: "text", text: limpar(it.consultor, "a Apex", 30) }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: it.cnpj }] },
      ],
    },
  };
}

export function lerResposta(http: number, j: unknown): { wamid: string | null; erro: string | null } {
  const o = (j && typeof j === "object" ? j : {}) as { messages?: { id?: unknown }[]; error?: { code?: unknown } };
  const id = o.messages?.[0]?.id;
  if (http >= 200 && http < 300 && id) return { wamid: String(id), erro: null };
  return { wamid: null, erro: o.error?.code != null ? String(o.error.code) : `http ${http}` };
}

// O chip só conta se estiver configurado e for diferente do número principal (senão engoliria o 97617).
export function ehDoChip(numeroId: string | null, chip: string, principal: string): boolean {
  return chip !== "" && chip !== principal && numeroId === chip;
}

type Resultado = { wamid: string | null; erro: string | null };

// Envia em paralelo; falha ao gravar um resultado (2 tentativas) não derruba nem corta os outros envios.
export async function enviarTodos(itens: ItemValidacao[], enviar: (it: ItemValidacao) => Promise<Resultado>,
  marcar: (id: number, r: Resultado) => Promise<void>, log: (m: string) => void): Promise<void> {
  await Promise.allSettled(itens.map(async (it) => {
    let res: Resultado;
    try { res = await enviar(it); } catch { res = { wamid: null, erro: "rede" }; }
    for (let tentativa = 1; ; tentativa++) {
      try { await marcar(it.id, res); break; } catch (e) {
        if (tentativa >= 2) { log(`validação ${it.id}: não gravou (${(e as Error).message})`); return; }
      }
    }
    log(`validação ${it.id}: ${res.wamid ? "enviada" : "falhou " + res.erro}`);
  }));
}
