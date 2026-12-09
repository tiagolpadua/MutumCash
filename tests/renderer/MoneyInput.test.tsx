import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { MoneyInput } from '@renderer/components/MoneyInput';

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
  test('digitar preenche da direita para a esquerda', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('textbox');
    await user.type(input, '1234');
    expect(input).toHaveValue('R$ 12,34');
    expect(last).toBe(1234);
  });

  test('backspace remove o último dígito', async () => {
    const user = userEvent.setup();
    render(<Harness initial={1234} />);
    const input = screen.getByRole('textbox');
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(input).toHaveValue('R$ 1,23');
    expect(last).toBe(123);
  });

  test('sem allowNegative não há botão de sinal', () => {
    render(<Harness />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('botão de sinal inverte o valor', async () => {
    const user = userEvent.setup();
    render(<Harness initial={500} allowNegative />);
    await user.click(screen.getByRole('button', { name: 'Tornar negativo' }));
    expect(last).toBe(-500);
    expect(screen.getByRole('textbox')).toHaveValue('-R$ 5,00');
    await user.click(screen.getByRole('button', { name: 'Tornar positivo' }));
    expect(last).toBe(500);
  });

  test('sinal negativo fica armado no zero e vale para o próximo dígito', async () => {
    const user = userEvent.setup();
    render(<Harness allowNegative />);
    await user.click(screen.getByRole('button', { name: 'Tornar negativo' }));
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('-R$ 0,00');
    await user.type(input, '7');
    expect(last).toBe(-7);
  });
});
