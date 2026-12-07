// @vitest-environment jsdom
// T7.4: o app com o fetch simulado: falha de rede, HTTP 500, catálogo vazio e nova tentativa.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';
import { Provedores } from './teste/Provedores';
import { CATALOGO_MD, CATALOGO_VAZIO, resposta } from './teste/dados';

function abrir(endereco = '/') {
  return render(
    <Provedores endereco={endereco}>
      <App />
    </Provedores>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('mostra as trilhas, o total e os filtros ligados quando o catálogo chega', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    abrir();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando o catálogo…');
    expect(screen.getByLabelText('Trilha')).toBeDisabled();
    expect(await screen.findByRole('progressbar', { name: 'Progresso do catálogo' })).toHaveAttribute('aria-valuetext', '1 de 3 itens');
    const trilhas = within(screen.getByRole('region', { name: 'Trilhas' }));
    expect(trilhas.getByRole('heading', { level: 3, name: 'T1 Git e GitHub' })).toBeInTheDocument();
    expect(screen.getByLabelText('Trilha')).toBeEnabled();
    expect(screen.getByText('Mostrando todos os 3 itens.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('falha de rede: mostra o alerta, e "Tentar de novo" carrega e leva o foco às trilhas', async () => {
    const falso = vi.fn(async (): Promise<Response> => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', falso);
    const pessoa = userEvent.setup();
    abrir();
    const alerta = await screen.findByRole('alert');
    expect(await screen.findByText('Não foi possível carregar o catálogo.')).toBeInTheDocument();
    expect(alerta).toHaveTextContent('Confira a conexão.');
    expect(screen.queryAllByRole('progressbar')).toEqual([]);

    falso.mockImplementation(async () => resposta(CATALOGO_MD));
    await pessoa.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    const trilhas = within(screen.getByRole('region', { name: 'Trilhas' }));
    expect(await trilhas.findByRole('heading', { level: 3, name: 'T2 Frontend base' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Trilhas' })).toHaveFocus());
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('HTTP 500: o alerta diz o código', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta('erro', 500)));
    abrir();
    expect(await screen.findByText(/HTTP 500/)).toBeInTheDocument();
  });

  it('catálogo vazio: avisa e deixa os filtros desligados', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_VAZIO)));
    abrir();
    expect(await screen.findByText(/O catálogo ainda não tem itens/)).toBeInTheDocument();
    expect(screen.getByLabelText('Situação')).toBeDisabled();
    expect(screen.queryAllByRole('progressbar')).toEqual([]);
  });

  // #155: linha fora do formato vira aviso discreto (fechado), e o resto continua na tela.
  it('catálogo com linha fora do formato: aviso fechado com a linha e o motivo', async () => {
    const comProblema = `${CATALOGO_MD}\n- [ ] T1.9 sem negrito\n`;
    const linha = comProblema.split(/\r?\n/).length - 1;
    vi.stubGlobal('fetch', vi.fn(async () => resposta(comProblema)));
    const { container } = abrir();
    // R19 do #155 (sev 1): o resumo diz a consequência e o arquivo.
    const resumo = await screen.findByText('Algumas tarefas podem não aparecer: 1 linha do CATALOGO.md está fora do formato.');
    const detalhes = container.querySelector('details.aviso-do-catalogo');
    expect(detalhes).not.toHaveAttribute('open');
    expect(detalhes).toHaveTextContent(`Linha ${linha}: item fora do formato - [ ] **Tn.m** texto`);
    expect(resumo.tagName).toBe('SUMMARY');
    // Nota 0: o formato em <code>, sem as aspas do Markdown cru.
    expect(detalhes?.querySelector('li code')).toHaveTextContent('- [ ] **Tn.m** texto');
    // O fim da lista diz quem corrige e como avisar.
    const dentro = within(detalhes as HTMLElement);
    expect(dentro.getByRole('link', { name: 'CATALOGO.md' })).toHaveAttribute('href', expect.stringMatching(/\/blob\/main\/CATALOGO\.md$/));
    expect(dentro.getByRole('link', { name: 'Avise numa issue' })).toHaveAttribute('href', expect.stringMatching(/\/issues\/new$/));
    expect(screen.getByText('Mostrando todos os 3 itens.')).toBeInTheDocument();
  });

  it('catálogo sem problema: nenhum aviso', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    const { container } = abrir();
    await screen.findByText('Mostrando todos os 3 itens.');
    expect(container.querySelector('details.aviso-do-catalogo')).toBeNull();
  });

  it('filtrar pela situação muda a lista e a contagem', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    const pessoa = userEvent.setup();
    abrir();
    await screen.findByText('Mostrando todos os 3 itens.');
    await pessoa.selectOptions(screen.getByLabelText('Situação'), 'Feitos');
    expect(screen.getByText('Mostrando 1 de 3 itens.')).toBeInTheDocument();
    expect(screen.queryByText('Abrir uma issue.')).toBeNull();
  });
});

describe('rotas (T4.3)', () => {
  it('/trilha/T2 mostra o detalhe da trilha, com título da aba', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    abrir('/trilha/T2');
    expect(await screen.findByRole('heading', { level: 2, name: 'T2 Frontend base' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'T2 Frontend base' })).toHaveAttribute('aria-valuetext', '0 de 1 item');
    expect(screen.getByText('Montar a página.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao painel' })).toHaveAttribute('href', '/');
    // O título da aba muda num efeito, depois da renderização: esperar, não ler na hora.
    await waitFor(() => expect(document.title).toBe('T2 Frontend base · Painel de Formação · learnTECH Community'));
  });

  it('trilha que não existe mostra "Trilha não encontrada"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    abrir('/trilha/T99');
    expect(await screen.findByRole('heading', { level: 2, name: 'Trilha não encontrada' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao painel' })).toBeInTheDocument();
  });

  it('o link da trilha abre o detalhe e leva o foco ao título', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    const pessoa = userEvent.setup();
    abrir();
    await pessoa.click(await screen.findByRole('link', { name: 'T1 Git e GitHub' }));
    expect(screen.getByRole('heading', { level: 2, name: 'T1 Git e GitHub' })).toHaveFocus();
    await pessoa.click(screen.getByRole('link', { name: 'Voltar ao painel' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Trilhas' })).toHaveFocus();
  });

  it('endereço desconhecido mostra "Página não encontrada"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    abrir('/qualquer');
    expect(await screen.findByRole('heading', { level: 2, name: 'Página não encontrada' })).toBeInTheDocument();
  });
});
