/**
 * @file medication-form.js
 * @description Campos do cadastro de medicamento. Usado em dois lugares com o
 * mesmo código: "remédio novo" dentro da Entrada e "Editar" no Estoque.
 * Não tem quantidade, lote nem validade: isso vem sempre de movimentação.
 */

import { escapeHtml, normalizeSearch } from "./utils.js";

/** Listas da Portaria 344/98 oferecidas no cadastro e no filtro. */
export const OPCOES_LISTA = [
  ["A1", "A1 — Entorpecentes"],
  ["A2", "A2 — Entorpecentes (concentrações especiais)"],
  ["A3", "A3 — Psicotrópicos"],
  ["B1", "B1 — Psicotrópicos"],
  ["B2", "B2 — Psicotrópicos anorexígenos"],
  ["C1", "C1 — Outras substâncias"],
  ["C2", "C2 — Retinoicas"],
  ["C3", "C3 — Imunossupressores"],
  ["normal", "Não controlado"],
];

export const OPCOES_CATEGORIA = [
  ["analgesico", "Analgésico"],
  ["anestesico", "Anestésico"],
  ["bloqueador_nm", "Bloqueador Neuromuscular"],
  ["sedativo", "Sedativo"],
  ["antiemetico", "Antiemético"],
  ["antibiotico", "Antibiótico"],
  ["corticoide", "Corticoide"],
  ["outro", "Outro"],
];

const OPCOES_UNIDADE = [
  ["ampola", "Ampola"],
  ["frasco", "Frasco"],
  ["comprimido", "Comprimido"],
  ["capsula", "Cápsula"],
  ["bisnaga", "Bisnaga"],
  ["seringa", "Seringa Preenchida"],
  ["unidade", "Unidade"],
  ["ml", "mL"],
  ["mg", "mg"],
  ["g", "g"],
];

export function opcoesHTML(opcoes, atual = "") {
  return opcoes
    .map(
      ([valor, texto]) =>
        `<option value="${valor}" ${valor === atual ? "selected" : ""}>${texto}</option>`,
    )
    .join("");
}

/**
 * HTML dos campos. Os inputs usam `data-campo` (sem `name`) para não se
 * misturar com o FormData do formulário de movimentação.
 * @param {string} prefixo - prefixo único dos ids
 * @param {Object} [v]     - valores atuais (edição)
 */
export function camposMedicamentoHTML(prefixo, v = {}) {
  const val = (campo, padrao = "") => escapeHtml(String(v[campo] ?? padrao));
  const texto = (campo, rotulo, opts = {}) => `
    <div class="form-group ${opts.classe || ""}">
      <label class="form-label" for="${prefixo}-${campo}">${rotulo}${opts.obrigatorio ? ' <span class="required">*</span>' : ""}</label>
      <input type="${opts.tipo || "text"}" id="${prefixo}-${campo}" data-campo="${campo}" class="form-input"
        ${opts.tipo === "number" ? 'min="0" step="1"' : `maxlength="${opts.max || 100}"`}
        placeholder="${opts.exemplo || ""}" value="${val(campo, opts.padrao)}">
      <span class="form-error" data-erro="${campo}"></span>
    </div>`;
  const selecao = (campo, rotulo, opcoes) => `
    <div class="form-group">
      <label class="form-label" for="${prefixo}-${campo}">${rotulo} <span class="required">*</span></label>
      <select id="${prefixo}-${campo}" data-campo="${campo}" class="form-select">
        <option value="">Selecione...</option>
        ${opcoesHTML(opcoes, v[campo])}
      </select>
      <span class="form-error" data-erro="${campo}"></span>
    </div>`;

  return `
    <div class="form-grid form-grid-2">
      ${texto("nome", "Nome do medicamento", { obrigatorio: true, max: 200, exemplo: "Ex: Fentanila Citrato", classe: "form-col-2" })}
      ${texto("concentracao", "Concentração", { max: 50, exemplo: "Ex: 0,05 mg/mL" })}
      ${texto("apresentacao", "Apresentação", { exemplo: "Ex: Ampola 10 mL" })}
      ${selecao("lista", "Lista (Portaria 344/98)", OPCOES_LISTA)}
      ${selecao("categoria", "Categoria", OPCOES_CATEGORIA)}
      ${selecao("unidade", "Unidade", OPCOES_UNIDADE)}
      ${texto("qtdMinima", "Avisar quando chegar em", { tipo: "number", padrao: 5 })}
    </div>
    <details class="campos-extras">
      <summary>Mais dados (opcional)</summary>
      <div class="form-grid form-grid-2">
        ${texto("dcb", "DCB/DCI", { max: 200, exemplo: "Denominação Comum Brasileira" })}
        ${texto("fabricante", "Fabricante")}
        ${texto("qtdMaxima", "Quantidade máxima", { tipo: "number", padrao: 100 })}
        ${texto("registroAnvisa", "Registro ANVISA", { max: 20, exemplo: "Ex: 1234567890001" })}
        <div class="form-group form-col-2">
          <label class="form-label" for="${prefixo}-observacoes">Observações / Armazenamento</label>
          <textarea id="${prefixo}-observacoes" data-campo="observacoes" class="form-input form-textarea" rows="2" maxlength="500">${val("observacoes")}</textarea>
        </div>
      </div>
    </details>`;
}

/** Lê os campos de dentro de `container`. */
export function lerCamposMedicamento(container) {
  const v = (campo) =>
    container.querySelector(`[data-campo="${campo}"]`)?.value.trim() ?? "";
  const inteiro = (campo, padrao) => {
    const n = parseInt(v(campo), 10);
    return Number.isNaN(n) ? padrao : Math.max(0, n);
  };
  return {
    nome: v("nome"),
    dcb: v("dcb"),
    lista: v("lista"),
    categoria: v("categoria"),
    concentracao: v("concentracao"),
    apresentacao: v("apresentacao"),
    fabricante: v("fabricante"),
    unidade: v("unidade"),
    qtdMinima: inteiro("qtdMinima", 0),
    qtdMaxima: inteiro("qtdMaxima", 100),
    registroAnvisa: v("registroAnvisa"),
    observacoes: v("observacoes"),
  };
}

/** Mesmo remédio = mesmo nome, concentração e apresentação. */
export function chaveMedicamento(m) {
  return [m.nome, m.concentracao, m.apresentacao]
    .map((x) => normalizeSearch(x || "").trim().replace(/\s+/g, " "))
    .join("|");
}

/**
 * Valida e mostra os erros ao lado de cada campo.
 * @param {HTMLElement} container
 * @param {Object[]} existentes - cadastros atuais, para barrar duplicado
 * @param {string|null} [idAtual] - id em edição (não conta como duplicado)
 * @returns {boolean} true se está tudo certo
 */
export function validarCamposMedicamento(container, existentes, idAtual = null) {
  container
    .querySelectorAll("[data-erro]")
    .forEach((el) => (el.textContent = ""));
  const dados = lerCamposMedicamento(container);
  const erros = {};
  if (!dados.nome) erros.nome = "Informe o nome.";
  if (!dados.lista) erros.lista = "Selecione a lista.";
  if (!dados.categoria) erros.categoria = "Selecione a categoria.";
  if (!dados.unidade) erros.unidade = "Selecione a unidade.";
  if (
    dados.nome &&
    existentes.some(
      (m) => m.id !== idAtual && chaveMedicamento(m) === chaveMedicamento(dados),
    )
  ) {
    erros.nome =
      "Já existe um cadastro com este nome, concentração e apresentação.";
  }
  for (const [campo, msg] of Object.entries(erros)) {
    const el = container.querySelector(`[data-erro="${campo}"]`);
    if (el) el.textContent = msg;
  }
  const primeiro = Object.keys(erros)[0];
  if (primeiro) container.querySelector(`[data-campo="${primeiro}"]`)?.focus();
  return !primeiro;
}
