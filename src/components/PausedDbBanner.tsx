import { AlertTriangleIcon } from "@/components/Icons";
import { PAUSED_DB_USER_MESSAGE } from "@/services/authErrors";

export interface PausedDbBannerProps {
  readonly isRetrying: boolean;
  readonly onRetry: () => void;
  readonly className?: string;
}

export function PausedDbBanner({
  isRetrying,
  onRetry,
  className,
}: PausedDbBannerProps) {
  const classes = className
    ? `alert-banner alert-amber ${className}`
    : "alert-banner alert-amber";

  return (
    <div className={classes} role="alert">
      <div className="paused-banner__lead">
        <AlertTriangleIcon size={17} className="paused-banner__icon" />
        <span>{PAUSED_DB_USER_MESSAGE}</span>
      </div>
      <button
        type="button"
        className="btn btn-amber btn-sm"
        disabled={isRetrying}
        aria-busy={isRetrying}
        onClick={onRetry}
      >
        Retry
      </button>
    </div>
  );
}
