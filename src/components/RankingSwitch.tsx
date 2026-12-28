import type { Copy } from "@/lib/i18n";

interface RankingSwitchProps {
  copy: Copy;
  live: boolean;
  onChange: (live: boolean) => void;
  total?: number;
}

export function RankingSwitch({ copy, live, onChange, total }: RankingSwitchProps) {
  return (
    <div className="lang-switcher" role="group" aria-label={copy.globalRankings}>
      {[false, true].map((isLive) => (
        <button
          type="button"
          key={String(isLive)}
          className={live === isLive ? "lang-btn lang-btn--active" : "lang-btn"}
          aria-pressed={live === isLive}
          onClick={() => onChange(isLive)}
        >
          {isLive ? copy.playerVotes : copy.forecast}
          {isLive && total !== undefined && ` (${total})`}
        </button>
      ))}
    </div>
  );
}
