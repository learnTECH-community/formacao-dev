// #264: a CSP do nginx/painel.conf libera o script inline do tema pelo hash. Se o script
// mudar no painel/index.html e o hash não, o navegador bloqueia o tema; este teste avisa antes.
// O hash é do texto com fim de linha LF, como no Git e no build do CI e do Docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const ler = (caminho) => readFileSync(new URL(`../${caminho}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/** Os scripts inline (sem src) de um HTML, com qualquer caixa e atributo na tag. */
export const scriptsInline = (html) =>
  [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)].filter((m) => !/\bsrc\s*=/i.test(m[1])).map((m) => m[2]);

export const hashCsp = (script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`;

/** As diretivas da CSP do painel.conf, como { nome: [valores] }. */
export function cspDoNginx(conf) {
  const linha = conf.match(/add_header Content-Security-Policy "([^"]+)" always;/);
  assert.ok(linha, 'o painel.conf não tem a CSP');
  return Object.fromEntries(
    linha[1]
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([nome, ...valores]) => [nome, valores]),
  );
}

test('a CSP libera cada script inline do index.html pelo hash, e nada mais inline', () => {
  const csp = cspDoNginx(ler('nginx/painel.conf'));
  const scripts = scriptsInline(ler('painel/index.html'));
  assert.equal(scripts.length, 1, 'esperava só o script do tema');
  for (const s of scripts) assert.ok(csp['script-src'].includes(hashCsp(s)), `falta ${hashCsp(s)} no script-src`);
  assert.ok(!csp['script-src'].includes("'unsafe-inline'"));
  assert.ok(!csp['script-src'].includes("'unsafe-eval'"));
});

test('a CSP fecha o resto no próprio endereço', () => {
  const csp = cspDoNginx(ler('nginx/painel.conf'));
  assert.deepEqual(csp['default-src'], ["'self'"]);
  assert.deepEqual(csp['connect-src'], ["'self'"], 'a API fica em /api, no mesmo endereço');
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'self'"]);
});

test('o painel.conf manda o isolamento entre origens e esconde os duplicados da API', () => {
  const conf = ler('nginx/painel.conf');
  assert.match(conf, /add_header Cross-Origin-Opener-Policy "same-origin" always;/);
  assert.match(conf, /add_header Cross-Origin-Resource-Policy "same-origin" always;/);
  assert.match(conf, /add_header Cross-Origin-Embedder-Policy "require-corp" always;/);
  // Todo location que repassa à API (o /api/ e o SSE /api/v1/eventos) esconde os que o helmet manda.
  const repassam = conf.split(/\n\s*location /).slice(1).filter((l) => /proxy_pass/.test(l.split('\n    }')[0]));
  assert.ok(repassam.length >= 2, 'o /api/ e o /api/v1/eventos');
  for (const l of repassam) {
    for (const cabecalho of ['Content-Security-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy']) {
      assert.match(l.split('\n    }')[0], new RegExp(`proxy_hide_header ${cabecalho};`), `location ${l.split('\n')[0]}`);
    }
  }
  // add_header dentro de um location apaga os do server: nenhum location pode ter add_header.
  const locais = conf.split(/\n\s*location /).slice(1);
  for (const l of locais) assert.doesNotMatch(l.split('\n    }')[0], /add_header/, `location ${l.split('\n')[0]}`);
});

test('o script do tema usa as chaves entre aspas (o "painel-tema" sem aspas falhava calado)', () => {
  const [tema] = scriptsInline(ler('painel/index.html'));
  assert.match(tema, /localStorage\.getItem\('painel-tema'\)/);
  assert.match(tema, /tema === 'claro' \|\| tema === 'escuro'/);
});

test('scriptsInline acha script inline em qualquer caixa e ignora o que tem src', () => {
  const html = '<script>a()</script><SCRIPT type="text/javascript">b()</SCRIPT ><script type="module" src="./x.js"></script>';
  assert.deepEqual(scriptsInline(html), ['a()', 'b()']);
});
