/**
 * @file login-page.js
 * @description Comportamento da página de login (index.html).
 * Antes ficava num <script type="module"> inline no HTML.
 */
import { loginUser, redirectIfAuthenticated, resetPassword } from "./auth.js";

// Se já há sessão válida, vai direto para o app
redirectIfAuthenticated();

// Elementos usados mais de uma vez
const form = document.getElementById("form-login");
const errorDiv = document.getElementById("login-error");
const btnLogin = document.getElementById("btn-login");
const btnLoginText = document.getElementById("btn-login-text");
const btnSpinner = document.getElementById("btn-login-spinner");
const emailInput = document.getElementById("login-email");
const passInput = document.getElementById("login-password");
const errEmail = document.getElementById("err-login-email");
const errPass = document.getElementById("err-login-pass");
const modalForgot = document.getElementById("modal-forgot");

/** Mostra (ou limpa, com msg vazia) o erro de um campo e marca aria-invalid. */
function setFieldError(input, errEl, msg) {
  errEl.textContent = msg;
  if (msg) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

/** Liga/desliga o estado de carregamento do botão Entrar. */
function setLoading(on) {
  btnLogin.disabled = on;
  btnLogin.classList.toggle("loading", on);
  btnLoginText.textContent = on ? "Entrando…" : "Entrar";
  btnSpinner.classList.toggle("hidden", !on);
}

// Mostrar/ocultar senha: troca o ícone e informa o estado ao leitor de tela
document.getElementById("btn-toggle-pass")?.addEventListener("click", (e) => {
  const btn = e.currentTarget;
  const mostrar = passInput.type === "password";
  passInput.type = mostrar ? "text" : "password";
  document.getElementById("icon-eye").classList.toggle("hidden", mostrar);
  document.getElementById("icon-eye-off").classList.toggle("hidden", !mostrar);
  btn.setAttribute("aria-pressed", String(mostrar));
  btn.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
});

// Envio do login
form.addEventListener("submit", async (e) => {
  e.preventDefault();

  // Limpa erros anteriores
  errorDiv.classList.add("hidden");
  errorDiv.textContent = "";
  setFieldError(emailInput, errEmail, "");
  setFieldError(passInput, errPass, "");

  const email = emailInput.value.trim();
  const password = passInput.value;

  // Validação local: mensagem junto ao campo e foco nele
  if (!email) {
    setFieldError(emailInput, errEmail, "Informe o e-mail.");
    emailInput.focus();
    return;
  }
  if (!password || password.length < 6) {
    setFieldError(passInput, errPass, "A senha tem no mínimo 6 caracteres.");
    passInput.focus();
    return;
  }

  setLoading(true);
  const result = await loginUser(email, password);

  if (result && (result.success || result.user)) {
    window.location.href = "app.html";
    return;
  }

  // Falhou: volta o botão e mostra o erro geral
  setLoading(false);
  errorDiv.textContent = (result && result.error) || "Falha na autenticação.";
  errorDiv.classList.remove("hidden");

  // Tremida curta no erro, só se o usuário não pediu menos movimento
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    errorDiv.animate(
      [
        { transform: "translateX(-6px)" },
        { transform: "translateX(6px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 300 },
    );
  }
});

// Abrir modal "Esqueci minha senha", já com o e-mail digitado
document.getElementById("btn-forgot")?.addEventListener("click", () => {
  const email = emailInput.value.trim();
  if (email) document.getElementById("forgot-email").value = email;
  document.getElementById("forgot-success").classList.add("hidden");
  document.getElementById("forgot-error").classList.add("hidden");
  modalForgot.showModal();
});

// Fechar modal (X e Cancelar)
document
  .getElementById("close-modal-forgot")
  ?.addEventListener("click", () => modalForgot.close());
document
  .getElementById("cancel-forgot")
  ?.addEventListener("click", () => modalForgot.close());

// Enviar link de redefinição de senha
document.getElementById("btn-send-reset")?.addEventListener("click", async () => {
  const email = document.getElementById("forgot-email").value.trim();
  const errEl = document.getElementById("forgot-error");
  const okEl = document.getElementById("forgot-success");
  errEl.classList.add("hidden");
  okEl.classList.add("hidden");

  if (!email) {
    errEl.textContent = "Informe o e-mail.";
    errEl.classList.remove("hidden");
    return;
  }

  const btn = document.getElementById("btn-send-reset");
  btn.disabled = true;
  btn.textContent = "Enviando…";

  const result = await resetPassword(email);
  btn.disabled = false;
  btn.textContent = "Enviar link";

  if (result.success) {
    okEl.classList.remove("hidden");
    setTimeout(() => modalForgot.close(), 3000);
  } else {
    errEl.textContent = result.error || "Erro ao enviar.";
    errEl.classList.remove("hidden");
  }
});
