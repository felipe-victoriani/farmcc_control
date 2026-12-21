/**
 * @file medications.js
 * @description Estoque: consulta de saldo, lotes, validade e histórico.
 * Remédio novo e quantidade entram só por Movimentações > Entrada. Aqui dá para
 * corrigir o cadastro e informar o lote de um saldo antigo (saldo inicial).
 */

import {
  dbReadAll,
  dbRead,
  dbCreate,
  dbUpdate,
  dbDelete,
  ajustarEstoque,
  auditLog,
} from "../core/db.js";
import { getSessionProfile } from "../core/auth.js";
import { showToast, confirmDialog } from "../shared/notifications.js";
import { icon } from "../shared/icons.js";
import {
  formatDate,
  formatDateTime,
  snapshotToArray,
  sortBy,
  searchMatch,
  badgeClassLista,
  isControlado,
  classificarValidade,
  textoDiasRestantes,
  diasRestantes,
  classificarEstoque,
  percentualEstoque,
  exportCSV,
  labelTipoMovimento,
  formatNumber,
  debounce,
  generateProtocol,
  friendlyError,
} from "../shared/utils.js";
import {
  calcularLotes,
  calcularLotesDeTodos,
  normalizarLote,
} from "../shared/lotes.js";
import {
  OPCOES_LISTA,
  OPCOES_CATEGORIA,
  opcoesHTML,
  camposMedicamentoHTML,
  lerCamposMedicamento,
  validarCamposMedicamento,
} from "../shared/medication-form.js";

// ============================================================
// RENDER PRINCIPAL DO MÓDULO
// ============================================================

/**
 * Renderiza o módulo de medicamentos no container #app-main.
 * @param {string} [filterLista=''] - Filtro inicial de lista (vindo de rota)
 */
export async function renderMedicationsModule(filterLista = "") {
  const main = document.getElementById("app-main");
  if (!main) return;

  // Guardar o filtro inicial da rota
  initialRouteFilter = filterLista;

  main.innerHTML = buildMedicationsHTML();
  await loadMedications({ lista: filterLista });
  setupMedicationsListeners();
}

function buildMedicationsHTML() {
  const profile = getSessionProfile();
  const canMove = podeMovimentar(profile);

  const isControlledView = initialRouteFilter === "controlado";

  return `
  <section class="module-section" id="section-medications">
    <div class="section-header">
      <div>
        <h1 class="section-title">${isControlledView ? "Medicamentos Controlados" : "Estoque de Medicamentos"}</h1>
        <p class="section-subtitle">${
          isControlledView
            ? "Mesma base do Estoque, filtrada para as Listas A1–C3 da Portaria 344/98"
            : "Saldo, lotes e validades. Para incluir remédio ou quantidade, registre uma entrada."
        }</p>
      </div>
      <div class="section-actions">
        <button class="btn btn-secondary btn-sm" id="btn-recalc-stock" title="Recalcular estoque baseado nas movimentações">
          ${icon("refresh", "icon icon-sm")} Recalcular Estoque
        </button>
        <button class="btn btn-secondary btn-sm" id="btn-export-meds">
          ${icon("download", "icon icon-sm")} Exportar CSV
        </button>
        ${
          canMove
            ? `<a class="btn btn-primary btn-sm" href="#entrada">
          ${icon("plus", "icon icon-sm")} Registrar entrada
        </a>`
            : ""
        }
      </div>
    </div>

    <!-- KPIs -->
    <div class="kpi-grid" id="meds-kpi-grid">
      <div class="kpi-card skeleton-card"><div class="skeleton skeleton-text"></div></div>
      <div class="kpi-card skeleton-card"><div class="skeleton skeleton-text"></div></div>
      <div class="kpi-card skeleton-card"><div class="skeleton skeleton-text"></div></div>
      <div class="kpi-card skeleton-card"><div class="skeleton skeleton-text"></div></div>
    </div>

    <div id="meds-aviso-sem-lote" class="hidden"></div>

    <!-- Filtros -->
    <div class="filter-bar" id="meds-filter-bar">
      <div class="filter-search">
        <label for="med-search" class="sr-only">Buscar medicamento</label>
        ${icon("search", "icon icon-sm filter-search-icon")}
        <input type="search" id="med-search" class="form-input" placeholder="Buscar por nome, DCB, lote...">
      </div>
      <div class="filter-group">
        <select id="filter-lista" class="form-select">
          <option value="">Todas as Listas</option>
          <option value="controlado">Todos os Controlados</option>
          <option value="validade">Validades Próximas (≤90d)</option>
          ${opcoesHTML(OPCOES_LISTA)}
        </select>
        <select id="filter-status" class="form-select">
          <option value="">Todos os Status</option>
          <option value="ativo">Ativo</option>
          <option value="inativo">Inativo</option>
        </select>
        <select id="filter-categoria" class="form-select">
          <option value="">Todas as Categorias</option>
          ${opcoesHTML(OPCOES_CATEGORIA)}
        </select>
        <select id="filter-estoque" class="form-select">
          <option value="">Qualquer Estoque</option>
          <option value="critical">Sem Estoque</option>
          <option value="low">Abaixo do Mínimo</option>
          <option value="ok">Adequado</option>
          <option value="semlote">Saldo sem lote</option>
        </select>
        <button class="btn btn-ghost btn-sm" id="btn-clear-filters">
          ${icon("xClose", "icon icon-sm")} Limpar
        </button>
      </div>
    </div>

    <!-- Tabela -->
    <div class="card">
      <div class="card-body p-0">
        <div class="table-responsive">
          <table class="data-table" id="meds-table">
            <thead>
              <tr>
                <th>Medicamento</th>
                <th>Lista</th>
                <th>Estoque Atual</th>
                <th>Unidade</th>
                <th>Próxima validade</th>
                <th>Categoria</th>
                <th>Status</th>
                <th class="text-right">Ações</th>
              </tr>
            </thead>
            <tbody id="meds-tbody">
              <tr><td colspan="8"><div class="skeleton skeleton-text"></div></td></tr>
            </tbody>
          </table>
        </div>
        <div id="meds-pagination" class="pagination-wrapper"></div>
      </div>
    </div>
  </section>

  <!-- Modal Medicamento -->
  <dialog id="modal-medication" class="modal" aria-modal="true" aria-labelledby="modal-med-title">
    <div class="modal-content modal-lg">
      <div class="modal-header">
        <h2 class="modal-title" id="modal-med-title">Editar cadastro</h2>
        <button type="button" class="btn btn-icon" data-fechar-modal aria-label="Fechar">
          ${icon("xClose", "icon icon-sm")}
        </button>
      </div>
      <form id="form-medication" novalidate>
        <div class="modal-body">
          <p class="form-hint mb-3">A quantidade não muda aqui: ela vem das entradas e saídas em Movimentações.</p>
          <div id="med-campos"></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-fechar-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-med">
            ${icon("check", "icon icon-sm")} Salvar cadastro
          </button>
        </div>
      </form>
    </div>
  </dialog>

  <!-- Modal Saldo inicial -->
  <dialog id="modal-saldo-inicial" class="modal" aria-modal="true" aria-labelledby="modal-saldo-title">
    <div class="modal-content">
      <div class="modal-header">
        <h2 class="modal-title" id="modal-saldo-title">Informar lote do saldo</h2>
        <button type="button" class="btn btn-icon" data-fechar-modal aria-label="Fechar">
          ${icon("xClose", "icon icon-sm")}
        </button>
      </div>
      <form id="form-saldo-inicial" novalidate>
        <div class="modal-body">
          <p class="mb-3" id="saldo-resumo"></p>
          <div class="form-grid form-grid-2">
            <div class="form-group form-col-2">
              <label class="form-label" for="saldo-qtd">Quantas você contou deste lote <span class="required">*</span></label>
              <input type="number" id="saldo-qtd" class="form-input" min="0" step="1" inputmode="numeric">
              <span class="form-hint">Se não encontrou nenhuma na prateleira, coloque 0.</span>
              <span class="form-error" id="err-saldo-qtd"></span>
            </div>
            <div class="form-group">
              <label class="form-label" for="saldo-lote">Lote</label>
              <input type="text" id="saldo-lote" class="form-input" maxlength="50" autocomplete="off">
              <span class="form-error" id="err-saldo-lote"></span>
            </div>
            <div class="form-group">
              <label class="form-label" for="saldo-validade">Validade</label>
              <input type="date" id="saldo-validade" class="form-input">
              <span class="form-error" id="err-saldo-validade"></span>
            </div>
            <div class="form-group form-col-2 hidden" id="saldo-resto-grupo">
              <label class="form-label" for="saldo-resto" id="saldo-resto-label"></label>
              <select id="saldo-resto" class="form-select">
                <option value="manter">É de outro lote, informo depois</option>
                <option value="retirar">Não existe na prateleira, retirar do saldo</option>
              </select>
              <span class="form-error" id="err-saldo-resto"></span>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-fechar-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-saldo">
            ${icon("check", "icon icon-sm")} Salvar saldo
          </button>
        </div>
      </form>
    </div>
  </dialog>

  <!-- Painel Lateral: Histórico -->
  <div id="side-panel-history" class="side-panel" role="complementary" aria-label="Lotes e histórico">
    <div class="side-panel-header">
      <h3 class="side-panel-title">Lotes e histórico</h3>
      <button class="btn btn-icon" id="close-side-panel" aria-label="Fechar painel">
        ${icon("xClose", "icon icon-sm")}
      </button>
    </div>
    <div id="side-panel-content" class="side-panel-body"></div>
  </div>
  <div id="side-panel-overlay" class="side-panel-overlay hidden"></div>
  `;
}

// ============================================================
// CARREGAMENTO E RENDERIZAÇÃO DA TABELA
// ============================================================

/** Medicamentos carregados, cada um com `lotesInfo` (ver shared/lotes.js) */
let medsCache = [];

/** Perfis que registram movimentação (mesmos da regra do banco) */
function podeMovimentar(profile) {
  return [
    "ADMIN",
    "FARMACEUTICO_RT",
    "FARMACEUTICO",
    "TECNICO_FARMACIA",
    "MEDICO_ANESTESISTA",
    "ENFERMEIRO_RT",
  ].includes(profile?.role);
}

/** Perfis que corrigem cadastro e saldo inicial */
function podeEditar(profile) {
  return ["ADMIN", "FARMACEUTICO_RT", "FARMACEUTICO"].includes(profile?.role);
}

/** Filtro inicial da rota (ex: 'controlado' quando acessa /controlados) */
let initialRouteFilter = "";

/**
 * Carrega e renderiza a lista de medicamentos com filtros aplicados.
 * @param {Object} [filters={}]
 */
export async function loadMedications(filters = {}) {
  renderKPIs([]);
  const [rawMeds, rawMovs] = await Promise.all([
    dbReadAll("medications"),
    dbReadAll("movements"),
  ]);
  const all = snapshotToArray(rawMeds);
  const lotes = calcularLotesDeTodos(all, snapshotToArray(rawMovs));
  all.forEach((med) => (med.lotesInfo = lotes.get(med.id)));
  medsCache = all;
  renderKPIs(all);
  renderAvisoSemLote(all);
  applyAndRenderFilters(filters);
}

/** Aviso no topo enquanto houver saldo que nenhuma entrada explica. */
function renderAvisoSemLote(meds) {
  const el = document.getElementById("meds-aviso-sem-lote");
  if (!el) return;
  const n = meds.filter((m) => m.lotesInfo.semLote > 0).length;
  el.className = n ? "alert alert-warning mb-3 aviso-sem-lote" : "hidden";
  el.innerHTML = n
    ? `<span>${n === 1 ? "1 remédio tem" : `${n} remédios têm`} saldo sem lote. Sem o lote, ele não pode sair nem ter a validade acompanhada.</span>
       <button type="button" class="btn btn-secondary btn-sm" id="btn-ver-sem-lote">Mostrar</button>`
    : "";
  document
    .getElementById("btn-ver-sem-lote")
    ?.addEventListener("click", () => {
      document.getElementById("filter-estoque").value = "semlote";
      applyAndRenderFilters();
    });
}

function applyAndRenderFilters(filters = {}) {
  // Atualizar os campos de filtro se forem passados via parâmetro (ANTES de ler)
  if (filters.lista !== undefined && document.getElementById("filter-lista")) {
    document.getElementById("filter-lista").value = filters.lista;
  }

  const search = (
    document.getElementById("med-search")?.value ||
    filters.search ||
    ""
  ).trim();
  const lista =
    document.getElementById("filter-lista")?.value || filters.lista || "";
  const status =
    document.getElementById("filter-status")?.value || filters.status || "";
  const categoria =
    document.getElementById("filter-categoria")?.value ||
    filters.categoria ||
    "";
  const estoque =
    document.getElementById("filter-estoque")?.value || filters.estoque || "";

  let filtered = medsCache.filter((med) => {
    if (
      search &&
      !searchMatch(med.nome, search) &&
      !searchMatch(med.dcb, search) &&
      !med.lotesInfo.comSaldo.some((l) => searchMatch(l.numeroLote, search))
    )
      return false;

    // Tratamento especial para filtros de rota
    if (lista) {
      if (lista === "controlado") {
        // Filtrar apenas medicamentos controlados (Port. 344/98)
        const medLista = med.lista || "normal";
        if (!isControlado(medLista)) return false;
      } else if (lista === "validade") {
        // Filtrar apenas medicamentos com validade próxima ou vencidos (90 dias ou menos)
        const proximo = med.lotesInfo.proximo;
        if (!proximo || diasRestantes(proximo.validade) > 90) return false;
      } else {
        // Filtrar por lista específica
        const medLista = med.lista || "normal";
        if (medLista !== lista) return false;
      }
    }

    if (status && med.status !== status) return false;
    if (categoria && med.categoria !== categoria) return false;
    if (estoque === "semlote") {
      if (med.lotesInfo.semLote <= 0) return false;
    } else if (estoque) {
      const cls = classificarEstoque(med.qtdAtual ?? 0, med.qtdMinima ?? 0);
      if (cls !== estoque) return false;
    }
    return true;
  });

  filtered = sortBy(filtered, "nome");
  // Em Validades, o que vence primeiro vem primeiro
  if (lista === "validade") {
    filtered.sort(
      (a, b) =>
        diasRestantes(a.lotesInfo.proximo?.validade) -
        diasRestantes(b.lotesInfo.proximo?.validade),
    );
  }
  renderMedsTable(filtered);
}

function renderMedsTable(meds) {
  const tbody = document.getElementById("meds-tbody");
  if (!tbody) return;

  const profile = getSessionProfile();
  const canEdit = podeEditar(profile);
  const canDelete =
    profile && ["ADMIN", "FARMACEUTICO_RT"].includes(profile.role);

  if (!meds.length) {
    tbody.innerHTML = `
      <tr><td colspan="8">
        <div class="empty-state">
          ${icon("inbox", "icon icon-xl")}
          <p class="empty-state-title">Nenhum medicamento encontrado</p>
          <p class="empty-state-desc">Ajuste os filtros. Remédio novo é cadastrado ao registrar a entrada.</p>
          ${
            podeMovimentar(profile)
              ? `<a class="btn btn-primary btn-sm empty-state-action" href="#entrada">
            ${icon("plus", "icon icon-sm")} Registrar entrada
          </a>`
              : ""
          }
        </div>
      </td></tr>`;
    return;
  }

  tbody.innerHTML = meds
    .map((med) => {
      const { proximo, comSaldo, semLote } = med.lotesInfo;
      const validadeStatus = classificarValidade(proximo?.validade);
      const outrosLotes = comSaldo.length - 1;
      const validadeClass = {
        expired: "text-danger fw-600",
        urgent: "text-warning fw-600",
        warning: "text-warning",
        ok: "",
      }[validadeStatus];

      const estoqueStatus = classificarEstoque(
        med.qtdAtual ?? 0,
        med.qtdMinima ?? 0,
      );
      const pct = percentualEstoque(med.qtdAtual ?? 0, med.qtdMaxima ?? 100);
      const barClass =
        estoqueStatus === "critical"
          ? "critical"
          : estoqueStatus === "low"
            ? "low"
            : "ok";

      const rowClass =
        validadeStatus === "expired" || estoqueStatus === "critical"
          ? "row-critical"
          : "";

      return `<tr class="${rowClass}" data-med-id="${med.id}">
      <td>
        <div class="cell-primary">${escapeHtml(med.nome)}</div>
        ${med.dcb ? `<div class="cell-secondary">${escapeHtml(med.dcb)}</div>` : ""}
        ${med.concentracao ? `<div class="cell-secondary">${escapeHtml(med.concentracao)}</div>` : ""}
      </td>
      <td><span class="badge ${badgeClassLista(med.lista)}">${med.lista || "—"}</span></td>
      <td>
        <div class="cell-primary">${formatNumber(med.qtdAtual ?? 0)}</div>
        <div class="progress-bar-mini">
          <div class="progress-bar-fill ${barClass}" style="width:${pct}%"></div>
        </div>
        <div class="cell-secondary">mín: ${formatNumber(med.qtdMinima ?? 0)}</div>
        ${semLote > 0 ? `<span class="badge badge-warning badge-sm">${formatNumber(semLote)} sem lote</span>` : ""}
      </td>
      <td>${escapeHtml(med.unidade || "—")}</td>
      <td class="${validadeClass}">
        <div>${proximo ? formatDate(proximo.validade) : "—"}</div>
        ${proximo ? `<div class="cell-secondary">${textoDiasRestantes(diasRestantes(proximo.validade))}</div>` : ""}
        ${proximo?.numeroLote ? `<div class="cell-secondary">Lote ${escapeHtml(proximo.numeroLote)}${outrosLotes > 0 ? ` e mais ${outrosLotes}` : ""}</div>` : ""}
      </td>
      <td>${escapeHtml(labelCategoria(med.categoria))}</td>
      <td>
        <span class="badge ${med.status === "ativo" ? "badge-success" : "badge-neutral"}">
          ${med.status === "ativo" ? "Ativo" : "Inativo"}
        </span>
      </td>
      <td class="text-right">
        <div class="action-group">
          <button class="btn btn-icon btn-ghost" data-action="history" data-id="${med.id}" title="Lotes e histórico" aria-label="Lotes e histórico">
            ${icon("clock", "icon icon-sm")}
          </button>
          ${
            canEdit
              ? `<button class="btn btn-icon btn-ghost" data-action="edit" data-id="${med.id}" title="Editar cadastro" aria-label="Editar cadastro">
            ${icon("edit", "icon icon-sm")}
          </button>`
              : ""
          }
          ${
            canDelete
              ? `<button class="btn btn-icon btn-ghost btn-danger-ghost" data-action="delete" data-id="${med.id}" title="Excluir">
            ${icon("trash2", "icon icon-sm")}
          </button>`
              : ""
          }
        </div>
      </td>
    </tr>`;
    })
    .join("");
}

function renderKPIs(meds) {
  const grid = document.getElementById("meds-kpi-grid");
  if (!grid) return;

  const total = meds.length;
  const ativos = meds.filter((m) => m.status === "ativo").length;
  const semEstoque = meds.filter((m) => (m.qtdAtual ?? 0) <= 0).length;
  const vencendo = meds.filter((m) => {
    const d = diasRestantes(m.lotesInfo.proximo?.validade);
    return d >= 0 && d <= 30;
  }).length;
  const vencidos = meds.filter(
    (m) => diasRestantes(m.lotesInfo.proximo?.validade) < 0,
  ).length;

  grid.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-icon kpi-icon-blue">${icon("package", "icon icon-md")}</div>
      <div class="kpi-body">
        <p class="kpi-label">Total de Itens</p>
        <p class="kpi-value">${total}</p>
        <p class="kpi-sub">${ativos} ativos</p>
      </div>
    </div>
    <div class="kpi-card ${semEstoque > 0 ? "kpi-card-danger" : ""}">
      <div class="kpi-icon kpi-icon-red">${icon("alert", "icon icon-md")}</div>
      <div class="kpi-body">
        <p class="kpi-label">Sem Estoque</p>
        <p class="kpi-value">${semEstoque}</p>
        <p class="kpi-sub">itens críticos</p>
      </div>
    </div>
    <div class="kpi-card ${vencendo > 0 ? "kpi-card-warning" : ""}">
      <div class="kpi-icon kpi-icon-yellow">${icon("expiry", "icon icon-md")}</div>
      <div class="kpi-body">
        <p class="kpi-label">Vencendo em 30d</p>
        <p class="kpi-value">${vencendo}</p>
        <p class="kpi-sub">${vencidos} já vencidos</p>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-icon kpi-icon-purple">${icon("shield", "icon icon-md")}</div>
      <div class="kpi-body">
        <p class="kpi-label">Controlados</p>
        <p class="kpi-value">${meds.filter((m) => isControlado(m.lista)).length}</p>
        <p class="kpi-sub">Port. 344/98</p>
      </div>
    </div>
  `;
}

// ============================================================
// MODAL: EDITAR CADASTRO
// ============================================================

export async function openEditMedicationModal(medId) {
  const med = await dbRead("medications", medId);
  if (!med) {
    showToast("error", "Erro", "Medicamento não encontrado.");
    return;
  }
  document.getElementById("form-medication").dataset.editId = medId;
  document.getElementById("med-campos").innerHTML = camposMedicamentoHTML(
    "med",
    med,
  );
  document.getElementById("modal-medication").showModal();
}

async function saveMedication(form) {
  const profile = getSessionProfile();
  if (!podeEditar(profile)) return;
  const editId = form.dataset.editId;
  if (!validarCamposMedicamento(form, medsCache, editId)) return;

  // Só dados do cadastro: quantidade e status nunca saem daqui, senão um
  // cadastro aberto há minutos sobrescreveria o saldo atual.
  const data = lerCamposMedicamento(form);
  const btn = document.getElementById("btn-save-med");
  btn.disabled = true;
  try {
    await dbUpdate("medications", editId, data);
  } catch (err) {
    showToast("error", "Erro ao salvar", friendlyError(err));
    return;
  } finally {
    btn.disabled = false;
  }

  document.getElementById("modal-medication").close();
  showToast("success", "Cadastro salvo!", data.nome);
  await registrarAuditoria(
    "UPDATE_MEDICATION",
    editId,
    `Medicamento editado: ${data.nome}`,
  );
  await recarregarMantendoFiltros();
}

/** Auditoria nunca bloqueia o fluxo: falha vira aviso no console. */
async function registrarAuditoria(action, recordId, details) {
  const profile = getSessionProfile();
  try {
    await auditLog({
      uid: profile?.uid || "",
      userName: profile?.nome || "",
      action,
      module: "medications",
      recordId,
      details,
    });
  } catch (err) {
    console.warn("Erro ao registrar auditoria:", err);
  }
}

/** Recarrega a lista (os campos de filtro continuam preenchidos na tela). */
async function recarregarMantendoFiltros() {
  try {
    await loadMedications();
  } catch (err) {
    console.error("Erro ao recarregar medicamentos:", err);
  }
}

// ============================================================
// SALDO INICIAL: dar lote e validade a um saldo que já existia
// ============================================================

/** Relê do banco o cadastro e os lotes de um medicamento. */
async function lerMedicamentoComLotes(medId) {
  const [med, rawMovs] = await Promise.all([
    dbRead("medications", medId),
    dbReadAll("movements"),
  ]);
  if (!med) return null;
  const movs = snapshotToArray(rawMovs).filter(
    (m) => m.medicamentoId === medId,
  );
  return { med, movs, info: calcularLotes(med, movs) };
}

async function openSaldoInicialModal(medId) {
  const dados = await lerMedicamentoComLotes(medId);
  if (!dados || dados.info.semLote <= 0) return;
  const { med, info } = dados;
  const form = document.getElementById("form-saldo-inicial");
  form.reset();
  form.querySelectorAll(".form-error").forEach((el) => (el.textContent = ""));
  form.dataset.medId = medId;
  form.dataset.semLote = info.semLote;
  document.getElementById("saldo-resumo").innerHTML =
    `O sistema tem <strong>${formatNumber(info.semLote)} ${escapeHtml(med.unidade || "")}</strong> de <strong>${escapeHtml(med.nome)}</strong> sem lote. Confira na prateleira e informe o que existe.`;
  document.getElementById("saldo-qtd").value = info.semLote;
  document.getElementById("saldo-qtd").max = info.semLote;
  document.getElementById("saldo-lote").value = med.lote || "";
  document.getElementById("saldo-validade").value =
    typeof med.validade === "string" ? med.validade.slice(0, 10) : "";
  atualizarRestoDoSaldo();
  document.getElementById("modal-saldo-inicial").showModal();
}

/** Contou menos que o saldo? Pergunta o que fazer com o resto. */
function atualizarRestoDoSaldo() {
  const semLote = Number(
    document.getElementById("form-saldo-inicial").dataset.semLote,
  );
  const campo = document.getElementById("saldo-qtd");
  const qtd = Number(campo.value);
  const resto = semLote - qtd;
  const mostrar = campo.value !== "" && qtd >= 0 && resto > 0;
  document
    .getElementById("saldo-resto-grupo")
    .classList.toggle("hidden", !mostrar);
  if (mostrar) {
    document.getElementById("saldo-resto-label").textContent =
      resto === 1 ? "E a outra 1?" : `E as outras ${formatNumber(resto)}?`;
  }
}

async function saveSaldoInicial(form) {
  const profile = getSessionProfile();
  if (!podeEditar(profile)) return;
  form.querySelectorAll(".form-error").forEach((el) => (el.textContent = ""));
  const erro = (campo, msg) => {
    document.getElementById(`err-saldo-${campo}`).textContent = msg;
  };

  const medId = form.dataset.medId;
  const semLote = Number(form.dataset.semLote);
  const texto = document.getElementById("saldo-qtd").value;
  const qtd = Number(texto);
  let numeroLote = document.getElementById("saldo-lote").value.trim();
  const validade = document.getElementById("saldo-validade").value;
  const resto = semLote - qtd;
  const retirar =
    resto > 0 && document.getElementById("saldo-resto").value === "retirar";

  if (texto === "" || !Number.isInteger(qtd) || qtd < 0 || qtd > semLote) {
    erro("qtd", `Informe um número inteiro de 0 a ${formatNumber(semLote)}.`);
    return;
  }
  if (qtd > 0 && !numeroLote) erro("lote", "Informe o lote.");
  if (qtd > 0 && !validade) erro("validade", "Informe a validade.");
  if (qtd > 0 && (!numeroLote || !validade)) return;
  if (qtd === 0 && !retirar) {
    erro("resto", "Com 0 contadas, só dá para salvar retirando do saldo.");
    return;
  }

  const btn = document.getElementById("btn-save-saldo");
  btn.disabled = true;
  try {
    const dados = await lerMedicamentoComLotes(medId);
    if (!dados || dados.info.semLote !== semLote) {
      erro(
        "qtd",
        "O saldo mudou enquanto esta tela estava aberta. Feche e abra de novo.",
      );
      return;
    }
    const { med, info } = dados;

    if (qtd > 0) {
      const existente = info.lotes.find(
        (l) => l.chave === normalizarLote(numeroLote),
      );
      if (
        existente?.validade &&
        diasRestantes(existente.validade) !== diasRestantes(validade)
      ) {
        erro(
          "validade",
          `Este lote já está registrado com validade ${formatDate(existente.validade)}.`,
        );
        return;
      }
      if (existente) numeroLote = existente.numeroLote;

      // Entrada marcada como saldo inicial: dá lote ao saldo que JÁ existe,
      // por isso não soma nada em qtdAtual.
      const movId = await dbCreate("movements", {
        tipo: "entrada",
        saldoInicial: true,
        dataHora: new Date().toISOString(),
        protocolo: generateProtocol(),
        medicamentoId: medId,
        medicamentoNome: med.nome,
        medicamentoLista: med.lista || "",
        quantidade: qtd,
        numeroLote,
        validade,
        justificativa: "Saldo inicial: lote informado para saldo já existente",
        registradoPor: profile.uid || "",
        registradoPorNome: profile.nome,
        registradoPorRole: profile.role,
      });
      await registrarAuditoria(
        "INITIAL_STOCK_LOT",
        movId,
        `Saldo inicial de ${med.nome}: ${qtd} no lote ${numeroLote}, validade ${formatDate(validade)}`,
      );
    }

    if (retirar) {
      await ajustarEstoque(medId, -resto, profile.uid || "");
      await registrarAuditoria(
        "ADJUST_STOCK",
        medId,
        `${med.nome}: ${resto} sem lote retirado(s) do saldo (não encontrado na conferência). Saldo de ${med.qtdAtual} para ${med.qtdAtual - resto}`,
      );
    }

    document.getElementById("modal-saldo-inicial").close();
    showToast("success", "Saldo salvo!", med.nome);
  } catch (err) {
    showToast("error", "Erro ao salvar o saldo", friendlyError(err));
  } finally {
    btn.disabled = false;
  }
  await recarregarMantendoFiltros();
  if (
    document.getElementById("side-panel-history")?.classList.contains("open")
  ) {
    await openMedicationHistory(medId);
  }
}

// ============================================================
// EXCLUIR MEDICAMENTO
// ============================================================

export async function deleteMedication(medId) {
  const profile = getSessionProfile();
  if (!profile || !["ADMIN", "FARMACEUTICO_RT"].includes(profile.role)) {
    showToast(
      "error",
      "Sem permissão",
      "Apenas o Administrador ou Farmacêutico RT podem excluir medicamentos.",
    );
    return;
  }

  const med = await dbRead("medications", medId);
  if (!med) return;

  const confirmado = await confirmDialog({
    title: "Excluir medicamento",
    message:
      "Esta ação é irreversível. Todo o histórico de movimentações ficará órfão (sem vínculo a um cadastro ativo).",
    details: [
      { label: "Medicamento", value: med.nome },
      { label: "Lista", value: med.lista || "—" },
      { label: "Estoque atual", value: formatNumber(med.qtdAtual ?? 0) },
    ],
    confirmLabel: "Excluir definitivamente",
    danger: true,
  });
  if (!confirmado) return;

  try {
    await dbDelete("medications", medId);
    await auditLog({
      uid: profile.uid || "",
      userName: profile.nome,
      action: "DELETE_MEDICATION",
      module: "medications",
      recordId: medId,
      details: `Medicamento excluído: ${med.nome}`,
    });
    showToast("success", "Medicamento excluído.", med.nome);
    await recarregarMantendoFiltros();
  } catch (err) {
    showToast("error", "Erro ao excluir", friendlyError(err));
  }
}

// ============================================================
// PAINEL LATERAL: HISTÓRICO
// ============================================================

export async function openMedicationHistory(medId) {
  const panel = document.getElementById("side-panel-history");
  const overlay = document.getElementById("side-panel-overlay");
  const content = document.getElementById("side-panel-content");

  if (!panel || !content) return;

  content.innerHTML = `<div class="skeleton skeleton-text mb-2"></div><div class="skeleton skeleton-text mb-2"></div>`;
  panel.classList.add("open");
  overlay?.classList.remove("hidden");

  try {
    const dados = await lerMedicamentoComLotes(medId);
    if (!dados) {
      content.innerHTML = `<p class="text-danger">Medicamento não encontrado.</p>`;
      return;
    }
    const { med, info } = dados;
    const movs = dados.movs
      .filter((m) => m.status !== "cancelado")
      .sort((a, b) => new Date(b.dataHora || 0) - new Date(a.dataHora || 0))
      .slice(0, 50);

    content.innerHTML = `
      <div class="mb-3">
        <h4 class="fw-600">${escapeHtml(med?.nome || medId)}</h4>
        <p class="text-sm text-muted">Estoque atual: <strong>${formatNumber(med?.qtdAtual ?? 0)}</strong> ${escapeHtml(med?.unidade || "")}</p>
      </div>
      ${lotesHTML(med, info)}
      <h4 class="fw-600 mb-2">Últimas movimentações</h4>
      ${movs.length === 0 ? '<p class="text-sm text-muted">Nenhuma movimentação registrada.</p>' : ""}
      <div class="timeline">
        ${movs
          .map(
            (mov) => `
          <div class="timeline-item timeline-${mov.tipo}">
            <div class="timeline-marker"></div>
            <div class="timeline-content">
              <p class="timeline-title">${mov.saldoInicial ? "Saldo inicial" : labelTipoMovimento(mov.tipo)} — ${formatNumber(mov.quantidade)} ${escapeHtml(med?.unidade || "")}</p>
              <p class="timeline-sub">${formatDateTime(mov.dataHora)}</p>
              ${mov.numeroLote ? `<p class="timeline-sub">📦 Lote: ${escapeHtml(mov.numeroLote)}</p>` : ""}
              ${mov.pacienteNome ? `<p class="timeline-sub">Paciente: ${escapeHtml(mov.pacienteNome)}</p>` : ""}
              ${mov.registradoPorNome ? `<p class="timeline-sub">Por: ${escapeHtml(mov.registradoPorNome)}</p>` : ""}
              ${mov.justificativa ? `<p class="timeline-sub text-muted">${escapeHtml(mov.justificativa)}</p>` : ""}
            </div>
          </div>
        `,
          )
          .join("")}
      </div>
    `;
    content
      .querySelector("[data-informar-lote]")
      ?.addEventListener("click", () => openSaldoInicialModal(medId));
  } catch (err) {
    content.innerHTML = `<p class="text-danger">Erro ao carregar histórico: ${escapeHtml(err.message)}</p>`;
  }
}

/** Lista de lotes do painel lateral, com o saldo sem lote no fim. */
function lotesHTML(med, info) {
  const unidade = escapeHtml(med.unidade || "");
  const linhas = info.comSaldo.map((l) => {
    const cls = {
      expired: "text-danger fw-600",
      urgent: "text-warning fw-600",
      warning: "text-warning",
    }[classificarValidade(l.validade)];
    return `<li class="lote-item">
        <div>
          <div class="cell-primary">${escapeHtml(l.numeroLote)}</div>
          <div class="cell-secondary ${cls || ""}">${l.validade ? `${formatDate(l.validade)}, ${textoDiasRestantes(diasRestantes(l.validade)).toLowerCase()}` : "Sem validade registrada"}</div>
        </div>
        <span class="fw-600">${formatNumber(l.saldo)} ${unidade}</span>
      </li>`;
  });
  if (info.semLote > 0) {
    linhas.push(`<li class="lote-item lote-item-pendente">
        <div>
          <div class="cell-primary">Sem lote</div>
          ${podeEditar(getSessionProfile()) ? `<button type="button" class="btn-link" data-informar-lote>Informar lote</button>` : `<div class="cell-secondary">Peça ao farmacêutico para informar o lote</div>`}
        </div>
        <span class="fw-600">${formatNumber(info.semLote)} ${unidade}</span>
      </li>`);
  }
  return `
    <h4 class="fw-600 mb-2">Lotes em estoque</h4>
    ${linhas.length ? `<ul class="lote-lista">${linhas.join("")}</ul>` : '<p class="text-sm text-muted mb-3">Nenhum lote com saldo.</p>'}
    ${info.excedente > 0 ? `<p class="text-sm text-warning mb-3">Os lotes somam ${formatNumber(info.excedente)} a mais que o estoque atual. Há saída ou perda registrada sem lote.</p>` : ""}`;
}

function closeHistoryPanel() {
  document.getElementById("side-panel-history")?.classList.remove("open");
  document.getElementById("side-panel-overlay")?.classList.add("hidden");
}

// ============================================================
// RECALCULAR ESTOQUE
// ============================================================

/**
 * Recalcula o estoque de todos os medicamentos baseado nas movimentações registradas.
 * Útil para corrigir inconsistências causadas por lotes diferentes.
 */
export async function recalcularEstoqueGeral() {
  const profile = getSessionProfile();
  if (!profile) return;

  // Buscar todos os medicamentos e movimentações e calcular o diff ANTES de
  // pedir confirmação, para que o usuário veja exatamente o que vai mudar.
  const [rawMeds, rawMovs] = await Promise.all([
    dbReadAll("medications"),
    dbReadAll("movements"),
  ]);

  const meds = snapshotToArray(rawMeds);
  const lotes = calcularLotesDeTodos(meds, snapshotToArray(rawMovs));

  const mudancas = [];
  const negativos = [];
  const semEntrada = [];
  for (const med of meds) {
    const calculado = lotes.get(med.id).saldoMovimentos;
    const atual = med.qtdAtual || 0;
    if (calculado < 0) {
      // Mais saídas que entradas no histórico: não há saldo certo a aplicar
      negativos.push(med.nome);
    } else if (calculado < atual) {
      // Saldo digitado no cadastro antigo, sem entrada: baixar aqui apagaria
      // estoque que pode existir. Resolve-se conferindo a prateleira.
      semEntrada.push(med.nome);
    } else if (calculado > atual) {
      mudancas.push({ med, de: atual, para: calculado });
    }
  }

  if (semEntrada.length > 0) {
    showToast(
      "warning",
      `${semEntrada.length} item(ns) com saldo sem entrada`,
      `Não foram alterados: ${semEntrada.slice(0, 5).join(", ")}${semEntrada.length > 5 ? "…" : ""}. Abra "Lotes e histórico" e use "Informar lote".`,
      9000,
    );
  }

  if (negativos.length > 0) {
    showToast(
      "warning",
      `${negativos.length} item(ns) não recalculado(s)`,
      `O histórico tem mais saídas que entradas em: ${negativos.slice(0, 5).join(", ")}${negativos.length > 5 ? "…" : ""}. Registre as entradas que faltam.`,
    );
  }

  if (mudancas.length === 0) {
    if (semEntrada.length || negativos.length) return;
    showToast(
      "info",
      "Nada a recalcular",
      "O estoque já está de acordo com as movimentações registradas.",
    );
    return;
  }

  const detailsPreview = mudancas.slice(0, 12).map((c) => ({
    label: c.med.nome,
    value: `${formatNumber(c.de)} → ${formatNumber(c.para)}`,
  }));
  if (mudancas.length > 12) {
    detailsPreview.push({
      label: "...",
      value: `e mais ${mudancas.length - 12} item(ns)`,
    });
  }

  const confirmacao = await confirmDialog({
    title: "Recalcular estoque",
    message: `${mudancas.length} medicamento(s) terão o estoque atual ajustado com base na soma de entradas/devoluções menos saídas/perdas/descartes. Medicamentos com lotes diferentes são somados em um único total (a rastreabilidade por lote continua no histórico de movimentações).`,
    details: detailsPreview,
    confirmLabel: `Aplicar em ${mudancas.length} medicamento(s)`,
  });
  if (!confirmacao) return;

  try {
    showToast("info", "Recalculando estoque...", "Processando movimentações");

    let contadorAtualizado = 0;
    for (const { med, para } of mudancas) {
      await dbUpdate("medications", med.id, {
        qtdAtual: para,
        atualizadoEm: new Date().toISOString(),
        atualizadoPor: profile.uid,
      });
      contadorAtualizado++;
    }

    await auditLog({
      uid: profile.uid || "",
      userName: profile.nome,
      action: "RECALC_STOCK",
      module: "medications",
      recordId: "ALL",
      details: `Recalculou estoque de ${contadorAtualizado} medicamentos`,
    });

    showToast(
      "success",
      "Estoque recalculado!",
      `${contadorAtualizado} medicamentos atualizados`,
    );

    // Recarregar a lista
    await loadMedications();
  } catch (err) {
    console.error("Erro ao recalcular estoque:", err);
    showToast("error", "Erro!", "Não foi possível recalcular o estoque");
  }
}

// ============================================================
// EXPORTAÇÃO CSV
// ============================================================

export function exportMedicationsCSV() {
  const data = medsCache.map((med) => ({
    Nome: med.nome,
    "DCB/DCI": med.dcb || "",
    Lista: med.lista,
    Categoria: labelCategoria(med.categoria),
    Concentração: med.concentracao || "",
    Apresentação: med.apresentacao || "",
    Lotes: med.lotesInfo.comSaldo
      .map(
        (l) =>
          `${l.numeroLote} (${l.saldo}, val. ${formatDate(l.validade)})`,
      )
      .join(" | "),
    "Saldo sem lote": med.lotesInfo.semLote,
    Fabricante: med.fabricante || "",
    "Próxima validade": med.lotesInfo.proximo
      ? formatDate(med.lotesInfo.proximo.validade)
      : "",
    Unidade: med.unidade,
    "Qtd. Atual": med.qtdAtual ?? 0,
    "Qtd. Mínima": med.qtdMinima ?? 0,
    "Qtd. Máxima": med.qtdMaxima ?? 0,
    "Reg. ANVISA": med.registroAnvisa || "",
    Status: med.status,
  }));
  exportCSV(data, "estoque_medicamentos");
  showToast("success", "CSV exportado!", `${data.length} itens exportados.`);
}

// ============================================================
// EVENT LISTENERS
// ============================================================

function setupMedicationsListeners() {
  // Exportar CSV
  document
    .getElementById("btn-export-meds")
    ?.addEventListener("click", exportMedicationsCSV);

  // Recalcular estoque
  document
    .getElementById("btn-recalc-stock")
    ?.addEventListener("click", recalcularEstoqueGeral);

  // Editar cadastro
  document
    .getElementById("form-medication")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await saveMedication(e.target);
    });

  // Saldo inicial
  document
    .getElementById("form-saldo-inicial")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await saveSaldoInicial(e.target);
    });
  document
    .getElementById("saldo-qtd")
    ?.addEventListener("input", atualizarRestoDoSaldo);

  // Fechar modais deste módulo
  document
    .querySelectorAll("#app-main [data-fechar-modal]")
    .forEach((btn) =>
      btn.addEventListener("click", () => btn.closest("dialog").close()),
    );

  // Fechar painel lateral
  document
    .getElementById("close-side-panel")
    ?.addEventListener("click", closeHistoryPanel);
  document
    .getElementById("side-panel-overlay")
    ?.addEventListener("click", closeHistoryPanel);

  // Ações na tabela (delegação de eventos)
  document
    .getElementById("meds-tbody")
    ?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (action === "edit") await openEditMedicationModal(id);
      if (action === "delete") await deleteMedication(id);
      if (action === "history") await openMedicationHistory(id);
    });

  // Filtros com debounce
  const debouncedFilter = debounce(() => applyAndRenderFilters(), 300);
  document
    .getElementById("med-search")
    ?.addEventListener("input", debouncedFilter);
  document
    .getElementById("filter-lista")
    ?.addEventListener("change", () => applyAndRenderFilters());
  document
    .getElementById("filter-status")
    ?.addEventListener("change", () => applyAndRenderFilters());
  document
    .getElementById("filter-categoria")
    ?.addEventListener("change", () => applyAndRenderFilters());
  document
    .getElementById("filter-estoque")
    ?.addEventListener("change", () => applyAndRenderFilters());

  // Limpar filtros
  document
    .getElementById("btn-clear-filters")
    ?.addEventListener("click", () => {
      document.getElementById("med-search").value = "";
      // Manter o filtro inicial da rota (ex: 'controlado' se estiver na página de controlados)
      document.getElementById("filter-lista").value = initialRouteFilter;
      document.getElementById("filter-status").value = "";
      document.getElementById("filter-categoria").value = "";
      document.getElementById("filter-estoque").value = "";
      applyAndRenderFilters();
    });
}

// ============================================================
// HELPERS
// ============================================================

function labelCategoria(cat) {
  const map = {
    analgesico: "Analgésico",
    anestesico: "Anestésico",
    bloqueador_nm: "Bloqueador Neuromuscular",
    sedativo: "Sedativo",
    antiemetico: "Antiemético",
    antibiotico: "Antibiótico",
    corticoide: "Corticoide",
    outro: "Outro",
  };
  return map[cat] || cat || "—";
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
