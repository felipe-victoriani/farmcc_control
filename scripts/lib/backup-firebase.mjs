/**
 * @file backup-firebase.mjs
 * @description Configuração local e acesso ao Firebase usados pelo backup e
 * pela restauração. Tudo que é segredo fica FORA do projeto (que está no
 * OneDrive e no GitHub): em <usuário>/FarmaCC-Backup.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { initializeApp, cert, deleteApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { getAuth } from "firebase-admin/auth";

export const PASTA =
  process.env.FARMACC_BACKUP_DIR || join(homedir(), "FarmaCC-Backup");
export const ARQ = {
  chave: join(PASTA, "chave-firebase.json"),
  senha: join(PASTA, "senha.txt"),
  config: join(PASTA, "config.json"),
  log: join(PASTA, "backup.log"),
  backups: join(PASTA, "backups"),
};

export function lerConfig() {
  for (const a of [ARQ.chave, ARQ.senha, ARQ.config]) {
    if (!existsSync(a)) {
      throw new Error(
        `Falta ${a}. Rode primeiro: npm run backup:configurar`,
      );
    }
  }
  const config = JSON.parse(readFileSync(ARQ.config, "utf8"));
  return {
    senha: readFileSync(ARQ.senha, "utf8").trim(),
    pastas: [ARQ.backups, config.copia].filter(Boolean),
  };
}

/** Falha em vez de esperar para sempre quando não há internet. */
export function comPrazo(promessa, segundos, oQue) {
  let relogio;
  const prazo = new Promise((_, rejeitar) => {
    relogio = setTimeout(
      () =>
        rejeitar(
          new Error(`${oQue}: sem resposta em ${segundos}s. Verifique a internet.`),
        ),
      segundos * 1000,
    );
  });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
}

export function conectar(arquivoChave = ARQ.chave) {
  const chave = JSON.parse(readFileSync(arquivoChave, "utf8"));
  if (chave.type !== "service_account" || !chave.project_id) {
    throw new Error("O arquivo não é uma chave de conta de serviço do Firebase.");
  }
  const app = initializeApp({
    credential: cert(chave),
    databaseURL:
      process.env.FARMACC_DATABASE_URL ||
      `https://${chave.project_id}-default-rtdb.firebaseio.com`,
  });
  const db = getDatabase(app);
  const auth = getAuth(app);

  return {
    projeto: chave.project_id,
    db,
    auth,
    lerBanco: async () =>
      (await comPrazo(db.ref("/").once("value"), 300, "Leitura do banco")).val(),
    /** Contas de login. Senhas não vêm: na restauração cada um redefine. */
    lerContas: async () => {
      const contas = [];
      let pagina;
      do {
        const r = await comPrazo(
          auth.listUsers(1000, pagina),
          60,
          "Leitura das contas",
        );
        for (const u of r.users) {
          contas.push({
            uid: u.uid,
            email: u.email || null,
            nome: u.displayName || null,
            desativada: u.disabled,
          });
        }
        pagina = r.pageToken;
      } while (pagina);
      return contas;
    },
    fechar: () => deleteApp(app),
  };
}
