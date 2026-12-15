// §211 Testes da leitura da planilha do BKO. DADOS FICTÍCIOS (repo público). Rodar: deno test supabase/functions/bko-planilha
import { assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { abasPortab, linhasDaAba, montar, CAMPOS_PORTAB } from "./ler.ts";

const TITULOS = ["CAPITAL", "INTERIOR", "DASHBOARD PORT", "PORTABILIDADE NOV", "PORTABILIDADE DEZ", "PORTABILIDADE JUN ", "Copy of Devolvidos", "SETUP"];
const PORT = [["ACOMPANHAMENTO PORTABILIDADE"], ["RAZAO SOCIAL", "CNPJ", "LINHAS", "JANELAS", "STATUS                SMS", "STATUS", "", "DASHBOARD"],
  ["Zz Um\r", "00000000000100", "11900000001", "03/12/2026", "RESPONDIDO SMS", "PORTADO", "", "PORTADOS", "15%"],
  ["", "", "", "", "", "", "", "TOTAL", "9"],
  ["Zz Dois", "00000000000200", "11900000002", "", "ROTA ENTREGA"]];

Deno.test("abas do mês atual e do anterior, com espaço no nome e virada do ano", () => {
  assertEquals(abasPortab(TITULOS, 11), [{ titulo: "PORTABILIDADE DEZ", ordem: 0 }, { titulo: "PORTABILIDADE NOV", ordem: 1 }]);
  assertEquals(abasPortab(TITULOS, 5), [{ titulo: "PORTABILIDADE JUN ", ordem: 0 }]);
  assertEquals(abasPortab(["PORTABILIDADE DEZ"], 0), [{ titulo: "PORTABILIDADE DEZ", ordem: 1 }]);
});

Deno.test("linhas: cabeçalho na linha 2, DASHBOARD ignorado, linha só do quadro pulada", () => {
  assertEquals(linhasDaAba(PORT, CAMPOS_PORTAB, "PORTABILIDADE DEZ"), [
    { razao: "Zz Um", cnpj: "00000000000100", telefone: "11900000001", janela: "03/12/2026", status_sms: "RESPONDIDO SMS", status: "PORTADO" },
    { razao: "Zz Dois", cnpj: "00000000000200", telefone: "11900000002", janela: "", status_sms: "ROTA ENTREGA", status: "" }]);
});

Deno.test("coluna renomeada é erro (não zera o painel em silêncio)", () => {
  const ruim = [[], ["RAZAO SOCIAL", "CNPJ", "NUMERO", "JANELAS", "STATUS SMS", "STATUS"]];
  assertThrows(() => linhasDaAba(ruim, CAMPOS_PORTAB, "PORTABILIDADE DEZ"), Error, "sem a coluna LINHAS");
  assertThrows(() => linhasDaAba([["x"], ["y"]], CAMPOS_PORTAB, "X"), Error, "sem cabeçalho");
});

Deno.test("montar junta as 4 partes com ordem e região", async () => {
  const abas: Record<string, string[][]> = {
    "PORTABILIDADE DEZ": PORT, "PORTABILIDADE NOV": [[], PORT[1], ["Zz Tres", "00000000000300", "11900000003", "", "SEM RESPOSTA DO SMS", ""]],
    CAPITAL: [["CAPITAL"], ["COTACAO", "RAZAO SOCIAL", "CNPJ", "LINHAS", "ESTEIRA", "STATUS", "", "DASHBOARD"], ["Q1", "Zz Cap", "00000000000400", "2", "ENTREGA", "ANDAMENTO"]],
    INTERIOR: [["INTERIOR"], ["COTACAO", "RAZAO SOCIAL", "CNPJ", "LINHAS", "ESTEIRA", "STATUS"]],
    "Copy of Devolvidos": [[], ["RADAR", "RAZAO SOCIAL", "CNPJ", "SETOR", "STATUS", "MOTIVOS", "", "", "", "", "DASHBOARD"], ["R1", "Zz Dev", "00000000000500", "BOC", "DEVOLVIDO", "Falta documento"]],
  };
  const d = await montar(TITULOS, 11, async (t) => abas[t]);
  assertEquals(d.portabilidade.map((x) => [x.cnpj, x.ordem]), [["00000000000100", 0], ["00000000000200", 0], ["00000000000300", 1]]);
  assertEquals(d.esteira, [{ cotacao: "Q1", razao: "Zz Cap", cnpj: "00000000000400", linhas: "2", esteira: "ENTREGA", status: "ANDAMENTO", regiao: "capital" }]);
  assertEquals(d.devolvidos.length, 1);
  await assertRejects(() => montar(["PORTABILIDADE DEZ"], 11, async (t) => abas[t]), Error, "CAPITAL");
});
