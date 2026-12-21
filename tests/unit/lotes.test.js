// Saldo e validade por lote: base do Estoque, dos alertas e das saídas.
import { describe, it, expect } from "vitest";
import {
  calcularLotes,
  lotesVencendo,
  normalizarLote,
} from "../../js/shared/lotes.js";

const emDias = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const mov = (tipo, quantidade, numeroLote, extra = {}) => ({
  medicamentoId: "m1",
  tipo,
  quantidade,
  numeroLote,
  ...extra,
});

describe("calcularLotes", () => {
  it("separa o saldo de cada lote em vez de repetir o total", () => {
    const r = calcularLotes({ qtdAtual: 20 }, [
      mov("entrada", 10, "A", { validade: emDias(200) }),
      mov("entrada", 10, "B", { validade: emDias(20) }),
    ]);
    expect(r.comSaldo.map((l) => [l.numeroLote, l.saldo])).toEqual([
      ["B", 10],
      ["A", 10],
    ]);
    expect(r.semLote).toBe(0);
    expect(r.proximo.numeroLote).toBe("B");
  });

  it("saída, perda e descarte tiram do lote; devolução repõe", () => {
    const r = calcularLotes({ qtdAtual: 6 }, [
      mov("entrada", 10, "A", { validade: emDias(100) }),
      mov("saida", 3, "A"),
      mov("perda", 1, "A"),
      mov("descarte", 1, "A"),
      mov("devolucao", 1, "A"),
    ]);
    expect(r.comSaldo[0].saldo).toBe(6);
  });

  it("ignora movimentação cancelada", () => {
    const r = calcularLotes({ qtdAtual: 0 }, [
      mov("entrada", 10, "A", { validade: emDias(5), status: "cancelado" }),
    ]);
    expect(r.lotes).toEqual([]);
    expect(r.proximo).toBe(null);
  });

  it("quantidade digitada no cadastro aparece como saldo sem lote", () => {
    const r = calcularLotes({ qtdAtual: 20 }, [mov("entrada", 10, "A")]);
    expect(r.semLote).toBe(10);
    expect(r.saldoMovimentos).toBe(10);
  });

  it("perda antiga sem lote não some: vira excedente", () => {
    const r = calcularLotes({ qtdAtual: 8 }, [
      mov("entrada", 10, "A"),
      mov("perda", 2, null),
    ]);
    expect(r.excedente).toBe(2);
    expect(r.saldoMovimentos).toBe(8);
  });

  it("trata 'ab-1 ' e 'AB-1' como o mesmo lote", () => {
    expect(normalizarLote(" ab-1 ")).toBe("AB-1");
    const r = calcularLotes({ qtdAtual: 7 }, [
      mov("entrada", 10, "AB-1"),
      mov("saida", 3, "ab-1 "),
    ]);
    expect(r.lotes).toHaveLength(1);
    expect(r.lotes[0].saldo).toBe(7);
  });

  it("nunca mostra lote negativo", () => {
    const r = calcularLotes({ qtdAtual: 0 }, [
      mov("entrada", 5, "A"),
      mov("saida", 8, "A"),
    ]);
    expect(r.lotes[0].saldo).toBe(0);
  });
});

describe("lotesVencendo", () => {
  const med = { id: "m1", nome: "X", status: "ativo", qtdAtual: 10 };

  it("avisa lote vencido e a vencer, mais urgente primeiro", () => {
    const r = lotesVencendo(
      [med],
      [
        mov("entrada", 4, "A", { validade: emDias(60) }),
        mov("entrada", 3, "B", { validade: emDias(-2) }),
        mov("entrada", 3, "C", { validade: emDias(400) }),
      ],
    );
    expect(r.map((x) => [x.lote.numeroLote, x.dias])).toEqual([
      ["B", -2],
      ["A", 60],
    ]);
  });

  it("não avisa lote que já acabou nem remédio inativo", () => {
    const movs = [
      mov("entrada", 4, "A", { validade: emDias(5) }),
      mov("saida", 4, "A"),
    ];
    expect(lotesVencendo([{ ...med, qtdAtual: 0 }], movs)).toEqual([]);
    expect(
      lotesVencendo([{ ...med, status: "inativo" }], [movs[0]]),
    ).toEqual([]);
  });

  it("respeita validade gravada em cadastro antigo", () => {
    const r = lotesVencendo([{ ...med, lote: "Z", validade: emDias(10) }], []);
    expect(r[0].lote).toMatchObject({ numeroLote: "Z", saldo: 10 });
  });
});
