/**
 * @file backup-nucleo.mjs
 * @description Regras do backup, sem Firebase nem tela: cifrar, conferir,
 * decidir o que apagar e o que é motivo de alerta. Coberto por testes.
 */

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const DIAS_GUARDADOS = 30; // um por dia, dos últimos 30 dias com backup
export const MESES_GUARDADOS = 60; // o primeiro de cada mês, por 5 anos

const MARCA = Buffer.from("FARMACC1"); // identifica o arquivo e a versão
const NOME = /^farmacc-(\d{4}-\d{2}-\d{2})_(\d{6})\.fccb$/;

/** Só crescem: se diminuírem, algo apagou histórico. */
const SO_CRESCEM = ["movements", "audit_log"];

// ── Arquivo cifrado ───────────────────────────────────────────
// marca(8) | sal(16) | iv(12) | selo(16) | conteúdo gzip + AES-256-GCM

const derivar = (senha, sal) => scryptSync(senha.trim(), sal, 32);

export function cifrar(objeto, senha) {
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", derivar(senha, sal), iv);
  c.setAAD(MARCA);
  const corpo = Buffer.concat([
    c.update(gzipSync(JSON.stringify(objeto))),
    c.final(),
  ]);
  return Buffer.concat([MARCA, sal, iv, c.getAuthTag(), corpo]);
}

export function decifrar(arquivo, senha) {
  if (arquivo.length < 53 || !arquivo.subarray(0, 8).equals(MARCA)) {
    throw new Error("Este arquivo não é um backup do FarmaCC.");
  }
  const d = createDecipheriv(
    "aes-256-gcm",
    derivar(senha, arquivo.subarray(8, 24)),
    arquivo.subarray(24, 36),
  );
  d.setAAD(MARCA);
  d.setAuthTag(arquivo.subarray(36, 52));
  let aberto;
  try {
    aberto = Buffer.concat([d.update(arquivo.subarray(52)), d.final()]);
  } catch {
    throw new Error("Senha errada ou arquivo danificado.");
  }
  return JSON.parse(gunzipSync(aberto).toString("utf8"));
}

/** Senha aleatória fácil de anotar (sem 0/O, 1/I/L). ~119 bits. */
export function gerarSenha() {
  const letras = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31
  const saida = [];
  while (saida.length < 24) {
    const b = randomBytes(1)[0];
    if (b < 248) saida.push(letras[b % 31]); // 248 = 31 × 8, sem viés
  }
  return saida.join("").match(/.{4}/g).join("-");
}

// ── Nomes e limpeza ───────────────────────────────────────────

export function nomeArquivo(data) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    `farmacc-${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}` +
    `_${p(data.getHours())}${p(data.getMinutes())}${p(data.getSeconds())}.fccb`
  );
}

/**
 * Escolhe os arquivos antigos que podem ser apagados. Mantém o mais novo de
 * cada um dos últimos 30 dias com backup e o primeiro de cada mês por 60 meses.
 * Conta dias COM backup, não dias do calendário: parar de rodar não apaga nada.
 * @param {string[]} nomes - conteúdo da pasta (o que não for backup é ignorado)
 * @returns {string[]}
 */
export function escolherParaApagar(nomes) {
  const backups = nomes.filter((n) => NOME.test(n)).sort();
  const porDia = new Map();
  const porMes = new Map();
  for (const n of backups) {
    const dia = n.match(NOME)[1];
    porDia.set(dia, n); // fica o último do dia
    const mes = dia.slice(0, 7);
    if (!porMes.has(mes)) porMes.set(mes, n); // fica o primeiro do mês
  }
  const manter = new Set([
    ...[...porDia.values()].slice(-DIAS_GUARDADOS),
    ...[...porMes.values()].slice(-MESES_GUARDADOS),
  ]);
  return backups.filter((n) => !manter.has(n));
}

// ── Conferência dos dados ─────────────────────────────────────

/** Quantos registros há em cada parte do banco. */
export function contar(banco) {
  return Object.fromEntries(
    Object.entries(banco || {}).map(([no, v]) => [
      no,
      v && typeof v === "object" ? Object.keys(v).length : 1,
    ]),
  );
}

/**
 * Compara com o maior total já visto. Movimentação e auditoria nunca são
 * apagadas pelo sistema: se caíram, os backups antigos podem ser a única cópia.
 * @returns {string|null} texto do alerta
 */
export function alertaDeQueda(contagem, maximos = {}) {
  const quedas = SO_CRESCEM.filter(
    (no) => (contagem[no] || 0) < (maximos?.[no] || 0),
  ).map((no) => {
    const nome = no === "movements" ? "movimentações" : "registros de auditoria";
    return `${nome} caíram de ${maximos[no]} para ${contagem[no] || 0}`;
  });
  return quedas.length
    ? `Registros sumiram do banco: ${quedas.join("; ")}.`
    : null;
}

export function novosMaximos(contagem, maximos = {}) {
  return Object.fromEntries(
    SO_CRESCEM.map((no) => [
      no,
      Math.max(contagem[no] || 0, maximos?.[no] || 0),
    ]),
  );
}

// ── Execução ──────────────────────────────────────────────────

/** Grava, relê do disco, decifra e compara. Só então o arquivo ganha o nome. */
export function gravarConferido(pasta, nome, cifrado, objeto, senha) {
  mkdirSync(pasta, { recursive: true });
  const provisorio = join(pasta, `${nome}.parcial`);
  writeFileSync(provisorio, cifrado);
  const relido = decifrar(readFileSync(provisorio), senha);
  if (JSON.stringify(relido) !== JSON.stringify(objeto)) {
    unlinkSync(provisorio);
    throw new Error("O arquivo gravado não confere com o banco.");
  }
  renameSync(provisorio, join(pasta, nome));
}

/**
 * Faz um backup completo.
 * @param {Object} p
 * @param {() => Promise<Object|null>} p.lerBanco
 * @param {() => Promise<Object[]>} p.lerContas - contas de login, sem senha
 * @param {string[]} p.pastas - a primeira é a principal; as outras são cópias
 * @param {string} p.senha
 * @param {string} p.projeto
 * @param {Date} [p.agora]
 * @returns {Promise<{arquivo: string, contagem: Object, maximos: Object, alerta: string|null, bytes: number}>}
 */
export async function executarBackup({
  lerBanco,
  lerContas,
  pastas,
  senha,
  projeto,
  agora = new Date(),
}) {
  const banco = await lerBanco();
  if (!banco || !banco.users) {
    // Banco vazio nunca é normal: não grava e, principalmente, não limpa nada
    throw new Error("O banco veio vazio ou sem usuários. Nada foi gravado.");
  }
  const contas = await lerContas();
  const contagem = contar(banco);
  const anterior = banco.settings?.backup?.maximos;
  const queda = alertaDeQueda(contagem, anterior);

  const objeto = { versao: 1, projeto, criadoEm: agora.getTime(), contas, banco };
  const cifrado = cifrar(objeto, senha);
  const nome = nomeArquivo(agora);
  gravarConferido(pastas[0], nome, cifrado, objeto, senha);

  const falhasCopia = [];
  for (const pasta of pastas.slice(1)) {
    try {
      gravarConferido(pasta, nome, cifrado, objeto, senha);
    } catch (err) {
      falhasCopia.push(`A segunda cópia falhou (${err.message}).`);
    }
  }

  // Com registros sumindo, os arquivos antigos ficam todos
  if (!queda) {
    for (const pasta of pastas) {
      try {
        for (const velho of escolherParaApagar(readdirSync(pasta))) {
          unlinkSync(join(pasta, velho));
        }
      } catch {
        /* pasta de cópia fora do ar: já avisado acima */
      }
    }
  }

  return {
    arquivo: nome,
    contagem,
    maximos: novosMaximos(contagem, anterior),
    alerta: [queda, ...falhasCopia].filter(Boolean).join(" ") || null,
    bytes: cifrado.length,
  };
}

/** Divide um nó grande em partes que cabem numa gravação do Firebase. */
export function emPartes(objeto, limite = 4_000_000) {
  const partes = [];
  let atual = {};
  let tamanho = 0;
  for (const [k, v] of Object.entries(objeto)) {
    const t = Buffer.byteLength(JSON.stringify(v)) + k.length;
    if (tamanho + t > limite && Object.keys(atual).length) {
      partes.push(atual);
      atual = {};
      tamanho = 0;
    }
    atual[k] = v;
    tamanho += t;
  }
  if (Object.keys(atual).length) partes.push(atual);
  return partes;
}
