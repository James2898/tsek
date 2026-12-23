import {
  MARKED_SHEET_OVERLAY_STYLES,
  type MarkedSheetOverlayModel,
} from "@/domain/markedSheetOverlay";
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
              transform={`rotate(-${MARKED_SHEET_OVERLAY_STYLES.watermarkAngleDeg} ${widthPx / 2} ${heightPx / 2})`}
              fill={MARKED_SHEET_OVERLAY_STYLES.watermarkColor.hex}
              fillOpacity={MARKED_SHEET_OVERLAY_STYLES.watermarkOpacity}
              fontSize={MARKED_SHEET_OVERLAY_STYLES.watermarkFontSizePx}
              fontWeight="800"
              letterSpacing="10"
            >
              {MARKED_SHEET_OVERLAY_STYLES.watermarkText}
            </text>
          )}

          {overlay.items.map((item) => {
            const firstBubble = item.bubbles[0];
            const styles = MARKED_SHEET_OVERLAY_STYLES;
            return (
              <g key={item.itemNumber} data-item-number={item.itemNumber}>
                {item.bubbles.map((b) => {
                  const rx = Math.max(styles.minRadiusPx, b.rxPx);
                  const ry = Math.max(styles.minRadiusPx, b.ryPx);
                  return (
                    <g key={b.choice}>
                      {b.visualRole === "correct_fill" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx}
                          ry={ry}
                          fill={styles.correctFill.fillColor.hex}
                          fillOpacity={styles.correctFill.fillOpacity}
                          stroke={styles.correctFill.strokeColor.hex}
                          strokeWidth={styles.correctFill.strokeWidthPx}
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
                            fill={styles.wrongMark.fillColor.hex}
                            fillOpacity={styles.wrongMark.fillOpacity}
                            stroke={styles.wrongMark.strokeColor.hex}
                            strokeWidth={styles.wrongMark.strokeWidthPx}
                          />
                          <line
                            x1={b.cxPx - rx * styles.wrongMark.crossFactor}
                            y1={b.cyPx - ry * styles.wrongMark.crossFactor}
                            x2={b.cxPx + rx * styles.wrongMark.crossFactor}
                            y2={b.cyPx + ry * styles.wrongMark.crossFactor}
                            stroke={styles.wrongMark.strokeColor.hex}
                            strokeWidth={styles.wrongMark.crossStrokeWidthPx}
                            strokeLinecap="round"
                          />
                          <line
                            x1={b.cxPx + rx * styles.wrongMark.crossFactor}
                            y1={b.cyPx - ry * styles.wrongMark.crossFactor}
                            x2={b.cxPx - rx * styles.wrongMark.crossFactor}
                            y2={b.cyPx + ry * styles.wrongMark.crossFactor}
                            stroke={styles.wrongMark.strokeColor.hex}
                            strokeWidth={styles.wrongMark.crossStrokeWidthPx}
                            strokeLinecap="round"
                          />
                        </g>
                      )}

                      {b.visualRole === "key_outline" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + styles.keyOutline.radiusOffsetPx}
                          ry={ry + styles.keyOutline.radiusOffsetPx}
                          fill="none"
                          stroke={styles.keyOutline.strokeColor.hex}
                          strokeWidth={styles.keyOutline.strokeWidthPx}
                          data-visual-role="key_outline"
                        />
                      )}

                      {b.visualRole === "blank_key_ring" && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + styles.blankKeyRing.radiusOffsetPx}
                          ry={ry + styles.blankKeyRing.radiusOffsetPx}
                          fill="none"
                          stroke={styles.blankKeyRing.strokeColor.hex}
                          strokeWidth={styles.blankKeyRing.strokeWidthPx}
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
                            fill={styles.multiAmber.fillColor.hex}
                            fillOpacity={styles.multiAmber.fillOpacity}
                            stroke={styles.multiAmber.strokeColor.hex}
                            strokeWidth={styles.multiAmber.strokeWidthPx}
                          />
                          {b.isKeyChoice && (
                            <ellipse
                              cx={b.cxPx}
                              cy={b.cyPx}
                              rx={rx + styles.multiAmber.keyRingRadiusOffsetPx}
                              ry={ry + styles.multiAmber.keyRingRadiusOffsetPx}
                              fill="none"
                              stroke={styles.multiAmber.keyRingStrokeColor.hex}
                              strokeWidth={
                                styles.multiAmber.keyRingStrokeWidthPx
                              }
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
                          fill={styles.detectedUngraded.fillColor.hex}
                          fillOpacity={styles.detectedUngraded.fillOpacity}
                          stroke={styles.detectedUngraded.strokeColor.hex}
                          strokeWidth={styles.detectedUngraded.strokeWidthPx}
                          data-visual-role="detected_ungraded"
                        />
                      )}

                      {b.isLowConfidenceBorder && (
                        <ellipse
                          cx={b.cxPx}
                          cy={b.cyPx}
                          rx={rx + styles.lowConfidenceBorder.radiusOffsetPx}
                          ry={ry + styles.lowConfidenceBorder.radiusOffsetPx}
                          fill="none"
                          stroke={styles.lowConfidenceBorder.strokeColor.hex}
                          strokeWidth={styles.lowConfidenceBorder.strokeWidthPx}
                          strokeDasharray={styles.lowConfidenceBorder.dashArrayPx.join(
                            " ",
                          )}
                          data-low-confidence="true"
                        />
                      )}
                    </g>
                  );
                })}

                {item.state === "blank" && firstBubble && (
                  <text
                    x={Math.max(
                      styles.blankLabel.minLeftPx,
                      firstBubble.cxPx -
                        firstBubble.rxPx -
                        styles.blankLabel.offsetLeftPx,
                    )}
                    y={firstBubble.cyPx + styles.blankLabel.offsetDownPx}
                    fill={styles.blankLabel.color.hex}
                    fontSize={styles.blankLabel.fontSizePx}
                    fontWeight="800"
                    letterSpacing="0.5"
                  >
                    {styles.blankLabel.text}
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
