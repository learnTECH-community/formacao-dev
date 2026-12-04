// #241: diagnóstico da trava do CSV de 10 mil linhas no Node 24 e no 26.
// O csv.test.mjs fica fora do Node 26 no CI porque trava. Estes testes separam
// as camadas, para o log do CI dizer onde a trava começa:
//   1. só o node:http: servidor que escreve ~600 KB com "drain" e cliente no mesmo processo;
//   2. o mesmo com o Express 5, sem nenhum middleware;
//   3. a leitura do catálogo de 10 mil itens e o gerador de linhas, sem rede;
//   4. a rota real, com o app inteiro (o mesmo caminho do csv.test.mjs).
// Cada teste tem limite de 20 s, para falhar rápido em vez de esperar os 60 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import express from 'express';
import { comConclusoes, trilhasDoTexto } from '../src/catalogo.mjs';
import { linhasDoProgresso } from '../src/rotas/csv.mjs';
import { subir } from './apoio.mjs';

const LIMITE = { timeout: 20_000 };
const LINHAS = 10_000;
const linha = (i) => `T1,T1.${i},"Item fictício número ${i}, com vírgula.",não,,\r\n`;

function catalogoComItens(n) {
  const linhas = ['# Catálogo', '', '## T1 · Uma trilha fictícia'];
  for (let i = 1; i <= n; i++) linhas.push(`- [${i % 3 === 0 ? 'x' : ' '}] **T1.${i}** Item fictício número ${i}, com vírgula.`);
  return `${linhas.join('\n')}\n`;
}

/** Escreve as linhas respeitando o "drain", como a rota do CSV. */
async function escrever(resposta, n) {
  for (let i = 1; i <= n; i++) {
    if (!resposta.write(linha(i))) await new Promise((pronto) => resposta.once('drain', pronto));
  }
  resposta.end();
}

/** Lê a resposta com o cliente do node:http e conta as linhas e as partes. */
function ler(url) {
  return new Promise((pronto, falhar) => {
    get(url, (resposta) => {
      resposta.setEncoding('utf8');
      let partes = 0;
      let texto = '';
      resposta.on('data', (pedaco) => {
        partes++;
        texto += pedaco;
      });
      resposta.on('end', () => pronto({ partes, linhas: texto.split('\r\n').filter(Boolean).length }));
      resposta.on('error', falhar);
    }).on('error', falhar);
  });
}

async function ouvir(servidor) {
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  return `http://127.0.0.1:${servidor.address().port}`;
}

async function fechar(servidor) {
  servidor.closeAllConnections();
  await new Promise((pronto) => servidor.close(pronto));
}

test(`camada 1: node:http puro entrega ${LINHAS} linhas com drain`, LIMITE, async (t) => {
  const servidor = createServer((_pedido, resposta) => escrever(resposta, LINHAS));
  t.after(() => fechar(servidor));
  const inicio = performance.now();
  const r = await ler(await ouvir(servidor));
  t.diagnostic(`node ${process.version}: ${r.partes} partes em ${Math.round(performance.now() - inicio)} ms`);
  assert.equal(r.linhas, LINHAS);
});

test(`camada 2: Express 5 sem middleware entrega ${LINHAS} linhas com drain`, LIMITE, async (t) => {
  const app = express();
  app.get('/csv', (_pedido, resposta) => escrever(resposta, LINHAS));
  const servidor = createServer(app);
  t.after(() => fechar(servidor));
  const inicio = performance.now();
  const r = await ler(`${await ouvir(servidor)}/csv`);
  t.diagnostic(`node ${process.version}: ${r.partes} partes em ${Math.round(performance.now() - inicio)} ms`);
  assert.equal(r.linhas, LINHAS);
});

test(`camada 3: catálogo de ${LINHAS} itens e o gerador de linhas, sem rede`, LIMITE, (t) => {
  const inicio = performance.now();
  const trilhas = trilhasDoTexto(catalogoComItens(LINHAS));
  const lido = performance.now();
  const dados = comConclusoes(trilhas, []);
  let n = 0;
  for (const _ of linhasDoProgresso(dados)) n++;
  t.diagnostic(`node ${process.version}: leitura ${Math.round(lido - inicio)} ms, junção e linhas ${Math.round(performance.now() - lido)} ms`);
  assert.equal(n, LINHAS + 1);
});

test(`camada 4: a rota /v1/progresso.csv do app inteiro com ${LINHAS} itens`, LIMITE, async (t) => {
  const api = await subir({ lerCatalogo: async () => catalogoComItens(LINHAS) });
  t.after(api.fechar);
  const inicio = performance.now();
  const r = await ler(`${api.base}/v1/progresso.csv`);
  t.diagnostic(`node ${process.version}: ${r.partes} partes em ${Math.round(performance.now() - inicio)} ms`);
  assert.equal(r.linhas, LINHAS + 1);
});
