// Backup: o que não pode falhar é cifrar, conferir, não apagar demais e avisar.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  alertaDeQueda,
  cifrar,
  decifrar,
  emPartes,
  escolherParaApagar,
  executarBackup,
  gerarSenha,
  nomeArquivo,
} from "../../scripts/lib/backup-nucleo.mjs";
import { situacaoBackup } from "../../js/shared/backup-status.js";

const SENHA = "ABCD-EFGH-JKMN";
const banco = (movs = 3, extra = {}) => ({
  users: { u1: { nome: "Ana" } },
  movements: Object.fromEntries(
    Array.from({ length: movs }, (_, i) => [`m${i}`, { quantidade: i }]),
  ),
  audit_log: { a: { action: "X" } },
  ...extra,
});

describe("arquivo cifrado", () => {
  it("abre com a senha certa e devolve os mesmos dados", () => {
    const dados = { nome: "João Ação", n: [1, 2] };
    expect(decifrar(cifrar(dados, SENHA), SENHA)).toEqual(dados);
  });

  it("não deixa o conteúdo legível", () => {
    expect(cifrar({ paciente: "Maria" }, SENHA).includes("Maria")).toBe(false);
  });

  it("recusa senha errada, arquivo mexido e arquivo de outro tipo", () => {
    const arq = cifrar({ a: 1 }, SENHA);
    expect(() => decifrar(arq, "ERRADA")).toThrow(/Senha errada/);
    arq[arq.length - 1] ^= 1;
    expect(() => decifrar(arq, SENHA)).toThrow(/danificado/);
    expect(() => decifrar(Buffer.alloc(80), SENHA)).toThrow(/não é um backup/);
  });

  it("gera senhas diferentes no formato de anotar", () => {
    expect(gerarSenha()).toMatch(/^([A-HJKMNP-Z2-9]{4}-){5}[A-HJKMNP-Z2-9]{4}$/);
    expect(gerarSenha()).not.toBe(gerarSenha());
  });
});

describe("limpeza dos antigos", () => {
  const dias = (n) =>
    Array.from({ length: n }, (_, i) => nomeArquivo(new Date(2026, 0, 1 + i, 12)));

  it("mantém 30 dias e o primeiro de cada mês", () => {
    const todos = dias(100); // 1/jan a 10/abr
    const apagar = escolherParaApagar(todos);
    const ficam = todos.filter((n) => !apagar.includes(n));
    expect(ficam.slice(-30)).toEqual(todos.slice(-30));
    expect(ficam.slice(0, -30).map((n) => n.slice(8, 18))).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
    ]);
  });

  it("nunca toca em arquivo que não é backup", () => {
    expect(escolherParaApagar(["foto.png", "farmacc.txt", ...dias(5)])).toEqual([]);
  });
});

describe("executarBackup", () => {
  let base;
  beforeEach(() => (base = mkdtempSync(join(tmpdir(), "fcc-"))));
  afterEach(() => rmSync(base, { recursive: true, force: true }));
  const rodar = (b, extra = {}) =>
    executarBackup({
      lerBanco: async () => b,
      lerContas: async () => [{ uid: "u1", email: "a@b.c" }],
      pastas: [join(base, "p"), join(base, "c")],
      senha: SENHA,
      projeto: "teste",
      ...extra,
    });

  it("grava nas duas pastas um arquivo que abre", async () => {
    const r = await rodar(banco());
    for (const p of ["p", "c"]) {
      const aberto = decifrar(readFileSync(join(base, p, r.arquivo)), SENHA);
      expect(aberto.banco).toEqual(banco());
      expect(aberto.contas).toHaveLength(1);
    }
    expect(r.alerta).toBe(null);
    expect(r.maximos).toEqual({ movements: 3, audit_log: 1 });
  });

  it("banco vazio é falha e não grava nada", async () => {
    await expect(rodar(null)).rejects.toThrow(/vazio/);
    await expect(rodar({ movements: {} })).rejects.toThrow(/vazio/);
    expect(readdirSync(base)).toEqual([]);
  });

  it("se movimentações sumiram, avisa e não apaga os antigos", async () => {
    await rodar(banco());
    for (let i = 0; i < 80; i++) {
      writeFileSync(join(base, "p", nomeArquivo(new Date(2025, 0, 1 + i))), "x");
    }
    const maximos = { movements: 10, audit_log: 1 };
    const r = await rodar(banco(4, { settings: { backup: { maximos } } }));
    expect(r.alerta).toMatch(/movimentações caíram de 10 para 4/);
    expect(r.maximos.movements).toBe(10);
    expect(readdirSync(join(base, "p")).length).toBeGreaterThan(80);
  });

  it("segunda cópia fora do ar vira alerta, sem perder a principal", async () => {
    writeFileSync(join(base, "arquivo"), "");
    const r = await rodar(banco(), {
      pastas: [join(base, "p"), join(base, "arquivo", "x")],
    });
    expect(r.alerta).toMatch(/segunda cópia falhou/);
    expect(readdirSync(join(base, "p"))).toEqual([r.arquivo]);
  });
});

describe("apoio", () => {
  it("alertaDeQueda só reclama de queda", () => {
    expect(alertaDeQueda({ movements: 5, audit_log: 9 }, { movements: 5 })).toBe(null);
    expect(alertaDeQueda({ movements: 5 }, undefined)).toBe(null);
  });

  it("emPartes divide sem perder nem repetir", () => {
    const o = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`k${i}`, "x".repeat(100)]),
    );
    const partes = emPartes(o, 1000);
    expect(partes.length).toBeGreaterThan(4);
    expect(Object.assign({}, ...partes)).toEqual(o);
  });
});

describe("situacaoBackup (aviso na tela)", () => {
  const AGORA = new Date(2026, 11, 21, 18).getTime();
  const ha = (d) => AGORA - d * 86400000;
  it("nunca feito, em dia, atrasado e com alerta", () => {
    expect(situacaoBackup(null, AGORA).ok).toBe(false);
    expect(situacaoBackup({ ultimoSucesso: ha(2) }, AGORA).ok).toBe(true);
    expect(situacaoBackup({ ultimoSucesso: ha(4) }, AGORA).titulo).toBe(
      "Sem backup há 4 dias",
    );
    expect(
      situacaoBackup({ ultimoSucesso: ha(0), alerta: "sumiu" }, AGORA),
    ).toMatchObject({ ok: false, texto: "sumiu" });
  });
});
