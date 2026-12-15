// §211 Planilha do BKO → p_dados da bko_planilha_sync. Puro (sem rede): recebe os títulos e as linhas das abas.
// Cabeçalho = primeira linha (das 5 primeiras) que tem "CNPJ"; vale até a primeira coluna vazia (o quadro DASHBOARD fica de fora).
const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];

export type Dados = {
  portabilidade: Record<string, string | number>[];
  esteira: Record<string, string>[];
  devolvidos: Record<string, string>[];
};

const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

// Abas PORTABILIDADE do mês atual (ordem 0) e do anterior (ordem 1). O nome pode ter espaço no fim ("PORTABILIDADE JUN ").
export function abasPortab(titulos: string[], mes0a11: number): { titulo: string; ordem: number }[] {
  const out: { titulo: string; ordem: number }[] = [];
  [0, 1].forEach((ordem) => {
    const alvo = "PORTABILIDADE " + MESES[(mes0a11 - ordem + 12) % 12];
    const t = titulos.find((x) => norm(x) === alvo);
    if (t !== undefined) out.push({ titulo: t, ordem });
  });
  return out;
}

export function acharAba(titulos: string[], nome: string): string | undefined {
  return titulos.find((x) => norm(x) === norm(nome));
}

// Linhas da aba → objetos com as chaves pedidas ({chave: "CABEÇALHO"}). Linha com todos os campos vazios é pulada.
export function linhasDaAba(valores: string[][], campos: Record<string, string>, aba: string): Record<string, string>[] {
  const iCab = valores.slice(0, 5).findIndex((l) => (l ?? []).some((c) => norm(c) === "CNPJ"));
  if (iCab < 0) throw new Error(`aba "${aba.trim()}" sem cabeçalho com CNPJ`);
  const cab = valores[iCab].map(norm);
  const fim = cab.indexOf("") < 0 ? cab.length : cab.indexOf("");
  const col: Record<string, number> = {};
  for (const [chave, titulo] of Object.entries(campos)) {
    const i = cab.slice(0, fim).indexOf(norm(titulo));
    if (i < 0) throw new Error(`aba "${aba.trim()}" sem a coluna ${titulo}`);
    col[chave] = i;
  }
  const out: Record<string, string>[] = [];
  for (const l of valores.slice(iCab + 1)) {
    const o: Record<string, string> = {};
    for (const [chave, i] of Object.entries(col)) o[chave] = String((l ?? [])[i] ?? "").trim();
    if (Object.values(o).some((v) => v !== "")) out.push(o);
  }
  return out;
}

export const CAMPOS_PORTAB = { razao: "RAZAO SOCIAL", cnpj: "CNPJ", telefone: "LINHAS", janela: "JANELAS", status_sms: "STATUS SMS", status: "STATUS" };
export const CAMPOS_ESTEIRA = { cotacao: "COTACAO", razao: "RAZAO SOCIAL", cnpj: "CNPJ", linhas: "LINHAS", esteira: "ESTEIRA", status: "STATUS" };
export const CAMPOS_DEV = { radar: "RADAR", razao: "RAZAO SOCIAL", cnpj: "CNPJ", setor: "SETOR", status: "STATUS", motivos: "MOTIVOS" };

// ler(titulo) devolve os valores da aba. Falta de aba fixa (CAPITAL, INTERIOR, Copy of Devolvidos) é erro: melhor avisar do que zerar o painel.
export async function montar(titulos: string[], mes0a11: number, ler: (t: string) => Promise<string[][]>): Promise<Dados> {
  const dados: Dados = { portabilidade: [], esteira: [], devolvidos: [] };
  const port = abasPortab(titulos, mes0a11);
  if (!port.length) throw new Error(`nenhuma aba PORTABILIDADE ${MESES[mes0a11]} ou ${MESES[(mes0a11 + 11) % 12]}`);
  for (const a of port) {
    for (const o of linhasDaAba(await ler(a.titulo), CAMPOS_PORTAB, a.titulo)) dados.portabilidade.push({ ...o, ordem: a.ordem });
  }
  for (const regiao of ["capital", "interior"]) {
    const t = acharAba(titulos, regiao);
    if (t === undefined) throw new Error(`aba ${regiao.toUpperCase()} não encontrada`);
    for (const o of linhasDaAba(await ler(t), CAMPOS_ESTEIRA, t)) dados.esteira.push({ ...o, regiao });
  }
  const tDev = acharAba(titulos, "Copy of Devolvidos") ?? acharAba(titulos, "Devolvidos");
  if (tDev === undefined) throw new Error("aba de Devolvidos não encontrada");
  dados.devolvidos = linhasDaAba(await ler(tDev), CAMPOS_DEV, tDev);
  return dados;
}
