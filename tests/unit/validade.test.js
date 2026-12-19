// Testes da regra de vencimento usada para bloquear saída de lote vencido
// (movements.js → saveMovement). Data de referência fixa para o teste não
// depender do dia em que roda.
import { describe, it, expect } from "vitest";
import { estaVencido } from "../../js/shared/utils.js";

// 18/12/2026, 15h (hora local)
const HOJE = new Date(2026, 11, 18, 15, 0, 0);

describe("estaVencido", () => {
  it("lote com validade ontem está vencido", () => {
    expect(estaVencido("2026-12-17", HOJE)).toBe(true);
  });

  it("lote com validade hoje ainda NÃO está vencido (vale até o fim do dia)", () => {
    expect(estaVencido("2026-12-18", HOJE)).toBe(false);
  });

  it("lote com validade futura não está vencido", () => {
    expect(estaVencido("2027-01-31", HOJE)).toBe(false);
  });

  it("não desloca o dia por fuso (data YYYY-MM-DD lida como local, não UTC)", () => {
    // Às 00h30 de 18/12, validade 18/12 continua válida
    expect(estaVencido("2026-12-18", new Date(2026, 11, 18, 0, 30))).toBe(false);
  });

  it("aceita timestamp numérico", () => {
    const ontem = new Date(2026, 11, 17).getTime();
    expect(estaVencido(ontem, HOJE)).toBe(true);
  });

  it("sem validade ou data inválida não bloqueia (não dá para afirmar vencimento)", () => {
    expect(estaVencido(null, HOJE)).toBe(false);
    expect(estaVencido("", HOJE)).toBe(false);
    expect(estaVencido("não-é-data", HOJE)).toBe(false);
  });
});
