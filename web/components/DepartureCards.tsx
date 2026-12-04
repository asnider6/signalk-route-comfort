import type { DepartureCard } from '../view';

export interface DepartureCardsProps {
  /** Best first. */
  readonly cards: readonly DepartureCard[];
  readonly selected: string | null;
  readonly onSelect: (departureIso: string) => void;
}

const Fact = ({ label, value }: { readonly label: string; readonly value: string | number }) => (
  <span class="fact">
    <span class="label">{label}</span> <span class="value">{value}</span>
  </span>
);

export function DepartureCards({ cards, selected, onSelect }: DepartureCardsProps) {
  return (
    <ol class="cards" aria-label="Departures">
      {cards.map((c) => (
        <li key={c.departureIso}>
          <button
            type="button"
            class={c.complete ? 'card' : 'card incomplete'}
            aria-pressed={c.departureIso === selected}
            onClick={() => onSelect(c.departureIso)}
          >
            <span class="rank">{c.rankLabel}</span> <span class="when">{c.departure}</span>
            <Fact label="Forecast" value={c.forecastLabel} />
            <Fact label="Total" value={c.totalLabel} />
            <Fact label="Time cost" value={c.costLabel} />
            <Fact label="Worst" value={c.worstLabel} />
            <Fact label="Rough or severe" value={c.roughLabel} />
            <Fact label="Rough at night" value={c.nightLabel} />
            <Fact label="Warnings" value={c.warnings} />
          </button>
        </li>
      ))}
    </ol>
  );
}
