import React from 'react';
import { AlertCircle } from 'lucide-react';

interface ErrorAlertProps {
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export const ErrorAlert: React.FC<ErrorAlertProps> = ({ message, onRetry, onDismiss }) => {
  return (
    <div className="flex items-start gap-3 p-4 rounded-lg bg-rose-950/40 border border-rose-800/60 text-rose-200 my-4 text-sm">
      <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
      <div className="flex-1">
        <p className="font-medium text-rose-300">Operation Error</p>
        <p className="text-rose-200/90 mt-0.5">{message}</p>
      </div>
      <div className="flex items-center gap-2">
        {onRetry && (
          <button
            onClick={onRetry}
            className="text-xs font-semibold px-2.5 py-1 rounded bg-rose-900/60 hover:bg-rose-800 border border-rose-700/50 text-rose-200 transition-colors"
          >
            Retry
          </button>
        )}
        {onDismiss && (
          <button
            onClick={onDismiss}
            className="text-xs font-semibold px-2 py-1 rounded hover:bg-rose-900/40 text-rose-300 transition-colors"
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
};
