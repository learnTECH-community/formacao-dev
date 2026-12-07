// #241: o CSV em blocos de 100 linhas não trava no Node 26.
// Este arquivo roda também no passo do Node 26 do CI (o csv.test.mjs ainda fica
// de fora lá, e voltar com ele é mudança de workflow, do responsável).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get, ServerResponse } from 'node:http';
import { emBlocos, LINHAS_POR_BLOCO } from '../src/rotas/csv.mjs';
import { subir } from './apoio.mjs';

const ITENS = 10_000;

function catalogoComItens(n) {
  const linhas = ['# Catálogo', '', '## T1 · Uma trilha fictícia'];
  for (let i = 1; i <= n; i++) linhas.push(`- [${i % 3 === 0 ? 'x' : ' '}] **T1.${i}** Item fictício número ${i}, com vírgula.`);
  return `${linhas.join('\n')}\n`;
}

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
      resposta.on('end', () => pronto({ partes, texto }));
      resposta.on('error', falhar);
    }).on('error', falhar);
  });
}

test('emBlocos junta as linhas de 100 em 100 e entrega o resto no fim', () => {
  const linhas = Array.from({ length: 250 }, (_, i) => `${i}\r\n`);
  const blocos = [...emBlocos(linhas)];
  assert.equal(LINHAS_POR_BLOCO, 100);
  assert.equal(blocos.length, 3);
  assert.equal(blocos[0].split('\r\n').filter(Boolean).length, 100);
  assert.equal(blocos[2].split('\r\n').filter(Boolean).length, 50);
  assert.equal(blocos.join(''), linhas.join(''));
  assert.deepEqual([...emBlocos([])], []);
  assert.deepEqual([...emBlocos(['a', 'b', 'c'], 2)], ['ab', 'c']);
});

test(`a rota entrega ${ITENS} linhas em várias partes, sem travar (Node ${process.version})`, { timeout: 20_000 }, async (t) => {
  const api = await subir({ lerCatalogo: async () => catalogoComItens(ITENS) });
  t.after(api.fechar);
  const inicio = performance.now();
  const { partes, texto } = await ler(`${api.base}/v1/progresso.csv`);
  t.diagnostic(`${partes} partes em ${Math.round(performance.now() - inicio)} ms`);
  const linhas = texto.replace(/^﻿/, '').split('\r\n').filter(Boolean);
  assert.equal(linhas.length, ITENS + 1);
  assert.equal(linhas[0], 'trilha,codigo,texto,feito,usuarios,prs');
  assert.equal(linhas[ITENS].split(',')[1], `T1.${ITENS}`);
  assert.ok(partes > 1, `chegou em ${partes} parte(s)`);
});

// R19 do #379 (mutações M4 e M6): conta os write da rota, e não os pedaços do TCP.
// 10 mil linhas + cabeçalho em blocos de 100 dão 101 write, mais 1 do BOM. Se a
// rota montar o arquivo inteiro (1 write) ou blocos enormes, este teste falha.
test(`a rota faz ~${Math.ceil((ITENS + 1) / 100)} write de poucos KB, sem montar o arquivo`, { timeout: 20_000 }, async (t) => {
  const original = ServerResponse.prototype.write;
  const tamanhos = [];
  ServerResponse.prototype.write = function (pedaco, ...resto) {
    if ((this.req?.originalUrl ?? this.req?.url) === '/v1/progresso.csv') tamanhos.push(Buffer.byteLength(pedaco));
    return original.call(this, pedaco, ...resto);
  };
  t.after(() => {
    ServerResponse.prototype.write = original;
  });
  const api = await subir({ lerCatalogo: async () => catalogoComItens(ITENS) });
  t.after(api.fechar);
  await ler(`${api.base}/v1/progresso.csv`);
  const maior = Math.max(...tamanhos);
  t.diagnostic(`${tamanhos.length} write, o maior com ${maior} B`);
  assert.equal(tamanhos.length, 1 + Math.ceil((ITENS + 1) / LINHAS_POR_BLOCO));
  assert.ok(maior < 16_384, `o maior write tem ${maior} B`);
});

// O caso mínimo da trava (variação A da rodada 2 da #241): 1 linha por write,
// esperando o "drain". Passa no Node 22 e trava no 24 e no 26. Fica como "todo",
// que roda e mostra o resultado no log sem derrubar o CI, até a correção no Node.
// Quando ele passar no Node 26 (sem o aviso de limite), tire o "todo" e devolva o
// csv.test.mjs ao passo do Node 26 no ci.yml (#241). 2 s bastam para ver a trava.
test('caso mínimo da trava do Node: 1 linha por write com drain', { todo: 'trava no Node 24 e 26 (#241)', timeout: 2_000 }, async (t) => {
  const servidor = createServer(async (_p, r) => {
    for (let i = 1; i <= ITENS; i++) {
      if (!r.write(`T1,T1.${i},"Item fictício número ${i}, com vírgula.",não,,\r\n`)) await new Promise((ok) => r.once('drain', ok));
    }
    r.end();
  });
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  t.after(() => {
    servidor.closeAllConnections();
    return new Promise((pronto) => servidor.close(pronto));
  });
  const { texto } = await ler(`http://127.0.0.1:${servidor.address().port}`);
  assert.equal(texto.split('\r\n').filter(Boolean).length, ITENS);
});

// R19 do #379 (mutação M2, "sem drain"): uma resposta falsa, que diz "buffer cheio"
// até o teste mandar o "drain". Não depende do buffer do sistema, então não oscila.
// A rota tem de parar no 1º write que devolve false e só seguir depois do "drain".
test('a rota para no write que enche o buffer e só segue depois do drain', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { setTimeout: esperar } = await import('node:timers/promises');
  const { rotaDoCsv } = await import('../src/rotas/csv.mjs');
  const { trilhasDoTexto } = await import('../src/catalogo.mjs');
  let tratar;
  rotaDoCsv({
    rota: (_metodo, _caminho, funcao) => (tratar = funcao),
    trilhas: async () => trilhasDoTexto(catalogoComItens(1_000)),
    repositorio: { listarConclusoes: async () => [] },
  });
  const resposta = Object.assign(new EventEmitter(), {
    writes: [],
    destroyed: false,
    writableNeedDrain: false,
    terminou: false,
    status() {},
    set() {},
    write(pedaco) {
      this.writes.push(pedaco);
      // O BOM passa; cada bloco "enche o buffer".
      if (this.writes.length === 1) return true;
      this.writableNeedDrain = true;
      return false;
    },
    end() {
      this.terminou = true;
    },
  });
  const drenar = () => {
    resposta.writableNeedDrain = false;
    resposta.emit('drain');
  };
  const pronto = tratar({}, resposta);
  await esperar(100); // bem mais que a checagem de 20 ms do esvaziar
  assert.equal(resposta.writes.length, 2, 'depois do BOM e do 1º bloco, a rota espera o drain');
  assert.equal(resposta.terminou, false);
  drenar();
  await esperar(50);
  assert.equal(resposta.writes.length, 3, 'um drain libera um bloco só');
  // Esvazia o resto: 1.001 linhas dão 11 blocos.
  while (!resposta.terminou) {
    drenar();
    await esperar(5);
  }
  await pronto;
  assert.equal(resposta.writes.length, 1 + 11);
  t.diagnostic(`${resposta.writes.length} write, cada um esperando o drain`);
});
