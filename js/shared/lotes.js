/**
 * @file lotes.js
 * @description Fonte única do saldo e da validade POR LOTE.
 *
 * O cadastro (medications) guarda só o saldo total (qtdAtual). Lote e validade
 * existem apenas nas movimentações, então tudo que mostra ou alerta por lote
 * (Estoque, Validades, painel, saídas, relatórios) precisa calcular daqui.
 * Funções puras: não acessam banco nem tela.
 */

import { diasRestantes } from "./utils.js";

const TIPOS_ENTRAM = ["entrada", "devolucao"];
const TIPOS_SAEM = ["saida", "perda", "descarte"];

/** Chave de comparação: "ab-1 " e "AB-1" são o mesmo lote. */
export function normalizarLote(lote) {
  return String(lote ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

/** Efeito da movimentação no saldo: positivo entra, negativo sai. */
function efeitoNoSaldo(mov) {
  const qtd = Number(mov.quantidade) || 0;
  if (TIPOS_ENTRAM.includes(mov.tipo)) return qtd;
  if (TIPOS_SAEM.includes(mov.tipo)) return -qtd;
  return 0;
}

/** Validade mais próxima primeiro; sem validade por último. */
function porValidade(a, b) {
  return diasRestantes(a.validade) - diasRestantes(b.validade);
}

/**
 * @typedef {Object} Lote
 * @property {string} chave      - lote normalizado
 * @property {string} numeroLote - como foi digitado na primeira entrada
 * @property {string|number|null} validade
 * @property {number} saldo      - nunca negativo
 */

/**
 * Calcula os lotes de UM medicamento.
 * @param {Object} med  - cadastro (usa qtdAtual e, em dados antigos, lote/validade)
 * @param {Object[]} movs - movimentações deste medicamento (canceladas são ignoradas)
 * @returns {{
 *   lotes: Lote[],          // todos, inclusive zerados, por validade
 *   comSaldo: Lote[],       // só os que têm saldo
 *   semLote: number,        // saldo do cadastro que nenhum lote explica
 *   excedente: number,      // quanto os lotes somam ALÉM do saldo do cadastro
 *   saldoMovimentos: number,// entradas - saídas de todo o histórico
 *   proximo: (Lote|null)    // lote com saldo que vence primeiro
 * }}
 */
export function calcularLotes(med, movs) {
  const mapa = new Map();
  let saldoMovimentos = 0;

  for (const mov of movs) {
    if (mov.status === "cancelado") continue;
    const efeito = efeitoNoSaldo(mov);
    saldoMovimentos += efeito;

    const chave = normalizarLote(mov.numeroLote);
    if (!chave) continue;
    if (!mapa.has(chave)) {
      mapa.set(chave, {
        chave,
        numeroLote: String(mov.numeroLote).trim(),
        validade: null,
        saldo: 0,
      });
    }
    const lote = mapa.get(chave);
    lote.saldo += efeito;
    // Só a entrada define a validade. Se houver duas diferentes para o mesmo
    // lote (dado antigo), vale a mais próxima: o alerta erra para o lado seguro.
    if (
      mov.tipo === "entrada" &&
      mov.validade &&
      (!lote.validade ||
        diasRestantes(mov.validade) < diasRestantes(lote.validade))
    ) {
      lote.validade = mov.validade;
    }
  }

  const lotes = [...mapa.values()]
    .map((l) => ({ ...l, saldo: Math.max(0, l.saldo) }))
    .sort(porValidade);
  const comSaldo = lotes.filter((l) => l.saldo > 0);
  const soma = comSaldo.reduce((s, l) => s + l.saldo, 0);
  const saldoCadastro = Number(med?.qtdAtual) || 0;
  const semLote = Math.max(0, saldoCadastro - soma);

  // Cadastros antigos podem ter validade gravada neles mesmos: vale para o
  // saldo que nenhum lote explica.
  const candidatos = [...comSaldo];
  if (semLote > 0 && med?.validade) {
    candidatos.push({
      chave: "",
      numeroLote: med.lote || "",
      validade: med.validade,
      saldo: semLote,
    });
  }
  const comValidade = candidatos.filter((l) => l.validade).sort(porValidade);

  return {
    lotes,
    comSaldo,
    semLote,
    excedente: Math.max(0, soma - saldoCadastro),
    saldoMovimentos,
    proximo: comValidade[0] || null,
    comValidade,
  };
}

/**
 * Calcula os lotes de vários medicamentos de uma vez.
 * @param {Object[]} meds
 * @param {Object[]} movs - todas as movimentações
 * @returns {Map<string, ReturnType<typeof calcularLotes>>} por id do medicamento
 */
export function calcularLotesDeTodos(meds, movs) {
  const porMed = new Map();
  for (const mov of movs) {
    if (!porMed.has(mov.medicamentoId)) porMed.set(mov.medicamentoId, []);
    porMed.get(mov.medicamentoId).push(mov);
  }
  return new Map(
    meds.map((med) => [med.id, calcularLotes(med, porMed.get(med.id) || [])]),
  );
}

/**
 * Lista os lotes com saldo que vencem em até `limiteDias` (inclui vencidos),
 * do mais urgente para o menos. Ignora medicamentos inativos.
 * @returns {Array<{med: Object, lote: Lote, dias: number}>}
 */
export function lotesVencendo(meds, movs, limiteDias = 90) {
  const infos = calcularLotesDeTodos(meds, movs);
  const lista = [];
  for (const med of meds) {
    if (med.status === "inativo") continue;
    for (const lote of infos.get(med.id).comValidade) {
      const dias = diasRestantes(lote.validade);
      if (dias <= limiteDias) lista.push({ med, lote, dias });
    }
  }
  return lista.sort((a, b) => a.dias - b.dias);
}
