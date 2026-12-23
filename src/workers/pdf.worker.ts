import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import {
  MARKED_SHEET_OVERLAY_STYLES,
  computeMarkedSheetOverlayModel,
  type OverlayColorSpec,
} from "@/domain/markedSheetOverlay";
import {
  PDF_PAGE_SIZE_A4,
  PDF_PROTOCOL_VERSION,
  formatPdfHeaderBanner,
  sanitizeForWinAnsi,
  type PdfWorkerInboundMessage,
  type PdfWorkerOutboundMessage,
} from "@/domain/pdfExportHelpers";

const MARGIN_X = 24;
const MARGIN_BOTTOM = 24;
const MARGIN_TOP = 20;
const BANNER_HEIGHT = 36;
const BANNER_GAP = 8;

const BANNER_X = MARGIN_X;
const BANNER_Y = PDF_PAGE_SIZE_A4.heightPt - MARGIN_TOP - BANNER_HEIGHT; // 785.89
const BANNER_WIDTH = PDF_PAGE_SIZE_A4.widthPt - MARGIN_X * 2; // 547.28
const BANNER_MAX_TEXT_WIDTH = BANNER_WIDTH - 20; // 527.28

const AVAIL_X = MARGIN_X;
const AVAIL_Y = MARGIN_BOTTOM;
const AVAIL_W = BANNER_WIDTH; // 547.28
const AVAIL_H = BANNER_Y - BANNER_GAP - MARGIN_BOTTOM; // 753.89

const BANNER_BG = rgb(247 / 255, 243 / 255, 231 / 255); // #f7f3e7
const BANNER_BORDER = rgb(27 / 255, 54 / 255, 68 / 255); // #1b3644
const BANNER_TEXT = rgb(27 / 255, 54 / 255, 68 / 255);
const PLACEHOLDER_BG = rgb(247 / 255, 243 / 255, 231 / 255);
const PLACEHOLDER_TEXT = rgb(100 / 255, 110 / 255, 118 / 255);

function toRgb(spec: OverlayColorSpec) {
  return rgb(spec.rgb01[0], spec.rgb01[1], spec.rgb01[2]);
}

function fitBannerText(
  text: string,
  font: PDFFont,
): { readonly text: string; readonly fontSize: number } {
  const safe = sanitizeForWinAnsi(text);
  for (let size = 10.5; size >= 8; size -= 0.5) {
    if (font.widthOfTextAtSize(safe, size) <= BANNER_MAX_TEXT_WIDTH) {
      return { text: safe, fontSize: size };
    }
  }
  const minSize = 8;
  let truncated = safe;
  while (
    truncated.length > 3 &&
    font.widthOfTextAtSize(`${truncated}...`, minSize) > BANNER_MAX_TEXT_WIDTH
  ) {
    truncated = truncated.slice(0, -1);
  }
  return { text: `${truncated}...`, fontSize: minSize };
}

function drawHeaderBanner(
  page: PDFPage,
  fontBold: PDFFont,
  bannerText: string,
): void {
  page.drawRectangle({
    x: BANNER_X,
    y: BANNER_Y,
    width: BANNER_WIDTH,
    height: BANNER_HEIGHT,
    color: BANNER_BG,
  });

  page.drawLine({
    start: { x: BANNER_X, y: BANNER_Y },
    end: { x: BANNER_X + BANNER_WIDTH, y: BANNER_Y },
    thickness: 0.75,
    color: BANNER_BORDER,
    opacity: 0.2,
  });

  const fitted = fitBannerText(bannerText, fontBold);
  page.drawText(fitted.text, {
    x: BANNER_X + 10,
    y: BANNER_Y + (BANNER_HEIGHT - fitted.fontSize) / 2 + 1,
    size: fitted.fontSize,
    font: fontBold,
    color: BANNER_TEXT,
  });
}

function drawNeedsReviewWatermark(
  page: PDFPage,
  fontBold: PDFFont,
  centerX: number,
  centerY: number,
  stageWidthPt: number,
): void {
  const text = MARKED_SHEET_OVERLAY_STYLES.watermarkText;
  const fontSize = Math.max(28, Math.min(54, stageWidthPt * 0.088));
  const textWidth = fontBold.widthOfTextAtSize(text, fontSize);
  const angleRad = (MARKED_SHEET_OVERLAY_STYLES.watermarkAngleDeg * Math.PI) / 180;
  const halfW = textWidth / 2;
  const x = centerX - halfW * Math.cos(angleRad);
  const y = centerY - halfW * Math.sin(angleRad);

  page.drawText(text, {
    x,
    y,
    size: fontSize,
    font: fontBold,
    color: toRgb(MARKED_SHEET_OVERLAY_STYLES.watermarkColor),
    opacity: MARKED_SHEET_OVERLAY_STYLES.watermarkOpacity,
    rotate: degrees(MARKED_SHEET_OVERLAY_STYLES.watermarkAngleDeg),
  });
}

function drawUnavailablePlaceholder(
  page: PDFPage,
  fontBold: PDFFont,
  fontRegular: PDFFont,
  reason: string | null | undefined,
  showWatermark: boolean,
): void {
  const boxH = 180;
  const boxY = AVAIL_Y + (AVAIL_H - boxH) / 2;

  page.drawRectangle({
    x: AVAIL_X,
    y: boxY,
    width: AVAIL_W,
    height: boxH,
    color: PLACEHOLDER_BG,
    borderColor: BANNER_BORDER,
    borderOpacity: 0.22,
    borderWidth: 1,
  });

  const title = sanitizeForWinAnsi("Photo unavailable — see CSV export");
  const titleSize = 13;
  const titleW = fontBold.widthOfTextAtSize(title, titleSize);
  page.drawText(title, {
    x: AVAIL_X + (AVAIL_W - titleW) / 2,
    y: boxY + boxH / 2 + 6,
    size: titleSize,
    font: fontBold,
    color: BANNER_TEXT,
  });

  if (reason && reason.trim().length > 0) {
    const safeReason = sanitizeForWinAnsi(reason.trim());
    const reasonSize = 9.5;
    const reasonW = fontRegular.widthOfTextAtSize(safeReason, reasonSize);
    page.drawText(safeReason, {
      x: AVAIL_X + Math.max(12, (AVAIL_W - reasonW) / 2),
      y: boxY + boxH / 2 - 14,
      size: reasonSize,
      font: fontRegular,
      color: PLACEHOLDER_TEXT,
    });
  }

  if (showWatermark) {
    drawNeedsReviewWatermark(
      page,
      fontBold,
      AVAIL_X + AVAIL_W / 2,
      AVAIL_Y + AVAIL_H / 2,
      AVAIL_W,
    );
  }
}

export interface CompileMarkedPdfHooks {
  readonly isCancelled?: () => boolean;
  readonly onProgress?: (
    completedPages: number,
    totalPages: number,
    message: string,
  ) => void;
}

export interface CompileMarkedPdfOutput {
  readonly pdfBytes: Uint8Array;
  readonly pageCount: number;
  readonly missingPhotoCount: number;
  readonly cancelled: boolean;
}

/**
 * Pure pdf-lib marked PDF compiler (zero DOM).
 * Used directly by `pdf.worker.ts` and unit tests (`RED-2`, `RED-5b`).
 */
export async function compileMarkedPdfDocument(
  message: Extract<PdfWorkerInboundMessage, { type: "build" }>,
  hooks: CompileMarkedPdfHooks = {},
): Promise<CompileMarkedPdfOutput> {
  if (message.pages.length === 0) {
    throw new Error("EMPTY_PAGES: No sheets available to export.");
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeForWinAnsi(message.examTitle));
  pdfDoc.setCreator("Tsek Grade");

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const totalPages = message.pages.length;
  let missingPhotoCount = 0;

  for (let idx = 0; idx < totalPages; idx += 1) {
    if (hooks.isCancelled?.()) {
      return {
        pdfBytes: new Uint8Array(0),
        pageCount: idx,
        missingPhotoCount,
        cancelled: true,
      };
    }

    const pageInput = message.pages[idx]!;
    const page = pdfDoc.addPage([
      PDF_PAGE_SIZE_A4.widthPt,
      PDF_PAGE_SIZE_A4.heightPt,
    ]);

    const bannerText = formatPdfHeaderBanner({
      studentName: pageInput.studentName,
      section: pageInput.section,
      set: pageInput.set,
      scoreRaw: pageInput.scoreRaw,
      itemCount: message.itemCount,
      scorePct: pageInput.scorePct,
    });
    drawHeaderBanner(page, fontBold, bannerText);

    const overlay = computeMarkedSheetOverlayModel({
      layout: message.layout,
      itemCount: message.itemCount,
      answers: pageInput.answers,
      set: pageInput.set,
      answerKeys: message.answerKeys,
      status: pageInput.status,
      flags: pageInput.flags,
    });

    let embeddedImage = null;
    if (pageInput.jpegBuffer !== null) {
      try {
        embeddedImage = await pdfDoc.embedJpg(pageInput.jpegBuffer);
      } catch {
        embeddedImage = null;
      }
    }

    if (!embeddedImage) {
      missingPhotoCount += 1;
      drawUnavailablePlaceholder(
        page,
        fontBold,
        fontRegular,
        pageInput.photoUnavailableReason,
        overlay.showNeedsReviewWatermark,
      );
    } else {
      const scale = Math.min(
        AVAIL_W / embeddedImage.width,
        AVAIL_H / embeddedImage.height,
      );
      const imgW = embeddedImage.width * scale;
      const imgH = embeddedImage.height * scale;
      const imgX = AVAIL_X + (AVAIL_W - imgW) / 2;
      const imgY = AVAIL_Y + (AVAIL_H - imgH) / 2;

      page.drawImage(embeddedImage, {
        x: imgX,
        y: imgY,
        width: imgW,
        height: imgH,
      });

      const { widthPx, heightPx } = overlay.canonicalSize;
      const strokeScale = imgW / widthPx;
      const styles = MARKED_SHEET_OVERLAY_STYLES;

      if (overlay.showNeedsReviewWatermark) {
        drawNeedsReviewWatermark(
          page,
          fontBold,
          imgX + imgW / 2,
          imgY + imgH / 2,
          imgW,
        );
      }

      for (const item of overlay.items) {
        const firstBubble = item.bubbles[0];

        for (const b of item.bubbles) {
          const rxPx = Math.max(styles.minRadiusPx, b.rxPx);
          const ryPx = Math.max(styles.minRadiusPx, b.ryPx);
          const pdfCx = imgX + b.pageCx * imgW;
          const pdfCy = imgY + (1 - b.pageCy) * imgH;
          const pdfRx = (rxPx / widthPx) * imgW;
          const pdfRy = (ryPx / heightPx) * imgH;

          if (b.visualRole === "correct_fill") {
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: pdfRx,
              yScale: pdfRy,
              color: toRgb(styles.correctFill.fillColor),
              opacity: styles.correctFill.fillOpacity,
              borderColor: toRgb(styles.correctFill.strokeColor),
              borderWidth: styles.correctFill.strokeWidthPx * strokeScale,
            });
          } else if (b.visualRole === "wrong_mark") {
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: pdfRx,
              yScale: pdfRy,
              color: toRgb(styles.wrongMark.fillColor),
              opacity: styles.wrongMark.fillOpacity,
              borderColor: toRgb(styles.wrongMark.strokeColor),
              borderWidth: styles.wrongMark.strokeWidthPx * strokeScale,
            });
            const dx = pdfRx * styles.wrongMark.crossFactor;
            const dy = pdfRy * styles.wrongMark.crossFactor;
            const crossColor = toRgb(styles.wrongMark.strokeColor);
            const crossWidth =
              styles.wrongMark.crossStrokeWidthPx * strokeScale;
            page.drawLine({
              start: { x: pdfCx - dx, y: pdfCy - dy },
              end: { x: pdfCx + dx, y: pdfCy + dy },
              thickness: crossWidth,
              color: crossColor,
            });
            page.drawLine({
              start: { x: pdfCx + dx, y: pdfCy - dy },
              end: { x: pdfCx - dx, y: pdfCy + dy },
              thickness: crossWidth,
              color: crossColor,
            });
          } else if (b.visualRole === "key_outline") {
            const o = styles.keyOutline.radiusOffsetPx;
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: ((rxPx + o) / widthPx) * imgW,
              yScale: ((ryPx + o) / heightPx) * imgH,
              borderColor: toRgb(styles.keyOutline.strokeColor),
              borderWidth: styles.keyOutline.strokeWidthPx * strokeScale,
            });
          } else if (b.visualRole === "blank_key_ring") {
            const o = styles.blankKeyRing.radiusOffsetPx;
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: ((rxPx + o) / widthPx) * imgW,
              yScale: ((ryPx + o) / heightPx) * imgH,
              borderColor: toRgb(styles.blankKeyRing.strokeColor),
              borderWidth: styles.blankKeyRing.strokeWidthPx * strokeScale,
            });
          } else if (b.visualRole === "multi_amber") {
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: pdfRx,
              yScale: pdfRy,
              color: toRgb(styles.multiAmber.fillColor),
              opacity: styles.multiAmber.fillOpacity,
              borderColor: toRgb(styles.multiAmber.strokeColor),
              borderWidth: styles.multiAmber.strokeWidthPx * strokeScale,
            });
            if (b.isKeyChoice) {
              const ko = styles.multiAmber.keyRingRadiusOffsetPx;
              page.drawEllipse({
                x: pdfCx,
                y: pdfCy,
                xScale: ((rxPx + ko) / widthPx) * imgW,
                yScale: ((ryPx + ko) / heightPx) * imgH,
                borderColor: toRgb(styles.multiAmber.keyRingStrokeColor),
                borderWidth:
                  styles.multiAmber.keyRingStrokeWidthPx * strokeScale,
              });
            }
          } else if (b.visualRole === "detected_ungraded") {
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: pdfRx,
              yScale: pdfRy,
              color: toRgb(styles.detectedUngraded.fillColor),
              opacity: styles.detectedUngraded.fillOpacity,
              borderColor: toRgb(styles.detectedUngraded.strokeColor),
              borderWidth: styles.detectedUngraded.strokeWidthPx * strokeScale,
            });
          }

          if (b.isLowConfidenceBorder) {
            const lo = styles.lowConfidenceBorder.radiusOffsetPx;
            page.drawEllipse({
              x: pdfCx,
              y: pdfCy,
              xScale: ((rxPx + lo) / widthPx) * imgW,
              yScale: ((ryPx + lo) / heightPx) * imgH,
              borderColor: toRgb(styles.lowConfidenceBorder.strokeColor),
              borderWidth:
                styles.lowConfidenceBorder.strokeWidthPx * strokeScale,
              borderDashArray: [
                styles.lowConfidenceBorder.dashArrayPx[0] * strokeScale,
                styles.lowConfidenceBorder.dashArrayPx[1] * strokeScale,
              ],
            });
          }
        }

        if (item.state === "blank" && firstBubble) {
          const labelX =
            imgX +
            (Math.max(
              styles.blankLabel.minLeftPx,
              firstBubble.cxPx -
                firstBubble.rxPx -
                styles.blankLabel.offsetLeftPx,
            ) /
              widthPx) *
              imgW;
          const labelY =
            imgY +
            (1 -
              (firstBubble.cyPx + styles.blankLabel.offsetDownPx) / heightPx) *
              imgH;
          page.drawText(styles.blankLabel.text, {
            x: labelX,
            y: labelY,
            size: Math.max(5.5, styles.blankLabel.fontSizePx * strokeScale),
            font: fontBold,
            color: toRgb(styles.blankLabel.color),
          });
        }
      }
    }

    const completedPages = idx + 1;
    hooks.onProgress?.(
      completedPages,
      totalPages,
      `Building PDF: ${completedPages} / ${totalPages} pages…`,
    );
  }

  if (hooks.isCancelled?.()) {
    return {
      pdfBytes: new Uint8Array(0),
      pageCount: totalPages,
      missingPhotoCount,
      cancelled: true,
    };
  }

  if (missingPhotoCount === totalPages) {
    throw new Error(
      "ALL_PHOTOS_UNAVAILABLE: All sheet photos for this exam are unavailable or corrupt. Use CSV export instead.",
    );
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    pageCount: totalPages,
    missingPhotoCount,
    cancelled: false,
  };
}

interface PdfWorkerGlobalScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<PdfWorkerInboundMessage>) => void) | null;
}

// Web Worker runtime listener (guarded so Vitest Node/jsdom imports don't throw)
const workerScope =
  typeof self !== "undefined" &&
  typeof (self as unknown as PdfWorkerGlobalScope).postMessage === "function" &&
  !("document" in globalThis)
    ? (self as unknown as PdfWorkerGlobalScope)
    : null;

if (workerScope) {
  let cancelledJobId: string | null = null;

  workerScope.onmessage = (event: MessageEvent<PdfWorkerInboundMessage>) => {
    const msg = event.data;
    if (!msg || msg.protocolVersion !== PDF_PROTOCOL_VERSION) {
      return;
    }

    if (msg.type === "cancel") {
      cancelledJobId = msg.jobId;
      return;
    }

    if (msg.type === "build") {
      const jobId = msg.jobId;
      if (msg.pages.length === 0) {
        const errOut: PdfWorkerOutboundMessage = {
          type: "error",
          protocolVersion: PDF_PROTOCOL_VERSION,
          jobId,
          code: "EMPTY_PAGES",
          message: "No scanned sheets available to export.",
        };
        workerScope.postMessage(errOut);
        return;
      }

      void compileMarkedPdfDocument(msg, {
        isCancelled: () => cancelledJobId === jobId,
        onProgress: (completedPages, totalPages, messageText) => {
          const progOut: PdfWorkerOutboundMessage = {
            type: "progress",
            protocolVersion: PDF_PROTOCOL_VERSION,
            jobId,
            completedPages,
            totalPages,
            message: messageText,
          };
          workerScope.postMessage(progOut);
        },
      })
        .then((result) => {
          if (result.cancelled || cancelledJobId === jobId) {
            return;
          }
          const copy = new Uint8Array(result.pdfBytes.byteLength);
          copy.set(result.pdfBytes);
          const doneOut: PdfWorkerOutboundMessage = {
            type: "done",
            protocolVersion: PDF_PROTOCOL_VERSION,
            jobId,
            pdfBuffer: copy.buffer,
            pageCount: result.pageCount,
            missingPhotoCount: result.missingPhotoCount,
            byteLength: copy.byteLength,
          };
          workerScope.postMessage(doneOut, [copy.buffer]);
        })
        .catch((err: unknown) => {
          const rawMessage =
            typeof err === "object" &&
            err !== null &&
            typeof (err as Record<string, unknown>).message === "string"
              ? String((err as Record<string, unknown>).message)
              : "Failed to compile marked PDF.";
          const isAllUnavailable = rawMessage.startsWith(
            "ALL_PHOTOS_UNAVAILABLE:",
          );
          const errOut: PdfWorkerOutboundMessage = {
            type: "error",
            protocolVersion: PDF_PROTOCOL_VERSION,
            jobId,
            code: isAllUnavailable
              ? "ALL_PHOTOS_UNAVAILABLE"
              : "PDF_BUILD_FAILED",
            message: isAllUnavailable
              ? rawMessage.replace(/^ALL_PHOTOS_UNAVAILABLE:\s*/, "")
              : rawMessage,
          };
          workerScope.postMessage(errOut);
        });
    }
  };
}
