// Balanço mensal e BSPO: saldo anterior + movimento do período = saldo final.
import { describe, it, expect } from "vitest";
import { calcularBalanco } from "../../js/shared/balanco.js";

const DEZ = new Date(2026, 11, 1);
const JAN = new Date(2027, 0, 1);
const em = (ano, mes, dia, h = 12) =>
  new Date(ano, mes - 1, dia, h).toISOString();
const med = { id: "m1", nome: "Midazolam", lista: "B1", qtdAtual: 0 };
const mov = (tipo, quantidade, dataHora, extra = {}) => ({
  medicamentoId: "m1",
  tipo,
  quantidade,
  numeroLote: "A",
  dataHora,
  ...extra,
});

describe("calcularBalanco", () => {
  it("leva o estoque de antes do período para o saldo final", () => {
    const { linhas, divergencias } = calcularBalanco(
      [{ ...med, qtdAtual: 26 }],
      [
        mov("entrada", 30, em(2026, 10, 5)),
        mov("saida", 5, em(2026, 11, 20)),
        mov("entrada", 10, em(2026, 12, 2)),
        mov("saida", 8, em(2026, 12, 10)),
        mov("perda", 1, em(2026, 12, 11)),
      ],
      DEZ,
      JAN,
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      anterior: 25,
      entradas: 10,
      saidas: 8,
      perdas: 1,
      saldo: 26,
    });
    expect(divergencias).toEqual([]);
  });

  it("o saldo final de um mês é o saldo anterior do seguinte", () => {
    const movs = [
      mov("entrada", 30, em(2026, 11, 5)),
      mov("saida", 4, em(2026, 11, 30, 23)),
      mov("saida", 6, em(2026, 12, 1, 0)),
    ];
    const nov = calcularBalanco([med], movs, new Date(2026, 10, 1), DEZ);
    const dez = calcularBalanco([med], movs, DEZ, JAN);
    expect(nov.linhas[0].saldo).toBe(26);
    expect(dez.linhas[0].anterior).toBe(26);
    expect(dez.linhas[0].saldo).toBe(20);
  });

  it("lista lote parado, que não teve movimento no período", () => {
    const { linhas } = calcularBalanco(
      [med],
      [mov("entrada", 7, em(2026, 5, 1))],
      DEZ,
      JAN,
    );
    expect(linhas[0]).toMatchObject({ anterior: 7, entradas: 0, saldo: 7 });
  });

  it("não lista lote zerado antes do período nem movimento posterior", () => {
    const { linhas } = calcularBalanco(
      [med],
      [
        mov("entrada", 7, em(2026, 5, 1)),
        mov("saida", 7, em(2026, 6, 1)),
        mov("entrada", 3, em(2027, 1, 2), { numeroLote: "B" }),
      ],
      DEZ,
      JAN,
    );
    expect(linhas).toEqual([]);
  });

  it("ignora cancelada e não controlado", () => {
    const { linhas } = calcularBalanco(
      [med, { id: "m2", nome: "Dipirona", lista: "normal", qtdAtual: 9 }],
      [
        mov("entrada", 5, em(2026, 12, 2), { status: "cancelado" }),
        mov("entrada", 9, em(2026, 12, 2), { medicamentoId: "m2" }),
      ],
      DEZ,
      JAN,
    );
    expect(linhas).toEqual([]);
  });

  it("saldo inicial entra no saldo mas não conta como entrada", () => {
    const { linhas } = calcularBalanco(
      [med],
      [mov("entrada", 4, em(2026, 12, 5), { saldoInicial: true })],
      DEZ,
      JAN,
    );
    expect(linhas[0]).toMatchObject({ saldoInicial: 4, entradas: 0, saldo: 4 });
  });

  it("perda sem lote aparece em vez de sumir do relatório", () => {
    const { linhas } = calcularBalanco(
      [med],
      [
        mov("entrada", 10, em(2026, 12, 2)),
        mov("perda", 2, em(2026, 12, 3), { numeroLote: null }),
      ],
      DEZ,
      JAN,
    );
    expect(linhas.map((l) => [l.lote, l.perdas])).toEqual([
      ["A", 0],
      ["Sem lote", 2],
    ]);
  });

  it("mantém no balanço o controlado cujo cadastro foi excluído", () => {
    const { linhas } = calcularBalanco(
      [],
      [
        mov("entrada", 3, em(2026, 12, 2), {
          medicamentoNome: "Ketamina",
          medicamentoLista: "C1",
        }),
      ],
      DEZ,
      JAN,
    );
    expect(linhas[0].med.nome).toBe("Ketamina");
  });

  it("acusa estoque que o histórico não explica", () => {
    const { divergencias } = calcularBalanco(
      [{ ...med, qtdAtual: 20 }],
      [mov("entrada", 10, em(2026, 12, 2))],
      DEZ,
      JAN,
    );
    expect(divergencias).toEqual([
      { nome: "Midazolam", historico: 10, estoque: 20 },
    ]);
  });
});
