import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from "@firebase/rules-unit-testing";
import { ref, get, set, update, remove, push, runTransaction, serverTimestamp } from "firebase/database";
import { readFileSync } from "fs";
const env = await initializeTestEnvironment({ projectId: "demo-farmacc",
  database: { rules: readFileSync(new URL("../database.rules.json", import.meta.url),"utf8"), host: "127.0.0.1", port: 9000 } });
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.database();
  const u = (role, ativo=true) => ({ nome: role, email: role+"@x", role, ativo });
  await set(ref(db), {
    users: { admin: u("ADMIN"), rt: u("FARMACEUTICO_RT"), farm: u("FARMACEUTICO"), tec: u("TECNICO_FARMACIA"), tec2: u("TECNICO_FARMACIA"),
             med: u("MEDICO_ANESTESISTA"), gestor: u("GESTOR"), inat: u("TECNICO_FARMACIA", false) },
    medications: { m1: { nome: "Fentanil", lista: "A1", unidade: "amp", qtdAtual: 10 } },
    movements: { mv1: { tipo: "saida", medicamentoId: "m1", quantidade: 2, registradoPor: "tec" } },
    audit_log: { a1: { uid: "tec", action: "LOGIN", timestamp: 1 } },
    settings: { main: { nome: "Clinica" } },
  });
});
const as = (uid) => uid ? env.authenticatedContext(uid).database() : env.unauthenticatedContext().database();
// cada teste é uma função: roda em sequência, na ordem escrita
const T = []; const t = (name, fn) => T.push([name, fn]);
const mov = (by) => ({ tipo: "saida", medicamentoId: "m1", quantidade: 1, registradoPor: by, dataHora: "x" });
t("anônimo não lê estoque", () => no(get(ref(as(null), "medications"))));
t("conta sem perfil não lê estoque", () => no(get(ref(as("estranho"), "medications"))));
t("conta sem perfil não lê usuários", () => no(get(ref(as("estranho"), "users"))));
t("usuário inativo não lê estoque", () => no(get(ref(as("inat"), "medications"))));
t("inativo lê o próprio perfil (checagem de login)", () => ok(get(ref(as("inat"), "users/inat"))));
t("técnico lê estoque", () => ok(get(ref(as("tec"), "medications"))));
t("técnico NÃO vira ADMIN", () => no(update(ref(as("tec"), "users/tec"), { role: "ADMIN" })));
t("técnico NÃO se reativa/edita perfil", () => no(update(ref(as("tec"), "users/tec"), { nome: "x" })));
t("técnico atualiza o próprio último login", () => ok(update(ref(as("tec"), "users/tec"), { ultimoLogin: serverTimestamp() })));
t("técnico não lê lista de usuários", () => no(get(ref(as("tec"), "users"))));
t("gestor lê lista de usuários", () => ok(get(ref(as("gestor"), "users"))));
t("RT promove técnico a farmacêutico", () => ok(update(ref(as("rt"), "users/tec2"), { role: "FARMACEUTICO" })));
t("RT NÃO cria ADMIN", () => no(update(ref(as("rt"), "users/farm"), { role: "ADMIN" })));
t("RT NÃO edita o ADMIN", () => no(update(ref(as("rt"), "users/admin"), { ativo: false })));
t("papel inválido é recusado", () => no(update(ref(as("admin"), "users/farm"), { role: "SUPERUSER" })));
t("anestesista registra saída em seu nome", () => ok(set(ref(as("med"), "movements/n1"), mov("med"))));
t("ninguém registra em nome de outro", () => no(set(ref(as("med"), "movements/n2"), mov("tec"))));
t("perfil falsificado na movimentação recusado", () => no(set(ref(as("med"), "movements/n5"), { ...mov("med"), registradoPorRole: "FARMACEUTICO_RT" })));
t("gestor não registra movimentação", () => no(set(ref(as("gestor"), "movements/n3"), mov("gestor"))));
t("quantidade zero/negativa recusada", () => no(set(ref(as("tec"), "movements/n4"), { ...mov("tec"), quantidade: -5 })));
t("RT NÃO altera quantidade de movimentação", () => no(update(ref(as("rt"), "movements/mv1"), { quantidade: 99 })));
t("RT NÃO exclui movimentação", () => no(remove(ref(as("rt"), "movements/mv1"))));
t("farmacêutico não cancela (só ADMIN/RT)", () => no(update(ref(as("farm"), "movements/mv1"), { status: "cancelado", canceladoPor: "f", canceladoEm: 1, motivoCancelamento: "erro" })));
t("RT cancela com motivo", () => ok(update(ref(as("rt"), "movements/mv1"), { status: "cancelado", canceladoPor: "rt", canceladoEm: 1, motivoCancelamento: "lançamento errado", atualizadoEm: serverTimestamp() })));
t("movimentação já cancelada NÃO é cancelada de novo", () => no(update(ref(as("admin"), "movements/mv1"), { status: "cancelado", canceladoPor: "admin", canceladoEm: 2, motivoCancelamento: "de novo" })));
t("anestesista baixa estoque via transação", () => ok(runTransaction(ref(as("med"), "medications/m1/qtdAtual"), (q) => (q ?? 0) - 1)));
t("saldo negativo recusado (gravação direta)", () => no(set(ref(as("tec"), "medications/m1/qtdAtual"), -3)));
t("saldo negativo recusado (via transação)", () => no(runTransaction(ref(as("med"), "medications/m1/qtdAtual"), () => -1)));
t("técnico grava metadados de estoque", () => ok(update(ref(as("tec"), "medications/m1"), { atualizadoEm: serverTimestamp(), atualizadoPor: "tec" })));
t("técnico NÃO edita cadastro do medicamento", () => no(update(ref(as("tec"), "medications/m1"), { nome: "x" })));
t("técnico cria medicamento", () => ok(set(ref(as("tec"), "medications/m2"), { nome: "Dipirona", lista: "-", unidade: "amp", qtdAtual: 0 })));
t("estoque em medicamento inexistente recusado", () => no(set(ref(as("tec"), "medications/fantasma/qtdAtual"), 5)));
const entradaNova = (by, id) => ({ [`medications/${id}`]: { nome: "Moxifloxacino", lista: "normal", unidade: "frasco", qtdAtual: 12, status: "ativo", criadoEm: serverTimestamp() }, [`movements/e_${id}`]: { tipo: "entrada", medicamentoId: id, quantidade: 12, numeroLote: "MX1", validade: "2028-01-01", registradoPor: by, criadoEm: serverTimestamp() } });
t("técnico cadastra remédio novo junto com a entrada", () => ok(update(ref(as("tec")), entradaNova("tec", "novo1"))));
t("anestesista NÃO cadastra remédio novo na entrada", () => no(update(ref(as("med")), entradaNova("med", "novo2"))));
t("farmacêutico registra saldo inicial", () => ok(set(ref(as("farm"), "movements/si1"), { tipo: "entrada", saldoInicial: true, medicamentoId: "m1", quantidade: 3, numeroLote: "A1", validade: "2028-01-01", registradoPor: "farm", registradoPorRole: "FARMACEUTICO" })));
t("farmacêutico NÃO exclui medicamento", () => no(remove(ref(as("farm"), "medications/m2"))));
t("RT exclui medicamento", () => ok(remove(ref(as("rt"), "medications/m2"))));
t("técnico grava auditoria própria", () => ok(set(push(ref(as("tec"), "audit_log")), { uid: "tec", action: "X", timestamp: serverTimestamp() })));
t("auditoria com uid de outro recusada", () => no(set(push(ref(as("tec"), "audit_log")), { uid: "rt", action: "X", timestamp: serverTimestamp() })));
t("ninguém edita auditoria", () => no(set(ref(as("admin"), "audit_log/a1"), { uid: "admin", action: "Y", timestamp: 1 })));
t("ninguém apaga auditoria", () => no(remove(ref(as("admin"), "audit_log/a1"))));
t("técnico não lê auditoria", () => no(get(ref(as("tec"), "audit_log"))));
t("gestor lê auditoria", () => ok(get(ref(as("gestor"), "audit_log"))));
t("anestesista não cria resíduo", () => no(set(ref(as("med"), "residues/r1"), { tipo: "B" })));
t("técnico cria resíduo", () => ok(set(ref(as("tec"), "residues/r1"), { tipo: "B" })));
t("anestesista não vê resíduos", () => no(get(ref(as("med"), "residues"))));
t("técnico cria instrumental", () => ok(set(ref(as("tec"), "instruments/i1"), { nome: "Pinça" })));
t("anestesista não cria instrumental", () => no(set(ref(as("med"), "instruments/i2"), { nome: "x" })));
t("técnico cria dia cirúrgico", () => ok(set(ref(as("tec"), "surgical_days/d1"), { data: "2026-12-18" })));
t("técnico não edita dia cirúrgico", () => no(update(ref(as("tec"), "surgical_days/d1"), { data: "2026-12-19" })));
t("técnico não altera configurações", () => no(set(ref(as("tec"), "settings/main"), { nome: "x" })));
t("RT altera configurações", () => ok(set(ref(as("rt"), "settings/moduleAccess"), { a: 1 })));
let fail = 0;
for (const [n, fn] of T) { try { await fn(); console.log("✅", n); } catch (e) { fail++; console.log("❌", n, "—", e.message.slice(0,120)); } }
console.log(`\n${T.length - fail}/${T.length} passaram`);
await env.cleanup(); process.exit(fail ? 1 : 0);
