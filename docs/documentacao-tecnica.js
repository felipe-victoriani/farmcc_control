// Documentação técnica: botão "Imprimir / salvar em PDF".
// Fica em arquivo próprio (sem script inline no HTML).
document.getElementById("btn-print-doc")?.addEventListener("click", () => {
  window.print();
});
