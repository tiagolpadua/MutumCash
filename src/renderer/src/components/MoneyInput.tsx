import { Minus, Plus } from 'lucide-react';
import { digitsToCents, formatCents } from '@shared/money';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { cn } from '@renderer/lib/utils';

interface MoneyInputProps {
  value: number;
  onChange: (cents: number) => void;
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
  const negative = allowNegative && value < 0;

  return (
    <div className="flex items-center gap-2">
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={cn(
          'text-right tabular-nums',
          value < 0 && 'text-destructive',
          className,
        )}
        value={formatCents(value)}
        onChange={(e) => {
          onChange(digitsToCents(e.target.value, negative));
          moveCaretToEnd(e.target);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Backspace') {
            e.preventDefault();
            const next = Math.trunc(Math.abs(value) / 10);
            onChange(negative ? -next : next);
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
          aria-label={negative ? 'Tornar positivo' : 'Tornar negativo'}
          onClick={() => onChange(-value)}
        >
          {negative ? <Plus /> : <Minus />}
        </Button>
      )}
    </div>
  );
}
