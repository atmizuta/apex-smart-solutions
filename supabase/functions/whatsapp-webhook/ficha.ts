// §167: a ficha que o agente monta. Toda escrita do modelo passa por aplicar() (validação no servidor);
// faltando() decide se a ficha pode ir para "pronto". Spec seção 4. Sem rede: testado com node --test.
import { chaveTelefone, soDigitos } from "./telefone.ts";

export type Servico = "moveis" | "fibra" | "outro";
export type Modalidade = "portabilidade" | "migracao" | "nova";
export type TipoDoc = "fatura" | "comprovante_recarga" | "cnh" | "comprovante_residencia";
export type ParteMovel = { modalidade: Modalidade; quantidade: number; numeros?: string[]; operadora?: string };   // §241: operadora atual, só na portabilidade
export type Documento = { mensagem_id: string; tipo: TipoDoc };
export type Ficha = {
  nome?: string; cpf?: string; cnpj?: string; cnpj_situacao?: string;
  servicos?: Servico[];
  moveis?: { total: number; partes: ParteMovel[] };
  velocidade?: "600" | "800" | "1000" | "mais";
  cep?: string; numero_endereco?: string; outro?: string;   // entrega dos chips (ou instalação, quando só tem fibra)
  email?: string; telefone_contato?: string;                 // §225: sempre na ficha; telefone confirmado com o cliente
  fibra_mesmo_endereco?: boolean; cep_fibra?: string; numero_fibra?: string;   // §225: fibra + chips: mesmo endereço?
  endereco?: string; endereco_fibra?: string;   // §225: rua, bairro e cidade achados pelo CEP (servidor preenche)
  endereco_receita?: string;   // v19: endereço do CNPJ na Receita (servidor preenche na consulta do CNPJ)
  entrega_receita?: boolean;   // v19: chips vão para o endereço da Receita? false = outro endereço + comprovante de residência
  receita_incompleta?: boolean;   // v21: a Receita não tem rua e/ou número (servidor preenche)
  rua_receita?: string; numero_receita?: string;   // v21: rua e número da empresa, quando a Receita não tem
  plano?: string;   // §167.2: plano/combo escolhido, com quantidade e valor; o consultor confirma
  sem_comprovante?: boolean;
  chip_fisico?: boolean;     // §241: empresa fora de SP quer chip físico em alguma linha: depende do consultor
  esim?: boolean;            // v24: todas as linhas em eSIM (chip virtual): não há entrega de chip
  com_pendencia?: boolean;   // v24: ficou pronta faltando documento (fatura/comprovante); o servidor marca no ficha_completa
  documentos?: Documento[];
  viab_resultado?: "tem" | "nao_tem" | "nao_consultado";   // §235: viabilidade de fibra no portal Claro (servidor preenche)
  viab_cep?: string;                                       // §235: CEP que foi consultado
  viab_por_cep?: Record<string, "tem" | "nao_tem">;        // §235.1: resultados já conferidos nesta conversa
};

const SERVICOS = ["moveis", "fibra", "outro"];
const MODALIDADES = ["portabilidade", "migracao", "nova"];
const VELOCIDADES = ["600", "800", "1000", "mais"];

export function cpfValido(v: unknown): boolean {
  const d = soDigitos(v);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function cnpjValido(v: unknown): boolean {
  const d = soDigitos(v);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

function texto(v: unknown, min: number, max: number): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  return s.length >= min && s.length <= max ? s : null;
}

function lerPartes(v: unknown): ParteMovel[] | null {
  if (!Array.isArray(v) || !v.length) return null;
  const partes: ParteMovel[] = [];
  for (const p of v) {
    const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const q = Number(o.quantidade);
    if (!MODALIDADES.includes(String(o.modalidade)) || !Number.isInteger(q) || q < 1 || q > 100) return null;
    const parte: ParteMovel = { modalidade: o.modalidade as Modalidade, quantidade: q };
    if (o.numeros !== undefined) {
      const nums = Array.isArray(o.numeros) ? o.numeros.map(soDigitos) : [];
      if (!nums.length || nums.some((n) => !chaveTelefone(n))) return null;
      parte.numeros = nums;
    }
    if (o.operadora !== undefined) {
      const op = texto(o.operadora, 2, 60);
      if (!op) return null;
      parte.operadora = op;
    }
    partes.push(parte);
  }
  return partes;
}

export function aplicar(atual: Ficha, campos: unknown): { ficha: Ficha; erros: string[] } {
  const f: Ficha = structuredClone(atual ?? {});
  const erros: string[] = [];
  if (!campos || typeof campos !== "object" || Array.isArray(campos)) return { ficha: f, erros: ["campos deve ser um objeto"] };
  for (const [k, v] of Object.entries(campos as Record<string, unknown>)) {
    switch (k) {
      case "nome": {
        const s = texto(v, 3, 120);
        if (s && s.split(" ").length >= 2) f.nome = s; else erros.push("nome: precisa de nome e sobrenome");
        break;
      }
      case "cpf": { const d = soDigitos(v); if (cpfValido(d)) f.cpf = d; else erros.push("cpf: inválido, confira os 11 números"); break; }
      case "cnpj": {
        const d = soDigitos(v);
        if (cnpjValido(d)) { if (d !== f.cnpj) delete f.cnpj_situacao; f.cnpj = d; } else erros.push("cnpj: inválido, confira os 14 números");
        break;
      }
      case "servicos": {
        const l = Array.isArray(v) ? [...new Set(v.map(String))] : [];
        if (l.length && l.every((s) => SERVICOS.includes(s))) f.servicos = l as Servico[];
        else erros.push(`servicos: use ${SERVICOS.join(", ")}`);
        break;
      }
      case "moveis_total": {
        const n = Number(v);
        if (Number.isInteger(n) && n >= 1 && n <= 100) f.moveis = { total: n, partes: f.moveis?.partes ?? [] };
        else erros.push("moveis_total: número inteiro de 1 a 100");
        break;
      }
      case "partes": {
        const p = lerPartes(v);
        if (p?.some((x) => x.modalidade === "portabilidade" && /\bclaro\b/i.test(x.operadora ?? ""))) erros.push("partes: portabilidade só vem de outra operadora; linha que já é Claro é migração (separe em outra parte)");
        else if (p) f.moveis = { total: f.moveis?.total ?? 0, partes: p };
        else erros.push("partes: cada parte precisa de modalidade (portabilidade, migracao ou nova), quantidade de 1 a 100 e, se tiver, números com DDD e operadora atual");
        break;
      }
      case "velocidade": { const s = String(v ?? ""); if (VELOCIDADES.includes(s)) f.velocidade = s as Ficha["velocidade"]; else erros.push("velocidade: use 600, 800, 1000 ou mais"); break; }
      case "cep": { const d = soDigitos(v); if (d.length === 8) f.cep = d; else erros.push("cep: precisa de 8 números"); break; }
      case "numero_endereco": { const s = texto(v, 1, 10); if (s) f.numero_endereco = s; else erros.push("numero_endereco: de 1 a 10 caracteres"); break; }
      case "outro": { const s = texto(v, 3, 500); if (s) f.outro = s; else erros.push("outro: descreva em 3 a 500 caracteres"); break; }
      case "plano": { const s = texto(v, 3, 300); if (s) f.plano = s; else erros.push("plano: descreva em 3 a 300 caracteres"); break; }
      case "email": { const s = String(v ?? "").trim().toLowerCase(); if (s.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) f.email = s; else erros.push("email: confira o e-mail (ex.: nome@empresa.com.br)"); break; }
      case "telefone_contato": { const d = soDigitos(v); if (chaveTelefone(d)) f.telefone_contato = d; else erros.push("telefone_contato: precisa de DDD + número"); break; }
      case "fibra_mesmo_endereco": { if (typeof v === "boolean") f.fibra_mesmo_endereco = v; else erros.push("fibra_mesmo_endereco: true ou false"); break; }
      case "cep_fibra": { const d = soDigitos(v); if (d.length === 8) f.cep_fibra = d; else erros.push("cep_fibra: precisa de 8 números"); break; }
      case "numero_fibra": { const s = texto(v, 1, 10); if (s) f.numero_fibra = s; else erros.push("numero_fibra: de 1 a 10 caracteres"); break; }
      case "rua_receita": { const s = texto(v, 3, 120); if (s) f.rua_receita = s; else erros.push("rua_receita: de 3 a 120 caracteres"); break; }
      case "numero_receita": { const s = texto(v, 1, 10); if (s) f.numero_receita = s; else erros.push("numero_receita: de 1 a 10 caracteres"); break; }
      case "entrega_receita": { if (typeof v === "boolean") f.entrega_receita = v; else erros.push("entrega_receita: true ou false"); break; }
      case "sem_comprovante": { if (typeof v === "boolean") f.sem_comprovante = v; else erros.push("sem_comprovante: true ou false"); break; }
      case "chip_fisico": { if (typeof v === "boolean") f.chip_fisico = v; else erros.push("chip_fisico: true ou false"); break; }
      case "esim": { if (typeof v === "boolean") f.esim = v; else erros.push("esim: true ou false"); break; }
      default: erros.push(`campo desconhecido: ${k}`);
    }
  }
  return { ficha: f, erros };
}

// §241 (regra do Rafael, 23/12): a Claro só aprova CNPJ ativo; inapto, baixado, suspenso ou nulo não segue
export const cnpjInativo = (f: Ficha) => !!f.cnpj_situacao && !["ATIVA", "NAO_ENCONTRADO"].includes(f.cnpj_situacao);

export function faltando(f: Ficha): string[] {
  const m: string[] = [];
  if (!f.nome) m.push("nome completo");
  if (!f.cnpj) m.push("CNPJ");
  else if (cnpjInativo(f)) m.push(`CNPJ ativo na Receita (o informado está ${f.cnpj_situacao})`);
  if (!f.cpf) m.push("CPF");
  if (!f.email) m.push("e-mail");
  if (!f.telefone_contato) m.push("telefone de contato (confirme com o cliente)");
  const s = f.servicos ?? [];
  if (!s.length) m.push("tipo de serviço");
  const tem = (t: TipoDoc) => (f.documentos ?? []).some((d) => d.tipo === t);
  const partes = f.moveis?.partes ?? [];
  if (s.includes("moveis")) {
    if (!f.moveis?.total) m.push("quantidade de linhas");
    if (!partes.length) m.push("modalidade das linhas (portabilidade, migração ou linha nova)");
    else {
      const soma = partes.reduce((a, p) => a + p.quantidade, 0);
      if (f.moveis?.total && soma !== f.moveis.total) m.push(`modalidade de todas as linhas (informado ${soma} de ${f.moveis.total})`);
      for (const p of partes) {
        if (p.modalidade !== "nova" && (p.numeros?.length ?? 0) < p.quantidade) m.push(`números das linhas de ${p.modalidade === "portabilidade" ? "portabilidade" : "migração"}`);
      }
      if (partes.some((p) => p.modalidade === "portabilidade" && !p.operadora)) m.push("operadora atual das linhas da portabilidade");
      if (partes.some((p) => p.modalidade === "portabilidade") && !tem("fatura")) m.push("fatura das linhas da portabilidade");
      if (partes.some((p) => p.modalidade === "migracao") && !tem("fatura") && !tem("comprovante_recarga") && !f.sem_comprovante) m.push("fatura ou comprovante de recarga da migração");
    }
  }
  // §225: chip vai pelo correio na portabilidade e na linha nova; com fibra também, só confirma se a instalação é no mesmo endereço
  const entregaChip = temEntregaChip(f);
  // v19: os chips vão sempre para o endereço da Receita; outro endereço só com comprovante de residência
  if (entregaChip) {
    if (f.entrega_receita === undefined) m.push("confirmar se os chips podem ir para o endereço do CNPJ na Receita");
    else if (f.entrega_receita && (f.receita_incompleta || !f.endereco_receita) && (!f.rua_receita || !f.numero_receita)) m.push("rua e número do endereço da empresa (a Receita não tem ou não respondeu)");
    else if (!f.entrega_receita) {
      if (!f.cep || !f.numero_endereco) m.push("CEP e número do outro endereço de entrega dos chips");
      if (!tem("comprovante_residencia")) m.push("comprovante de residência do outro endereço de entrega (conta de luz, água, telefone)");
    }
  }
  if (s.includes("fibra")) {
    if (!entregaChip) { if (!f.cep || !f.numero_endereco) m.push("CEP e número do endereço da instalação da fibra"); }
    else if (f.fibra_mesmo_endereco === undefined) m.push("confirmar se a fibra é no mesmo endereço da entrega dos chips");
    else if (!f.fibra_mesmo_endereco && (!f.cep_fibra || !f.numero_fibra)) m.push("CEP e número do endereço da instalação da fibra");
  }
  if (s.includes("fibra")) {
    if (!f.velocidade) m.push("velocidade da internet");
    if (!tem("cnh")) m.push("CNH (foto ou digital)");
  }
  if (s.includes("outro") && !f.outro) m.push("descrição do interesse");
  return [...new Set(m)];
}

// v19: endereço do CNPJ na resposta da BrasilAPI (campos soltos) ou da CNPJ.ws (dentro de "estabelecimento")
export function enderecoDaReceita(corpo: unknown): string | null {
  const o = (corpo && typeof corpo === "object" ? corpo : {}) as Record<string, unknown>;
  const e = (o.estabelecimento && typeof o.estabelecimento === "object" ? o.estabelecimento : o) as Record<string, unknown>;
  const t = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim().replace(/\s+/g, " ") : "");
  const sub = (v: unknown, k: string) => (v && typeof v === "object" ? t((v as Record<string, unknown>)[k]) : t(v));
  const rua = [t(e.descricao_tipo_de_logradouro ?? e.tipo_logradouro), t(e.logradouro)].filter(Boolean).join(" ");
  const cidade = t(o.municipio) || sub(e.cidade, "nome"), uf = t(o.uf) || sub(e.estado, "sigla");
  const cep = soDigitos(e.cep);
  if (!rua && cep.length !== 8) return null;   // v21: sem rua, mas com CEP, devolve o que tem (MEI com cadastro incompleto)
  return [[rua, t(e.numero)].filter(Boolean).join(", "), t(e.complemento), t(e.bairro), cidade && `${cidade}${uf ? `/${uf}` : ""}`,
    cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : ""].filter(Boolean).join(", ");
}

// v21: a Receita não tem a rua ou o número (S/N conta como sem número)
export function receitaIncompleta(corpo: unknown): boolean {
  if (!enderecoDaReceita(corpo)) return false;
  const o = (corpo && typeof corpo === "object" ? corpo : {}) as Record<string, unknown>;
  const e = (o.estabelecimento && typeof o.estabelecimento === "object" ? o.estabelecimento : o) as Record<string, unknown>;
  const num = String(e.numero ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return !String(e.logradouro ?? "").trim() || !num || num === "SN" || /^0+$/.test(num);
}

// §237 (regra do Rafael, 22/12): vende para todos os DDDs; empresa com endereço da Receita fora de SP só recebe eSIM.
// Calculado do endereço, sem gravar: trocou o CNPJ, a regra acompanha. UF que não existe (ou sem endereço) não conta.
const FORA_DE_SP = "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE TO".split(" ");
export function receitaForaDeSp(f: Ficha): boolean {
  const uf = /\/([A-Za-z]{2})(?=, CEP |$)/.exec(f.endereco_receita ?? "")?.[1];
  return !!uf && FORA_DE_SP.includes(uf.toUpperCase());
}

const temLinhaComChip = (f: Ficha) => (f.servicos ?? []).includes("moveis")
  && (f.moveis?.partes ?? []).some((p) => p.modalidade === "portabilidade" || p.modalidade === "nova");

// §225/v24: há chip para entregar pelo correio (portabilidade ou linha nova, sem ser eSIM)
export function temEntregaChip(f: Ficha): boolean {
  return temLinhaComChip(f) && !f.esim && !receitaForaDeSp(f);
}

// §235: CEP do endereço da fibra, na ordem em que a ficha decide o endereço; null = ainda não dá para consultar
export function cepDaFibra(f: Ficha): string | null {
  if (!(f.servicos ?? []).includes("fibra")) return null;
  if (!temEntregaChip(f)) return f.cep ?? null;
  if (f.fibra_mesmo_endereco === false) return f.cep_fibra ?? null;
  if (f.fibra_mesmo_endereco !== true) return null;
  if (f.entrega_receita === false) return f.cep ?? null;
  const m = (f.endereco_receita ?? "").match(/CEP (\d{5})-?(\d{3})/);
  return f.entrega_receita === true && m ? m[1] + m[2] : null;
}

// v24 (decisão do Rafael, 21/12): fatura e comprovante de residência podem ficar como pendência se o cliente não conseguir
// mandar na hora; a ficha vai para "pronto com pendência" e o consultor pega o documento. O resto continua obrigatório.
export const ePendenciaDoc = (item: string) => /^(fatura|comprovante de residência)/.test(item);

export function alertas(f: Ficha): string[] {
  const a: string[] = [];
  const entregaChip = temEntregaChip(f);
  // v24: só avisa do endereço quando há chip para entregar (migração não entrega: era alerta falso)
  if (entregaChip && (f.receita_incompleta || (f.entrega_receita === true && !f.endereco_receita)) && f.entrega_receita !== false && (!f.rua_receita || !f.numero_receita)) a.push("Endereço da Receita sem rua/número: confirmar com o cliente");
  else if (entregaChip && f.entrega_receita === true && !f.endereco_receita) a.push("A Receita não respondeu: conferir o endereço de entrega no CNPJ antes de subir");
  const temMigracao = (f.moveis?.partes ?? []).some((p) => p.modalidade === "migracao");
  if (f.sem_comprovante && temMigracao) a.push("Migração sem fatura nem comprovante de recarga");
  if (f.cnpj_situacao === "NAO_ENCONTRADO") a.push("CNPJ não encontrado na Receita");
  else if (f.cnpj_situacao && f.cnpj_situacao !== "ATIVA") a.push(`CNPJ ${f.cnpj_situacao} na Receita: regularizar antes de subir`);
  if (temLinhaComChip(f) && receitaForaDeSp(f) && f.chip_fisico) a.push("Cliente quer chip físico e a empresa é de fora de SP: consultor precisa confirmar (detalhe em outro)");
  else if (temLinhaComChip(f) && receitaForaDeSp(f)) a.push("eSIM obrigatório (Receita fora de SP): conferir se o aparelho aceita (modelo em outro)");
  else if (f.esim) a.push("eSIM: conferir se o aparelho aceita (modelo em outro)");
  if (/titular/i.test(f.outro ?? "")) a.push("Linha em nome de outra pessoa: pedir o documento do titular (troca de titularidade)");
  if (f.com_pendencia) for (const p of faltando(f).filter(ePendenciaDoc)) a.push(`Pendência: ${p}`);
  return a;
}

// v24: na hora do pronto, tira da ficha o que sobrou de caminhos abandonados (fibra cancelada, outro endereço desistido)
export function limpar(f: Ficha): Ficha {
  const g: Ficha = structuredClone(f);
  const s = g.servicos ?? [];
  if (temLinhaComChip(g) && receitaForaDeSp(g) && !g.chip_fisico) g.esim = true;
  if (g.esim) { delete g.entrega_receita; delete g.fibra_mesmo_endereco; }   // §237: eSIM não tem entrega
  const entregaChip = temEntregaChip(g);
  if (!s.includes("fibra")) for (const k of ["velocidade", "fibra_mesmo_endereco", "cep_fibra", "numero_fibra", "endereco_fibra", "viab_resultado", "viab_cep", "viab_por_cep"] as const) delete g[k];
  else if (g.fibra_mesmo_endereco) for (const k of ["cep_fibra", "numero_fibra", "endereco_fibra"] as const) delete g[k];
  const usaCep = (entregaChip && g.entrega_receita === false) || (!entregaChip && s.includes("fibra"));
  if (!usaCep) for (const k of ["cep", "numero_endereco", "endereco"] as const) delete g[k];
  return g;
}

export function adicionarDocumento(f: Ficha, d: Documento): Ficha {
  return { ...f, documentos: [...(f.documentos ?? []).filter((x) => x.mensagem_id !== d.mensagem_id), d] };
}
