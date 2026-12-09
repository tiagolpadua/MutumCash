import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Amount } from '@renderer/components/Amount';

test('receita aparece com + e cor verde', () => {
  render(<Amount kind="income" cents={12_345} />);
  const el = screen.getByText(/123,45/u);
  expect(el).toHaveTextContent('+R$ 123,45');
  expect(el).toHaveClass('text-green-600');
});

test('despesa aparece com − e cor vermelha', () => {
  render(<Amount kind="expense" cents={500} />);
  const el = screen.getByText(/5,00/u);
  expect(el).toHaveTextContent('−R$ 5,00');
  expect(el).toHaveClass('text-red-600');
});
