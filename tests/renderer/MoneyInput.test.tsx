import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MoneyInput } from '@renderer/components/MoneyInput';
import { setLanguage } from '@renderer/lib/i18n';
import { BRL, withSettings } from './wrap';

let last = 0;

function Harness({
  initial = 0,
  allowNegative = false,
}: {
  initial?: number;
  allowNegative?: boolean;
}): React.JSX.Element {
  const [value, setValue] = useState(initial);
  return (
    <MoneyInput
      value={value}
      allowNegative={allowNegative}
      onChange={(minor) => {
        last = minor;
        setValue(minor);
      }}
    />
  );
}

describe('MoneyInput', () => {
  beforeEach(() => setLanguage('pt-BR'));
  afterEach(() => setLanguage('en'));

  test('digitar preenche da direita para a esquerda', async () => {
    const user = userEvent.setup();
    render(<Harness />, { wrapper: withSettings() });
    const input = screen.getByRole('textbox');
    await user.type(input, '1234');
    expect(input).toHaveValue('R$ 12,34');
    expect(last).toBe(1234);
  });

  test('backspace remove o último dígito', async () => {
    const user = userEvent.setup();
    render(<Harness initial={1234} />, { wrapper: withSettings() });
    const input = screen.getByRole('textbox');
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(input).toHaveValue('R$ 1,23');
    expect(last).toBe(123);
  });

  test('sem allowNegative não há botão de sinal', () => {
    render(<Harness />, { wrapper: withSettings() });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('botão de sinal inverte o valor', async () => {
    const user = userEvent.setup();
    render(<Harness initial={500} allowNegative />, {
      wrapper: withSettings(),
    });
    await user.click(screen.getByRole('button', { name: 'Tornar negativo' }));
    expect(last).toBe(-500);
    expect(screen.getByRole('textbox')).toHaveValue('-R$ 5,00');
    await user.click(screen.getByRole('button', { name: 'Tornar positivo' }));
    expect(last).toBe(500);
  });

  test('sinal negativo fica armado no zero e vale para o próximo dígito', async () => {
    const user = userEvent.setup();
    render(<Harness allowNegative />, { wrapper: withSettings() });
    await user.click(screen.getByRole('button', { name: 'Tornar negativo' }));
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('-R$ 0,00');
    await user.type(input, '7');
    expect(last).toBe(-7);
  });

  test('JPY (0 casas) mostra unidades inteiras', async () => {
    const user = userEvent.setup();
    render(<Harness />, {
      wrapper: withSettings({
        language: 'en',
        region: 'JP',
        currency: 'JPY',
        minorDigits: 0,
      }),
    });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('¥0');
    await user.type(input, '1234');
    expect(input).toHaveValue('¥1,234');
    expect(last).toBe(1234);
  });

  test('KWD (3 casas) mostra três decimais', async () => {
    const user = userEvent.setup();
    render(<Harness />, {
      wrapper: withSettings({
        language: 'en',
        region: 'KW',
        currency: 'KWD',
        minorDigits: 3,
      }),
    });
    const input = screen.getByRole('textbox');
    await user.type(input, '1234');
    expect(input).toHaveValue('KWD 1.234');
    expect(last).toBe(1234);
  });

  test('usa o locale de formatação das configurações', async () => {
    const user = userEvent.setup();
    render(<Harness />, {
      wrapper: withSettings({
        ...BRL,
        language: 'en',
        region: 'US',
        currency: 'USD',
      }),
    });
    await user.type(screen.getByRole('textbox'), '123456');
    expect(screen.getByRole('textbox')).toHaveValue('$1,234.56');
  });
});
