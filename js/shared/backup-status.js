/**
 * @file backup-status.js
 * @description Traduz settings/backup (gravado por scripts/backup.mjs) em
 * situação para a tela. O backup roda fora do navegador; aqui só se avisa.
 */

/** Tolera um fim de semana com o computador desligado. */
export const DIAS_SEM_BACKUP = 3;

/**
 * @param {Object|null} b - conteúdo de settings/backup
 * @param {number} [agora]
 * @returns {{ok: boolean, titulo: string, texto: string}}
 */
export function situacaoBackup(b, agora = Date.now()) {
  if (!b?.ultimoSucesso) {
    return {
      ok: false,
      titulo: "O backup automático ainda não foi configurado",
      texto: b?.motivoFalha
        ? `A última tentativa falhou: ${b.motivoFalha}`
        : "Se os dados forem perdidos, não há como recuperar.",
    };
  }
  const quando = new Date(b.ultimoSucesso).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
  const dias = Math.floor((agora - b.ultimoSucesso) / 86400000);
  if (dias >= DIAS_SEM_BACKUP) {
    return {
      ok: false,
      titulo: `Sem backup há ${dias} dias`,
      texto: `Último: ${quando}.${b.motivoFalha ? ` Falha: ${b.motivoFalha}` : " Verifique se o computador do backup está ligado."}`,
    };
  }
  if (b.alerta) {
    return { ok: false, titulo: "Atenção no backup", texto: b.alerta };
  }
  return {
    ok: true,
    titulo: "Backup em dia",
    texto: `Último: ${quando}, com ${b.movimentacoes ?? 0} movimentações.`,
  };
}
