// @vitest-environment jsdom
// #386 (R19 da Esp QA): a corrida da limpeza do endereço, de forma determinística.
// O vi.mock segura só a navegação com replace (a limpeza de ?trilha=T99), como se a transição do
// React Router ainda não tivesse chegado quando a pessoa mexe no filtro. Fica num arquivo próprio
// porque o mock vale para o arquivo inteiro, e os outros testes do #348 precisam da limpeza.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NavigateFunction, NavigateOptions, To } from 'react-router';
import { App } from './App';
import { Provedores } from './teste/Provedores';
import { CATALOGO_MD, resposta } from './teste/dados';

vi.mock('react-router', async (original) => {
  const real = await original<typeof import('react-router')>();
  return {
    ...real,
    useNavigate: (): NavigateFunction => {
      const navegar = real.useNavigate();
      return ((destino: To, opcoes?: NavigateOptions) => (opcoes?.replace ? undefined : navegar(destino, opcoes))) as NavigateFunction;
    },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('trilha inexistente: a corrida da limpeza do endereço (#386)', () => {
  it('o aviso fechado não volta com o endereço velho', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta(CATALOGO_MD)));
    const pessoa = userEvent.setup();
    render(
      <Provedores endereco="/?trilha=T99">
        <App />
      </Provedores>,
    );
    await screen.findByText(/A trilha T99 não existe/);
    await pessoa.selectOptions(screen.getByLabelText('Situação'), 'Feitos');
    expect(screen.queryByText(/A trilha T99 não existe/)).toBeNull();
    expect(screen.getByText('Mostrando 1 de 3 itens.')).toBeInTheDocument();
  });
});
