import { formatNumber, percent, scoreLabel, scoreLevel } from '../lib/format';

interface UniquenessMetricProps {
  score: number;
  repetition: number;
  changedRatio: number;
  wordCount: number;
}

export function UniquenessMetric({ score, repetition, changedRatio, wordCount }: UniquenessMetricProps) {
  const level = scoreLevel(score);

  return (
    <div className={`metric is-${level}`}>
      <div className="metric-top">
        <span className="metric-value">≈ {score}%</span>
        <span className="metric-label">уникальность</span>
      </div>
      <div className={`metric-status is-${level}`}>
        <span className="dot" aria-hidden="true" />
        {scoreLabel(score)}
      </div>
      <div
        className="meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={score}
        aria-label="Приблизительная уникальность"
      >
        <div className="meter-fill" style={{ width: `${score}%` }} />
        <span className="meter-mark" aria-hidden="true" />
      </div>
      <div className="stats-extra">
        <span>изменено {percent(changedRatio)} формулировок</span>
        <span>{formatNumber(wordCount)} слов</span>
        <span>повторы в исходнике {repetition}%</span>
      </div>
      <p className="metric-note">Оценка приблизительная. Результат на Антиплагиат.ВУЗ может отличаться.</p>
    </div>
  );
}
