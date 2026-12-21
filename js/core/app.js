/**
 * @file app.js
 * @description Shell principal do FarmaCC Pro.
 * Roteamento hash-based, sidebar, header e footer da aplicação.
 */

import {
  requireAuth,
  logoutUser,
  getSessionProfile,
  currentUserCan,
} from "./auth.js";
import { dbUnlistenAll, dbRead } from "./db.js";
import {
  checkAllAlerts,
  showAlertsModal,
  updateAlertBadges,
  showToast,
  getCriticalAlerts,
  confirmDialog,
} from "../shared/notifications.js";
import { icon } from "../shared/icons.js";
import { formatDate, escapeHtml } from "../shared/utils.js";

// ============================================================
// BOOT
// ============================================================

(async function boot() {
  // Verificar autenticaÃ§Ã£o (redireciona para index.html se nÃ£o logado)
  await requireAuth();

  initOfflineDetection();
  renderSidebar();
  renderHeader();
  renderFooter();
  initInactivityTimer();

  const profile = getSessionProfile();

  // Roteamento inicial
  const primeiraRota = routeTo(location.hash.slice(1) || "dashboard");
  window.addEventListener("hashchange", () =>
    routeTo(location.hash.slice(1) || "dashboard"),
  );

  document
    .getElementById("nav-logout")
    ?.addEventListener("click", async (e) => {
      e.preventDefault();
      await logoutUser();
    });

  // Atualizar rodapé quando configurações mudarem
  document.addEventListener("farmac:refreshFooter", () => renderFooter());

  // Sinalizar que o app está pronto (remove tela de loading em app.html)
  document.dispatchEvent(new CustomEvent("app:ready"));

  // Alertas de validade/estoque na entrada
  try {
    const alerts = await checkAllAlerts();
    updateAlertBadges(alerts.total);
    // Só interrompe o login com um modal quando há algo realmente crítico/urgente —
    // alertas de baixa severidade ficam disponíveis sob demanda (sino no header)
    // para não gerar fadiga de alerta em quem loga várias vezes por plantão.
    // Espera a tela abrir: routeTo fecha qualquer modal aberto e escondia este.
    // Uma vez por sessão, para não repetir a cada recarga da página.
    await primeiraRota;
    if (
      getCriticalAlerts(alerts).length > 0 &&
      !sessionStorage.getItem("farmacc:alertasVistos")
    ) {
      sessionStorage.setItem("farmacc:alertasVistos", "1");
      showAlertsModal(alerts);
    }
  } catch {
    /* silencioso */
  }
})();

// ============================================================
// ROTEADOR
// ============================================================

async function routeTo(route) {
  dbUnlistenAll();
  // Fecha qualquer <dialog> nativo ainda aberto antes de trocar de módulo.
  // Como a navegação troca #app-main via innerHTML, um modal aberto (ex.:
  // "Registrar Entrada") seria removido do DOM sem passar por close() —
  // isso pode deixar o documento preso no estado inert do modal (sem
  // scroll, mesmo depois do conteúdo antigo ter sumido). Também cobre
  // modais fora de #app-main, como o de alertas críticos.
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  setActiveNav(route);
  updateBreadcrumb(route);

  const main = document.getElementById("app-main");
  main.innerHTML = `<div class="loading-spinner">${icon("loading", "icon icon-xl")}</div>`;

  // Verificar permissão de módulo via configuração do Admin
  const profile = getSessionProfile();
  if (profile && !["ADMIN", "FARMACEUTICO_RT"].includes(profile.role)) {
    const { canAccessModule } = await import("../modules/permissions.js");
    const allowed = await canAccessModule(route, profile.role);
    if (!allowed && !["dashboard", "saida", "entrada"].includes(route)) {
      renderUnauthorized();
      return;
    }
  }

  try {
    switch (route) {
      case "dashboard": {
        const { renderDashboard } = await import("../modules/dashboard.js");
        await renderDashboard();
        break;
      }
      case "estoque":
      case "controlados": {
        const { renderMedicationsModule } =
          await import("../modules/medications.js");
        await renderMedicationsModule(
          route === "controlados" ? "controlado" : "",
        );
        break;
      }
      case "movimentacoes":
      case "saida":
      case "entrada": {
        const { renderMovementsModule } =
          await import("../modules/movements.js");
        await renderMovementsModule(route !== "movimentacoes" ? route : "");
        break;
      }
      case "rastreabilidade":
      case "pacientes": {
        const { renderSurgicalDaysModule } =
          await import("../modules/surgical_days.js");
        await renderSurgicalDaysModule();
        break;
      }
      case "validades": {
        const { renderMedicationsModule } =
          await import("../modules/medications.js");
        await renderMedicationsModule("validade");
        break;
      }
      case "residuos": {
        const { renderResiduesModule } = await import("../modules/residues.js");
        await renderResiduesModule();
        break;
      }
      case "relatorios": {
        if (!currentUserCan("view_reports")) {
          renderUnauthorized();
          return;
        }
        const { renderReportsModule } = await import("../modules/reports.js");
        await renderReportsModule();
        break;
      }
      case "instrumentais": {
        const { renderInstrumentsModule } =
          await import("../modules/instruments.js");
        await renderInstrumentsModule();
        break;
      }
      case "conformidade":
      case "compliance": {
        const { renderComplianceModule } =
          await import("../modules/compliance.js");
        await renderComplianceModule();
        break;
      }
      case "auditoria": {
        if (!currentUserCan("view_audit")) {
          renderUnauthorized();
          return;
        }
        const { renderAuditModule } = await import("../modules/audit.js");
        await renderAuditModule();
        break;
      }
      case "configuracoes": {
        if (!currentUserCan("edit_settings")) {
          renderUnauthorized();
          return;
        }
        const { renderSettingsModule } = await import("../modules/settings.js");
        await renderSettingsModule();
        break;
      }
      case "usuarios": {
        if (!currentUserCan("manage_users")) {
          renderUnauthorized();
          return;
        }
        const { renderUsersModule } = await import("../modules/users.js");
        await renderUsersModule();
        break;
      }
      case "permissoes": {
        if (!currentUserCan("manage_users")) {
          renderUnauthorized();
          return;
        }
        const { renderPermissionsModule } =
          await import("../modules/permissions.js");
        await renderPermissionsModule();
        break;
      }
      default: {
        const { renderDashboard } = await import("../modules/dashboard.js");
        await renderDashboard();
      }
    }
  } catch (err) {
    main.innerHTML = `<div class="alert alert-danger">Erro ao carregar módulo: ${escapeHtml(err.message)}</div>`;
    console.error("[router]", err);
  }
}

function renderUnauthorized() {
  document.getElementById("app-main").innerHTML = `
    <div class="empty-state mt-8">
      ${icon("lock", "icon icon-xl text-warning")}
      <p class="empty-state-title">Acesso Restrito</p>
      <p class="empty-state-desc">Você não tem permissão para acessar este módulo.</p>
    </div>
  `;
}

// ============================================================
// SIDEBAR
// ============================================================

const NAV_ITEMS = [
  {
    id: "dashboard",
    label: "Dashboard",
    iconName: "dashboard",
    hash: "dashboard",
  },
  { id: "estoque", label: "Estoque", iconName: "pill", hash: "estoque" },
  {
    id: "movimentacoes",
    label: "Movimentações",
    iconName: "movements",
    hash: "movimentacoes",
  },
  {
    id: "controlados",
    label: "Controlados",
    iconName: "lock",
    hash: "controlados",
  },
  {
    id: "pacientes",
    label: "Dias Cirúrgicos",
    iconName: "patients",
    hash: "pacientes",
  },
  {
    id: "validades",
    label: "Validades",
    iconName: "expiry",
    hash: "validades",
    badge: "nav-badge-validades",
  },
  { id: "residuos", label: "Resíduos", iconName: "waste", hash: "residuos" },
  {
    id: "instrumentais",
    label: "Instrumentais",
    iconName: "clipboard",
    hash: "instrumentais",
  },
  {
    id: "relatorios",
    label: "Relatórios",
    iconName: "reports",
    hash: "relatorios",
    permission: "view_reports",
  },
  {
    id: "conformidade",
    label: "Conformidade",
    iconName: "compliance",
    hash: "conformidade",
  },
  {
    id: "auditoria",
    label: "Auditoria",
    iconName: "audit",
    hash: "auditoria",
    permission: "view_audit",
  },
  {
    id: "configuracoes",
    label: "Configurações",
    iconName: "settings",
    hash: "configuracoes",
    permission: "edit_settings",
  },
  {
    id: "usuarios",
    label: "Usuários",
    iconName: "users",
    hash: "usuarios",
    permission: "manage_users",
  },
  {
    id: "permissoes",
    label: "Permissões",
    iconName: "lock",
    hash: "permissoes",
    permission: "manage_users",
  },
];

function renderSidebar() {
  const sidebar = document.getElementById("app-sidebar");
  if (!sidebar) return;

  const profile = getSessionProfile();

  // Sidebar sempre inicia colapsada (expande ao passar o mouse)
  document.querySelector(".app-layout")?.classList.add("sidebar-collapsed");

  const items = NAV_ITEMS.filter(
    (item) => !item.permission || currentUserCan(item.permission),
  );

  const navHTML = items
    .map(
      (item) => `
    <li>
      <a href="#${item.hash}" class="nav-item" id="nav-${item.id}" role="menuitem" data-tooltip="${escapeHtml(item.label)}">
        <span class="nav-item-icon">${icon(item.iconName, "icon icon-sm")}</span>
        <span class="nav-label">${escapeHtml(item.label)}</span>
        ${item.badge ? `<span class="nav-badge hidden" id="${item.badge}"></span>` : ""}
      </a>
    </li>
  `,
    )
    .join("");

  sidebar.innerHTML = `
    <div class="sidebar-logo">
      <div class="sidebar-logo-icon">
        ${icon("hospital", "icon icon-sm")}
      </div>
      <div class="sidebar-logo-text">
        <span class="sidebar-logo-name">FarmaCC Pro</span>
      </div>
    </div>

    <div class="sidebar-user">
      <div class="user-avatar">${escapeHtml((profile?.nome || "U").charAt(0).toUpperCase())}</div>
      <div class="user-info">
        <p class="user-name truncate">${escapeHtml(profile?.nome || "—")}</p>
        <p class="user-role">${escapeHtml(labelRole(profile?.role))}</p>
      </div>
    </div>

    <nav class="sidebar-nav" aria-label="Navegação principal">
      <ul role="menu">
        ${navHTML}
        <li class="nav-divider"></li>
        <li>
          <button class="nav-item nav-item-danger" id="nav-logout" role="menuitem">
            <span class="nav-item-icon">${icon("logout", "icon icon-sm")}</span>
            <span class="nav-label">Sair</span>
          </button>
        </li>
      </ul>
    </nav>
  `;
}

function setActiveNav(route) {
  document
    .querySelectorAll(".nav-item")
    .forEach((el) => el.classList.remove("active"));
  const active = document.getElementById(`nav-${route}`);
  if (active) active.classList.add("active");
}

// ============================================================
// HEADER
// ============================================================

function renderHeader() {
  const header = document.getElementById("app-header");
  if (!header) return;

  header.innerHTML = `
    <div class="header-left" style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
      <button id="btn-mobile-menu" aria-label="Abrir menu">
        ${icon("menu", "icon icon-sm")}
      </button>
      <nav class="header-breadcrumb" id="app-breadcrumb" aria-label="Caminho de navegação">
        <span class="breadcrumb-item current">Dashboard</span>
      </nav>
    </div>
    <div class="header-right">
      <div id="offline-indicator" class="hidden">
        ${icon("wifiOff", "icon icon-sm text-danger")} Offline
      </div>
      <button class="header-alerts-btn" id="btn-alerts" aria-label="Alertas">
        ${icon("bell", "icon icon-sm")}
        <span id="alert-count-badge" class="alerts-badge hidden">0</span>
      </button>
      <div class="header-date">${formatDate(Date.now())}</div>
    </div>
  `;

  // Mobile drawer — hambúrguer
  document.getElementById("btn-mobile-menu")?.addEventListener("click", () => {
    const sidebar = document.querySelector(".sidebar");
    const overlay = document.getElementById("sidebar-overlay");
    sidebar?.classList.toggle("mobile-open");
    overlay?.classList.toggle("visible");
  });

  document.getElementById("sidebar-overlay")?.addEventListener("click", () => {
    document.querySelector(".sidebar")?.classList.remove("mobile-open");
    document.getElementById("sidebar-overlay")?.classList.remove("visible");
  });

  // Fechar sidebar ao navegar no mobile
  document.querySelector(".sidebar-nav")?.addEventListener("click", (e) => {
    if (e.target.closest("a, button") && window.innerWidth <= 768) {
      document.querySelector(".sidebar")?.classList.remove("mobile-open");
      document.getElementById("sidebar-overlay")?.classList.remove("visible");
    }
  });

  document.getElementById("btn-alerts")?.addEventListener("click", async () => {
    const alerts = await checkAllAlerts();
    showAlertsModal(alerts);
  });
}

const ROUTE_LABELS = {
  dashboard: "Dashboard",
  estoque: "Estoque",
  movimentacoes: "Movimentações",
  controlados: "Controlados",
  pacientes: "Dias Cirúrgicos",
  validades: "Validades",
  residuos: "Resíduos",
  relatorios: "Relatórios",
  conformidade: "Conformidade",
  auditoria: "Auditoria",
  instrumentais: "Instrumentais Cirúrgicos",
  permissoes: "Permissões por Perfil",
  configuracoes: "Configurações",
  usuarios: "Usuários",
};

function updateBreadcrumb(route) {
  const bc = document.getElementById("app-breadcrumb");
  if (!bc) return;
  const label = ROUTE_LABELS[route] || route;
  bc.innerHTML =
    route === "dashboard"
      ? `<span class="breadcrumb-item current">Dashboard</span>`
      : `<a href="#dashboard" class="breadcrumb-item">Dashboard</a><span class="breadcrumb-sep">/</span><span class="breadcrumb-item current">${escapeHtml(label)}</span>`;
}

// ============================================================
// FOOTER
// ============================================================

async function renderFooter() {
  const footer = document.getElementById("app-footer");
  if (!footer) return;
  try {
    const s = (await dbRead("settings", "main").catch(() => ({}))) || {};

    // Todos os dados institucionais cadastrados em Configurações — antes só
    // nome e RT/CRF apareciam aqui, e endereço/CNPJ/CNES/ANVISA não tinham
    // nenhum lugar visível no sistema além do próprio formulário de edição.
    const leftParts = [
      escapeHtml(s.institutionName || "FarmaCC Pro"),
      s.address ? escapeHtml(s.address) : null,
      s.cnpj ? `CNPJ: ${escapeHtml(s.cnpj)}` : null,
      s.cnes ? `CNES: ${escapeHtml(s.cnes)}` : null,
      s.anvisaNumber ? `ANVISA: ${escapeHtml(s.anvisaNumber)}` : null,
    ].filter(Boolean);

    footer.innerHTML = `
      <div class="footer-left" title="${escapeHtml(leftParts.join(" · "))}">
        ${leftParts.map((p) => `<span>${p}</span>`).join('<span class="footer-sep">·</span>')}
      </div>
      <div class="footer-right">
        ${s.responsavelTecnico ? `<span>RT: ${escapeHtml(s.responsavelTecnico)} — CRF: ${escapeHtml(s.crfNumero || "—")}</span><span class="footer-sep">·</span>` : ""}
        <a href="docs/documentacao-tecnica.html" target="_blank" rel="noopener noreferrer" class="footer-link footer-docs-link">
          ${icon("clipboard", "icon icon-sm")}
          <span>Documentação técnica e conformidade</span>
        </a>
        <span class="footer-sep">·</span>
        <span>v1.0 · Port. 344/98 · RDC 222/2018</span>
      </div>
    `;
  } catch {
    /* silencioso */
  }
}

// ============================================================
// OFFLINE DETECTION
// ============================================================

function initOfflineDetection() {
  const indicator = document.getElementById("offline-indicator");
  const banner = document.getElementById("offline-banner");

  function update() {
    const offline = !navigator.onLine;
    indicator?.classList.toggle("hidden", !offline);
    banner?.classList.toggle("hidden", !offline);
  }

  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

// ============================================================
// INATIVIDADE (15 min, com aviso de 1 min antes de encerrar)
// ============================================================

let inactivityTimer;
let inactivityWarningTimer;
let inactivityWarningModal;
const INACTIVITY_MS = 15 * 60 * 1000;
const INACTIVITY_WARNING_MS = 60 * 1000; // avisa 1 min antes de encerrar

function initInactivityTimer() {
  const clearAll = () => {
    clearTimeout(inactivityTimer);
    clearTimeout(inactivityWarningTimer);
  };

  const reset = () => {
    // Enquanto o aviso estiver aberto, qualquer atividade deve ser tratada
    // pelo próprio botão "Continuar conectado" do modal, não silenciosamente.
    if (inactivityWarningModal) return;
    clearAll();
    inactivityWarningTimer = setTimeout(
      showInactivityWarning,
      INACTIVITY_MS - INACTIVITY_WARNING_MS,
    );
  };

  ["mousemove", "keydown", "click", "scroll", "touchstart"].forEach((ev) =>
    document.addEventListener(ev, reset, { passive: true }),
  );
  reset();
}

function showInactivityWarning() {
  document.getElementById("inactivity-warning-modal")?.remove();

  const modal = document.createElement("dialog");
  modal.id = "inactivity-warning-modal";
  modal.className = "modal";
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "inactivity-warning-title");
  modal.innerHTML = `
    <div class="modal-content modal-sm">
      <div class="modal-header" style="background:var(--color-warning-dim)">
        <h2 class="modal-title" id="inactivity-warning-title" style="color:var(--color-warning)">Sessão prestes a expirar</h2>
      </div>
      <div class="modal-body">
        <p>Por inatividade, sua sessão será encerrada em <strong id="inactivity-countdown">60</strong> segundos.</p>
        <p class="text-sm text-muted mt-2">Se você estiver preenchendo um formulário, salve antes que o tempo acabe — o conteúdo não preenchido será perdido.</p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" id="btn-continue-session">Continuar conectado</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.showModal();
  inactivityWarningModal = modal;

  let secondsLeft = INACTIVITY_WARNING_MS / 1000;
  const countdownEl = modal.querySelector("#inactivity-countdown");
  const countdownInterval = setInterval(() => {
    secondsLeft--;
    if (countdownEl) countdownEl.textContent = String(Math.max(secondsLeft, 0));
    if (secondsLeft <= 0) clearInterval(countdownInterval);
  }, 1000);

  const finalTimeout = setTimeout(async () => {
    clearInterval(countdownInterval);
    modal.close();
    modal.remove();
    inactivityWarningModal = null;
    showToast("warning", "Sessão encerrada por inatividade.");
    await logoutUser();
  }, INACTIVITY_WARNING_MS);

  modal
    .querySelector("#btn-continue-session")
    ?.addEventListener("click", () => {
      clearInterval(countdownInterval);
      clearTimeout(finalTimeout);
      modal.close();
      modal.remove();
      inactivityWarningModal = null;
      inactivityWarningTimer = setTimeout(
        showInactivityWarning,
        INACTIVITY_MS - INACTIVITY_WARNING_MS,
      );
    });
}

// ============================================================
// HELPERS
// ============================================================

function labelRole(role) {
  return (
    {
      ADMIN: "Administrador",
      FARMACEUTICO_RT: "Farmacêutico RT",
      FARMACEUTICO: "Farmacêutico",
      TECNICO_FARMACIA: "Técnico em Farmácia",
      MEDICO_ANESTESISTA: "Médico / Anestesista",
      ENFERMEIRO_RT: "Enfermeiro RT",
      GESTOR: "Gestor",
    }[role] ||
    role ||
    "—"
  );
}
