export interface AdvisoryBannerProps {
  /** Names the forecast models and their run times (design §4: never hide where the numbers came from). */
  readonly advisory: string;
  readonly warnings: readonly string[];
}

export function AdvisoryBanner({ advisory, warnings }: AdvisoryBannerProps) {
  return (
    <section class="advisory" aria-label="Advisory">
      <p>{advisory}</p>
      {warnings.length > 0 && (
        <ul class="warnings">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
