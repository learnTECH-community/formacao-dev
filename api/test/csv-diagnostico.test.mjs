// #241: diagnóstico da trava do CSV de 10 mil linhas no Node 24 e no 26.
// Rodada 1 (04/12, run 47431584330): no Node 26.13.1, o node:http puro já trava
// (servidor com "drain" e cliente http.get no mesmo processo). O Express e a rota
// também travam, e o catálogo sem rede passa. A causa é do Node.
// Rodada 2 (esta): reduzir o caso. Cada variação muda uma coisa só em relação à
// rodada 1, para o log dizer qual delas faz a trava sumir.
//   A. base: mesmo processo, write com espera do "drain", cliente http.get (a rodada 1);
//   B. sem esperar o "drain": todos os write seguidos e depois o end;
//   C. um write só, de ~600 KB;
//   D. cliente fetch em vez de http.get;
//   E. servidor num processo filho (o caso real de produção: cliente de fora);
//   F. linhas maiores (100 por write), com espera do "drain".
// Cada teste tem limite de 10 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, get } from 'node:http';

const LIMITE = { timeout: 10_000 };
const LINHAS = 10_000;
const linha = (i) => `T1,T1.${i},"Item fictício número ${i}, com vírgula.",não,,\r\n`;

async function comDrain(resposta, pedacos) {
  for (const p of pedacos) {
    if (!resposta.write(p)) await new Promise((pronto) => resposta.once('drain', pronto));
  }
  resposta.end();
}

const umaPorWrite = () => Array.from({ length: LINHAS }, (_, i) => linha(i + 1));
function cemPorWrite() {
  const todas = umaPorWrite();
  const blocos = [];
  for (let i = 0; i < todas.length; i += 100) blocos.push(todas.slice(i, i + 100).join(''));
  return blocos;
}

function lerComGet(url) {
  return new Promise((pronto, falhar) => {
    get(url, (resposta) => {
      resposta.setEncoding('utf8');
      let texto = '';
      resposta.on('data', (pedaco) => (texto += pedaco));
      resposta.on('end', () => pronto(texto.split('\r\n').filter(Boolean).length));
      resposta.on('error', falhar);
    }).on('error', falhar);
  });
}

async function lerComFetch(url) {
  const texto = await (await fetch(url)).text();
  return texto.split('\r\n').filter(Boolean).length;
}

async function servir(t, tratar) {
  const servidor = createServer(tratar);
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  t.after(() => {
    servidor.closeAllConnections();
    return new Promise((pronto) => servidor.close(pronto));
  });
  return `http://127.0.0.1:${servidor.address().port}`;
}

async function medir(t, ler) {
  const inicio = performance.now();
  const n = await ler();
  t.diagnostic(`node ${process.version}: ${n} linhas em ${Math.round(performance.now() - inicio)} ms`);
  assert.equal(n, LINHAS);
}

test('A. base: mesmo processo, uma linha por write, com drain, cliente http.get', LIMITE, async (t) => {
  const url = await servir(t, (_p, r) => comDrain(r, umaPorWrite()));
  await medir(t, () => lerComGet(url));
});

test('B. mesmo processo, sem esperar o drain', LIMITE, async (t) => {
  const url = await servir(t, (_p, r) => {
    for (const l of umaPorWrite()) r.write(l);
    r.end();
  });
  await medir(t, () => lerComGet(url));
});

test('C. mesmo processo, um write só de ~600 KB', LIMITE, async (t) => {
  const url = await servir(t, (_p, r) => r.end(umaPorWrite().join('')));
  await medir(t, () => lerComGet(url));
});

test('D. mesmo processo, com drain, cliente fetch', LIMITE, async (t) => {
  const url = await servir(t, (_p, r) => comDrain(r, umaPorWrite()));
  await medir(t, () => lerComFetch(url));
});

test('E. servidor num processo filho, com drain, cliente http.get', LIMITE, async (t) => {
  const codigo = `
    const { createServer } = require('node:http');
    const linha = ${linha.toString()};
    const s = createServer(async (_p, r) => {
      for (let i = 1; i <= ${LINHAS}; i++) {
        if (!r.write(linha(i))) await new Promise((ok) => r.once('drain', ok));
      }
      r.end();
    });
    s.listen(0, '127.0.0.1', () => console.log(s.address().port));`;
  const filho = spawn(process.execPath, ['-e', codigo], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => filho.kill());
  const porta = await new Promise((pronto) => filho.stdout.once('data', (d) => pronto(String(d).trim())));
  await medir(t, () => lerComGet(`http://127.0.0.1:${porta}`));
});

test('F. mesmo processo, 100 linhas por write, com drain', LIMITE, async (t) => {
  const url = await servir(t, (_p, r) => comDrain(r, cemPorWrite()));
  await medir(t, () => lerComGet(url));
});
