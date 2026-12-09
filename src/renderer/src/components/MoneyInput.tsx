import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { digitsToMinor } from '@shared/money';
import { useFormatting } from '@renderer/lib/settings';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { cn } from '@renderer/lib/utils';

interface MoneyInputProps {
  value: number;
  onChange: (minor: number) => void;
  allowNegative?: boolean;
  id?: string;
  className?: string;
}

function moveCaretToEnd(input: HTMLInputElement): void {
  const end = input.value.length;
  requestAnimationFrame(() => input.setSelectionRange(end, end));
}

export function MoneyInput({
  value,
  onChange,
  allowNegative = false,
  id,
  className,
}: MoneyInputProps): React.JSX.Element {
  const { t } = useTranslation();
  const { formatMoney } = useFormatting();
  const [armed, setArmed] = useState(value < 0);
  // Sincroniza quando o valor muda por fora para um número não nulo.
  if (value !== 0 && armed !== value < 0) setArmed(value < 0);
  const negative = allowNegative && armed;
  const display =
    negative && value === 0 ? `-${formatMoney(0)}` : formatMoney(value);

  return (
    <div className="flex items-center gap-2">
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={cn(
          'text-right tabular-nums',
          negative && 'text-destructive',
          className,
        )}
        value={display}
        onChange={(e) => {
          onChange(digitsToMinor(e.target.value, { negative }));
          moveCaretToEnd(e.target);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Backspace') {
            e.preventDefault();
            if (
              e.currentTarget.selectionStart !== e.currentTarget.selectionEnd
            ) {
              onChange(0);
              return;
            }
            const next = Math.trunc(Math.abs(value) / 10);
            onChange(negative && next !== 0 ? -next : next);
          }
        }}
        onFocus={(e) => moveCaretToEnd(e.currentTarget)}
        onClick={(e) => moveCaretToEnd(e.currentTarget)}
      />
      {allowNegative && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={
            negative ? t('common.makePositive') : t('common.makeNegative')
          }
          aria-pressed={negative}
          onClick={() => {
            setArmed(!negative);
            onChange(value === 0 ? 0 : -value);
          }}
        >
          {negative ? <Plus /> : <Minus />}
        </Button>
      )}
    </div>
  );
}
