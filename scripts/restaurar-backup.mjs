/**
 * @file restaurar-backup.mjs
 * @description Abre um backup, compara com o banco e, só se pedido, restaura.
 *
 *   npm run backup:restaurar -- <arquivo.fccb>               só confere
 *   npm run backup:restaurar -- <arquivo.fccb> --restaurar   troca o banco
 *
 * Em outro computador, a senha anotada é pedida na hora.
 */

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import {
  contar,
  decifrar,
  emPartes,
  executarBackup,
} from "./lib/backup-nucleo.mjs";
import { ARQ, comPrazo, conectar } from "./lib/backup-firebase.mjs";

const args = process.argv.slice(2);
const arquivo = args.find((a) => !a.startsWith("--"));
const restaurar = args.includes("--restaurar");

const perguntar = async (t) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const r = (await rl.question(t)).trim();
  rl.close();
  return r;
};

/** Compara sem depender da ordem das chaves. */
const ordenado = (v) =>
  v && typeof v === "object"
    ? Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, ordenado(v[k])]),
      )
    : v;
const igual = (a, b) =>
  JSON.stringify(ordenado(a ?? null)) === JSON.stringify(ordenado(b ?? null));

let fb;
try {
  if (!arquivo) {
    throw new Error(
      "Informe o arquivo: npm run backup:restaurar -- caminho\\do\\arquivo.fccb",
    );
  }
  const conteudo = readFileSync(arquivo);
  let senha = existsSync(ARQ.senha) ? readFileSync(ARQ.senha, "utf8").trim() : null;
  senha ??= (await perguntar("Senha do backup: ")).toUpperCase();
  const backup = decifrar(conteudo, senha);

  console.log(`\n✅ Arquivo íntegro. Projeto ${backup.projeto}, feito em ${new Date(backup.criadoEm).toLocaleString("pt-BR")}.`);
  console.log(`   Contas de login: ${backup.contas.length}`);

  fb = conectar();
  if (fb.projeto !== backup.projeto) {
    throw new Error(
      `Este backup é do projeto ${backup.projeto}, mas a chave é do ${fb.projeto}.`,
    );
  }
  const atual = (await fb.lerBanco()) || {};
  const noBackup = contar(backup.banco);
  const noBanco = contar(atual);
  const nos = [...new Set([...Object.keys(noBackup), ...Object.keys(noBanco)])].sort();
  console.table(
    Object.fromEntries(
      nos.map((n) => [n, { backup: noBackup[n] || 0, "banco hoje": noBanco[n] || 0 }]),
    ),
  );

  if (!restaurar) {
    console.log("Nada foi alterado. Para trocar o banco por este backup, acrescente --restaurar");
  } else {
    console.log(
      "\n⚠️  O banco de hoje será TROCADO pelo do backup. O que foi lançado depois\n   dele sai do sistema. Peça para ninguém usar o FarmaCC agora.",
    );
    const frase = `RESTAURAR ${fb.projeto}`;
    if ((await perguntar(`Digite ${frase} para continuar: `)) !== frase) {
      throw new Error("Cancelado. Nada foi alterado.");
    }

    if (Object.keys(atual).length && atual.users) {
      // Cópia do estado atual: a restauração também pode ser um engano
      const antes = await executarBackup({
        lerBanco: async () => atual,
        lerContas: fb.lerContas,
        pastas: [`${ARQ.backups}-antes-de-restaurar`],
        senha,
        projeto: fb.projeto,
      });
      console.log(`Estado atual salvo em ${ARQ.backups}-antes-de-restaurar (${antes.arquivo})`);
    }

    const gravar = (p, oQue) => comPrazo(p, 120, oQue);
    for (const no of nos) {
      const dados = backup.banco[no];
      const ref = fb.db.ref(no);
      await gravar(ref.set(null), no);
      if (dados && typeof dados === "object") {
        for (const parte of emPartes(dados)) await gravar(ref.update(parte), no);
      } else if (dados !== undefined) {
        await gravar(ref.set(dados), no);
      }
      console.log(`   ${no}: ok`);
    }

    const depois = await fb.lerBanco();
    if (!igual(depois, backup.banco)) {
      throw new Error("O banco não ficou igual ao backup. Rode a restauração de novo.");
    }
    console.log("✅ Banco restaurado e conferido.");

    // Contas de login que não existem mais (projeto recriado, por exemplo)
    const existentes = new Set((await fb.lerContas()).map((c) => c.uid));
    for (const c of backup.contas.filter((c) => c.email && !existentes.has(c.uid))) {
      try {
        await fb.auth.createUser({
          uid: c.uid,
          email: c.email,
          displayName: c.nome || undefined,
          disabled: c.desativada,
        });
        console.log(`   Conta recriada: ${c.email} (precisa usar "Esqueci a senha")`);
      } catch (err) {
        console.log(`   ⚠️  Conta ${c.email} não recriada: ${err.message}`);
      }
    }
    console.log("\nAgora rode: npm run backup");
  }
} catch (err) {
  console.error(`❌ ${err.message}`);
  process.exitCode = 1;
} finally {
  await fb?.fechar().catch(() => {});
}
