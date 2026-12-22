import type { MarkedSheetOverlayModel } from "@/domain/markedSheetOverlay";
import type { WarpedSheetImageState } from "@/hooks/useWarpedSheetImage";
import type { AnswerChoice } from "@/services/database.types";
import type { SubmissionsServiceError } from "@/services/submissionsService";

export interface MarkedSheetViewProps {
  readonly overlay: MarkedSheetOverlayModel;
  readonly imageUrl: string | null;
  readonly imageState: WarpedSheetImageState;
  readonly imageError: SubmissionsServiceError | null;
  readonly onRetryImage?: () => void;
  readonly interactive?: boolean;
  readonly disabled?: boolean;
  readonly onSelectBubble?: (itemNumber: number, choice: AnswerChoice) => void;
  readonly title?: string;
  readonly className?: string;
}

export function MarkedSheetView({
  overlay,
  imageUrl,
  imageState,
  imageError,
  onRetryImage,
  interactive = false,
  disabled = false,
  onSelectBubble,
  title = "Marked answer sheet",
  className,
}: MarkedSheetViewProps) {
  const { widthPx, heightPx } = overlay.canonicalSize;
  const canInteract = Boolean(interactive && !disabled && onSelectBubble);

  return (
    <div
      className={`marked-sheet-view${className ? ` ${className}` : ""}`}
      data-marked-sheet-view=""
    >
      <div
        className="marked-sheet-stage"
        style={{ aspectRatio: `${widthPx} / ${heightPx}` }}
      >
        {imageState === "ready" && imageUrl ? (
          <img
            src={imageUrl}
            alt={title}
            className="marked-sheet-img"
            draggable={false}
          />
        ) : (
          <div
            className="marked-sheet-placeholder"
            role={imageState === "error" ? "alert" : "status"}
          >
            {imageState === "loading" ? (
              <span>Loading warped answer sheet…</span>
            ) : (
              <>
                <span>
                  {imageError?.userMessage ??
                    "Warped answer sheet image is unavailable."}
                </span>
                {imageError?.retryable && onRetryImage && (
                  <button
                    type="button"
                    className="btn btn-white btn-sm"
                    onClick={onRetryImage}
                  >
                    Retry image
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <svg
          viewBox={`0 0 ${widthPx} ${heightPx}`}
          className="marked-sheet-svg"
          aria-hidden="true"
          focusable="false"
        >
          {overlay.showNeedsReviewWatermark && (
            <text
              x={widthPx / 2}
              y={heightPx / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              transform={`rotate(-32 ${widthPx / 2} ${heightPx / 2})`}
              fill="rgba(184, 94, 0, 0.16)"
              fontSize="112"
              fontWeight="800"
              letterSpacing="10"
            >
              NEEDS REVIEW
            </text>
          )}

          {overlay.items.map((item) => {
            const firstBubble = item.bubbles[0];
            return (
              <g key={item.itemNumber} data-item-number={item.itemNumber}>
                {item.bubbles.map((b) => {
                  const rx = Math.max(8, b.rxPx);
                  const ry = Math.max(8, b.ryPx);
                  return (
                    <g key={b.choice}>
                      {b.visualRole === "correct_fill" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx}
                          ry={ry}
                          fill="rgba(88, 119, 30, 0.34)"
                          stroke="#476117"
                          strokeWidth="3.5"
                          data-visual-role="correct_fill"
                        />
                      )}

                      {b.visualRole === "wrong_mark" && (
                        <g data-visual-role="wrong_mark">
                          <ellipse
                            cx={b.cxPx}
                            cy={b.cyPx}
                            rx={rx}
                            ry={ry}
                            fill="rgba(192, 57, 43, 0.28)"
                            stroke="#c0392b"
                            strokeWidth="3.5"
                          />
                          <line
                            x1={b.cxPx - rx * 0.55}
                            y1={b.cyPx - ry * 0.55}
                            x2={b.cxPx + rx * 0.55}
                            y2={b.cyPx + ry * 0.55}
                            stroke="#c0392b"
                            strokeWidth="3.2"
                            strokeLinecap="round"
                          />
                          <line
                            x1={b.cxPx + rx * 0.55}
                            y1={b.cyPx - ry * 0.55}
                            x2={b.cxPx - rx * 0.55}
                            y2={b.cyPx + ry * 0.55}
                            stroke="#c0392b"
                            strokeWidth="3.2"
                            strokeLinecap="round"
                          />
                        </g>
                      )}

                      {b.visualRole === "key_outline" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + 2}
                          ry={ry + 2}
                          fill="none"
                          stroke="#476117"
                          strokeWidth="3.5"
                          data-visual-role="key_outline"
                        />
                      )}

                      {b.visualRole === "blank_key_ring" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + 2}
                          ry={ry + 2}
                          fill="none"
                          stroke="#c0392b"
                          strokeWidth="3.5"
                          data-visual-role="blank_key_ring"
                        />
                      )}

                      {b.visualRole === "multi_amber" && (
                        <g data-visual-role="multi_amber">
                          <ellipse
                            cx={b.cxPx}
                            cy={b.cyPx}
                            rx={rx}
                            ry={ry}
                            fill="rgba(184, 94, 0, 0.24)"
                            stroke="#b85e00"
                            strokeWidth="3.5"
                          />
                          {b.isKeyChoice && (
                            <ellipse
                              cx={b.cxPx}
                              cy={b.cyPx}
                              rx={rx + 4}
                              ry={ry + 4}
                              fill="none"
                              stroke="#476117"
                              strokeWidth="2.5"
                            />
                          )}
                        </g>
                      )}

                      {b.visualRole === "detected_ungraded" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx}
                          ry={ry}
                          fill="rgba(27, 54, 68, 0.22)"
                          stroke="#1b3644"
                          strokeWidth="3"
                          data-visual-role="detected_ungraded"
                        />
                      )}

                      {b.isLowConfidenceBorder && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + 5}
                          ry={ry + 5}
                          fill="none"
                          stroke="#b85e00"
                          strokeWidth="3.5"
                          strokeDasharray="6 4"
                          data-low-confidence="true"
                        />
                      )}
                    </g>
                  );
                })}

                {item.state === "blank" && firstBubble && (
                  <text
                    x={Math.max(4, firstBubble.cxPx - firstBubble.rxPx - 46)}
                    y={firstBubble.cyPx + 4}
                    fill="#c0392b"
                    fontSize="13"
                    fontWeight="800"
                    letterSpacing="0.5"
                  >
                    BLANK
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {canInteract && (
          <div
            className="marked-sheet-hitlayer"
            role="group"
            aria-label="Interactive bubble override grid"
          >
            {overlay.items.map((item) =>
              item.bubbles.map((b) => (
                <button
                  key={`${item.itemNumber}-${b.choice}`}
                  type="button"
                  className="marked-sheet-bubble-btn"
                  aria-label={`Item ${item.itemNumber}, Choice ${b.choice}`}
                  aria-pressed={b.isStudentFilled}
                  disabled={disabled}
                  style={{
                    left: `${(b.cxPx / widthPx) * 100}%`,
                    top: `${(b.cyPx / heightPx) * 100}%`,
                    width: `${Math.max(2.2, ((b.rxPx * 2.2) / widthPx) * 100)}%`,
                    height: `${Math.max(1.8, ((b.ryPx * 2.2) / heightPx) * 100)}%`,
                  }}
                  onClick={() => onSelectBubble?.(item.itemNumber, b.choice)}
                />
              )),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
