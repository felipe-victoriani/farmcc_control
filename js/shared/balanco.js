/**
 * @file balanco.js
 * @description Balanço de controlados por lote (mensal e BSPO).
 * Função pura, usada pelos dois relatórios para o número ser sempre o mesmo.
 */

import { normalizarLote } from "./lotes.js";

const ENTRAM = ["entrada", "devolucao"];
const PERDAS = ["perda", "descarte"];

/** Data da movimentação em ms; sem data, usa quando foi gravada. */
function quando(mov) {
  const t = new Date(mov.dataHora || mov.criadoEm || 0).getTime();
  return Number.isNaN(t) ? 0 : t;
}

const ehControlado = (lista) => !!lista && !["normal", "-"].includes(lista);

/**
 * @typedef {Object} LinhaBalanco
 * @property {Object} med
 * @property {string} lote
 * @property {number} anterior     - saldo no início do período
 * @property {number} saldoInicial - lote informado no período para estoque antigo
 * @property {number} entradas
 * @property {number} saidas
 * @property {number} perdas
 * @property {number} saldo        - saldo no fim do período
 */

/**
 * Monta o balanço do período [inicio, fim). Lista também o lote que ficou
 * parado: ele tem saldo e precisa constar.
 * @param {Object[]} meds - todos os cadastros
 * @param {Object[]} movs - TODO o histórico (o saldo anterior depende dele)
 * @param {Date} inicio
 * @param {Date} fim      - exclusivo (primeiro instante após o período)
 * @returns {{linhas: LinhaBalanco[], divergencias: Array<{nome: string, historico: number, estoque: number}>}}
 */
export function calcularBalanco(meds, movs, inicio, fim) {
  const porId = new Map(meds.map((m) => [m.id, m]));
  const linhas = new Map();
  const historico = new Map(); // saldo de hoje segundo as movimentações

  for (const mov of movs) {
    if (mov.status === "cancelado" || !mov.medicamentoId) continue;
    // Cadastro excluído: o histórico continua valendo, com os dados do registro
    const med = porId.get(mov.medicamentoId) || {
      id: mov.medicamentoId,
      nome: mov.medicamentoNome || "Medicamento excluído",
      lista: mov.medicamentoLista,
    };
    if (!ehControlado(med.lista)) continue;

    // Registros antigos podem trazer vários itens numa movimentação só
    const itens =
      Array.isArray(mov.medications) && mov.medications.length
        ? mov.medications
        : [mov];
    for (const item of itens) {
      const qtd = Number(item.quantidade) || Number(mov.quantidade) || 0;
      const entra = ENTRAM.includes(mov.tipo);
      const perde = PERDAS.includes(mov.tipo);
      if (!qtd || (!entra && !perde && mov.tipo !== "saida")) continue;
      const efeito = entra ? qtd : -qtd;
      historico.set(med.id, (historico.get(med.id) || 0) + efeito);

      const t = quando(mov);
      if (t >= fim.getTime()) continue;

      const chave = `${med.id}|${normalizarLote(item.numeroLote)}`;
      if (!linhas.has(chave)) {
        linhas.set(chave, {
          med,
          lote: String(item.numeroLote ?? "").trim() || "Sem lote",
          anterior: 0,
          saldoInicial: 0,
          entradas: 0,
          saidas: 0,
          perdas: 0,
          saldo: 0,
        });
      }
      const linha = linhas.get(chave);
      linha.saldo += efeito;
      if (t < inicio.getTime()) linha.anterior += efeito;
      else if (mov.saldoInicial) linha.saldoInicial += qtd;
      else if (entra) linha.entradas += qtd;
      else if (perde) linha.perdas += qtd;
      else linha.saidas += qtd;
    }
  }

  return {
    linhas: [...linhas.values()]
      .filter(
        (l) =>
          l.anterior ||
          l.saldoInicial ||
          l.entradas ||
          l.saidas ||
          l.perdas ||
          l.saldo,
      )
      .sort(
        (a, b) =>
          a.med.nome.localeCompare(b.med.nome) || a.lote.localeCompare(b.lote),
      ),
    // Estoque de hoje que o histórico não explica: o balanço sairia errado
    divergencias: meds
      .filter((m) => ehControlado(m.lista))
      .map((m) => ({
        nome: m.nome,
        historico: historico.get(m.id) || 0,
        estoque: Number(m.qtdAtual) || 0,
      }))
      .filter((d) => d.historico !== d.estoque),
  };
}
