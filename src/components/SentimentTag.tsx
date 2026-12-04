import { CheckCircle2, MinusCircle, XCircle, HelpCircle } from 'lucide-react';
import { SentimentLabel } from '../types';

export function SentimentTag({
  sentiment,
  confidence,
  compact = false,
}: {
  sentiment: SentimentLabel | 'Not Mentioned' | 'No Mentions';
  confidence?: number | null;
  compact?: boolean;
}) {
  if (sentiment === 'Positive') {
    return (
      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium text-xs whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Positive</span>
        {!compact && confidence !== undefined && confidence !== null && (
          <span className="font-mono text-emerald-300/80">
            ({Math.round(confidence * 100)}%)
          </span>
        )}
      </span>
    );
  }
  if (sentiment === 'Negative') {
    return (
      <span className="inline-flex items-center gap-1.5 text-rose-400 font-medium text-xs whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Negative</span>
        {!compact && confidence !== undefined && confidence !== null && (
          <span className="font-mono text-rose-300/80">
            ({Math.round(confidence * 100)}%)
          </span>
        )}
      </span>
    );
  }
  if (sentiment === 'Neutral') {
    return (
      <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium text-xs whitespace-nowrap">
        <MinusCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Neutral</span>
        {!compact && confidence !== undefined && confidence !== null && (
          <span className="font-mono text-amber-200/80">
            ({Math.round(confidence * 100)}%)
          </span>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-slate-400 text-xs whitespace-nowrap">
      <HelpCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{sentiment}</span>
    </span>
  );
}
