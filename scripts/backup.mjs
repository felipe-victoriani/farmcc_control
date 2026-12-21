/**
 * @file backup.mjs
 * @description Backup diário, cifrado e conferido, do banco do FarmaCC.
 *
 *   npm run backup:configurar   prepara tudo e agenda no Windows (uma vez)
 *   npm run backup              faz um backup agora
 *   npm run backup -- --zerar-alerta   aceita a queda de registros apontada
 */

import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { executarBackup, gerarSenha } from "./lib/backup-nucleo.mjs";
import {
  ARQ,
  PASTA,
  comPrazo,
  conectar,
  lerConfig,
} from "./lib/backup-firebase.mjs";

const HORARIO = "12:30";
const args = process.argv.slice(2);

function registrar(texto) {
  const linha = `${new Date().toLocaleString("pt-BR")}  ${texto}`;
  console.log(linha);
  try {
    mkdirSync(PASTA, { recursive: true });
    appendFileSync(ARQ.log, linha + "\n");
  } catch {
    /* sem log não impede o backup */
  }
}

// O sistema lê settings/backup para avisar na tela quando o backup para.
async function gravarSituacao(fb, dados) {
  await comPrazo(
    fb.db.ref("settings/backup").update(dados),
    60,
    "Gravação da situação",
  );
}

async function fazerBackup() {
  let fb;
  try {
    const { senha, pastas } = lerConfig();
    fb = conectar();
    if (args.includes("--zerar-alerta")) {
      await gravarSituacao(fb, { maximos: null, alerta: null });
    }
    const r = await executarBackup({ ...fb, senha, pastas });
    await gravarSituacao(fb, {
      ultimoSucesso: Date.now(),
      arquivo: r.arquivo,
      movimentacoes: r.contagem.movements || 0,
      maximos: r.maximos,
      alerta: r.alerta,
      ultimaFalha: null,
      motivoFalha: null,
    });
    registrar(
      `OK ${r.arquivo} (${(r.bytes / 1024).toFixed(0)} KB, ${r.contagem.movements || 0} movimentações)`,
    );
    if (r.alerta) registrar(`ATENÇÃO ${r.alerta}`);
  } catch (err) {
    registrar(`FALHA ${err.message}`);
    process.exitCode = 1;
    if (fb) {
      await gravarSituacao(fb, {
        ultimaFalha: Date.now(),
        motivoFalha: String(err.message).slice(0, 300),
      }).catch(() => {});
    }
  } finally {
    await fb?.fechar().catch(() => {});
  }
}

// ── Configuração (uma vez por computador) ─────────────────────

function agendarNoWindows() {
  // Valores vão por variável de ambiente: a pasta do projeto tem espaços
  const ps = `
$ErrorActionPreference = 'Stop'
$acao = New-ScheduledTaskAction -Execute $env:FCC_NODE -Argument ('"' + $env:FCC_SCRIPT + '"')
$quando = New-ScheduledTaskTrigger -Daily -At '${HORARIO}'
$regras = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'FarmaCC Backup' -Description 'Backup diario do FarmaCC' -Action $acao -Trigger $quando -Settings $regras -Force | Out-Null
`;
  const r = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(ps, "utf16le").toString("base64"),
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        FCC_NODE: process.execPath,
        FCC_SCRIPT: fileURLToPath(import.meta.url),
      },
    },
  );
  if (r.status !== 0) {
    throw new Error(
      `O Windows recusou o agendamento: ${(r.stderr || r.error?.message || "").trim().slice(0, 400)}`,
    );
  }
}

/** Só o usuário do Windows abre a pasta com a chave e a senha. */
function restringirPasta() {
  if (process.platform !== "win32") return;
  const r = spawnSync(
    "icacls",
    [
      PASTA,
      "/inheritance:r",
      "/grant:r",
      `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)F`,
      "SYSTEM:(OI)(CI)F",
    ],
    { encoding: "utf8" },
  );
  if (r.status !== 0) {
    console.log("⚠️  Não consegui restringir o acesso à pasta. Confira as permissões dela.");
  }
}

async function configurar() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const perguntar = async (t) =>
    (await rl.question(t)).trim().replace(/^["']|["']$/g, "");
  try {
    console.log(`\nBackup do FarmaCC. Tudo fica em: ${PASTA}\n`);
    mkdirSync(ARQ.backups, { recursive: true });
    restringirPasta();

    // 1. Chave
    if (!existsSync(ARQ.chave)) {
      console.log(
        "1) Baixe a chave: Console do Firebase → Configurações do projeto →\n   Contas de serviço → Gerar nova chave privada.\n   Ela dá acesso total ao banco: não mande para ninguém.\n",
      );
      const origem = await perguntar("Arraste o arquivo baixado para cá e tecle Enter: ");
      const fb = conectar(resolve(origem)); // valida antes de copiar
      await fb.fechar();
      copyFileSync(resolve(origem), ARQ.chave);
      console.log("✅ Chave copiada. Apague o arquivo da pasta Downloads.\n");
    }

    // 2. Senha
    if (!existsSync(ARQ.senha)) {
      const senha = gerarSenha();
      writeFileSync(ARQ.senha, senha + "\n", { mode: 0o600 });
      console.log(
        `2) Senha dos backups:\n\n      ${senha}\n\n   ANOTE EM PAPEL e guarde fora deste computador. Se o PC quebrar, sem ela\n   ninguém abre os backups.\n`,
      );
      while (
        (await perguntar("Digite os 4 últimos caracteres para confirmar que anotou: ")).toUpperCase() !==
        senha.slice(-4)
      );
    }

    // 3. Segunda cópia
    console.log(
      "\n3) Segunda cópia, para o caso de o PC quebrar: um pendrive, outra pasta ou\n   uma pasta do OneDrive. Os arquivos vão cifrados.",
    );
    const copia = await perguntar("Caminho da pasta (Enter para não usar): ");
    if (copia) mkdirSync(resolve(copia), { recursive: true });
    else console.log("⚠️  Sem segunda cópia, se este PC quebrar os backups vão junto.");
    writeFileSync(
      ARQ.config,
      JSON.stringify({ copia: copia ? resolve(copia) : null }, null, 2),
    );
  } finally {
    rl.close();
  }

  // 4. Só agenda se o primeiro backup funcionar
  console.log("\nFazendo o primeiro backup...");
  await fazerBackup();
  if (process.exitCode) {
    console.log("\n❌ O backup falhou, então não agendei. Corrija e rode de novo.");
    return;
  }
  if (process.platform === "win32") {
    agendarNoWindows();
    console.log(
      `\n✅ Agendado todo dia às ${HORARIO}. Se o PC estiver desligado, roda quando ligar.`,
    );
  } else {
    console.log("\nFora do Windows, agende você mesmo: npm run backup");
  }
}

try {
  await (args.includes("--configurar") ? configurar() : fazerBackup());
} catch (err) {
  registrar(`FALHA ${err.message}`);
  process.exitCode = 1;
}
