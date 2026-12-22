import { describe, expect, it, vi } from "vitest";
import { ITEM_FLAG_CODES, formatItemFlag, scoreSubmission } from "@/domain/scoring";
import { DEFAULT_ZG60_LAYOUT } from "@/domain/zg60Layout";
import type { AnswerChoice } from "@/services/database.types";
import { MatScope, runOmrPipeline } from "@/workers/omrPipeline";
import { renderSyntheticZg60Sheet } from "@/workers/syntheticZg60";

const CHOICES: readonly AnswerChoice[] = ["A", "B", "C", "D"];

function makePatternAnswers(): AnswerChoice[] {
  return Array.from({ length: 60 }, (_, idx) => CHOICES[idx % 4]!);
}

const dummyJpegEncoder = () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;

describe("P4.2 omrPipeline (RED-4, RED-5, RED-6, RED-7, RED-8, RED-9)", () => {
  it("RED-4 (MatScope): deletes every allocated cv.Mat wrapper in finally including on thrown errors", async () => {
    const deleted: string[] = [];
    const scope = new MatScope();
    scope.track({ delete: () => deleted.push("m1") });
    scope.track({ delete: () => deleted.push("m2") });
    scope.dispose();
    expect(deleted).toEqual(["m2", "m1"]);

    // Also verify runOmrPipeline releases all allocated mats even when an error throws mid-run
    const pipelineDeleted: string[] = [];
    const sheet = renderSyntheticZg60Sheet({
      answers: makePatternAnswers(),
      set: "A",
    });

    await expect(
      runOmrPipeline(sheet, {
        layout: DEFAULT_ZG60_LAYOUT,
        jpegEncoder: dummyJpegEncoder,
        matFactory: (label) => ({
          delete: () => pipelineDeleted.push(label),
        }),
        throwAfterAlloc: true,
      }),
    ).rejects.toThrow();

    expect(pipelineDeleted.length).toBeGreaterThan(0);
  });

  it("RED-5: synthetic cleanly shaded zg60 image decodes all 60 items at 100% accuracy into 60-element answers[] and finite perBubbleConfidence", async () => {
    const expectedAnswers = makePatternAnswers();
    const sheet = renderSyntheticZg60Sheet({
      answers: expectedAnswers,
      set: "B",
    });

    const result = await runOmrPipeline(sheet, {
      layout: DEFAULT_ZG60_LAYOUT,
      qrDecoder: () => "QR-SYNTH-001",
      jpegEncoder: dummyJpegEncoder,
    });

    expect(result.outcome).toBe("parsed");
    if (result.outcome !== "parsed") return;

    expect(result.answers).toHaveLength(60);
    expect(result.answers).toEqual(expectedAnswers);
    expect(result.detectedSet).toBe("B");
    expect(result.lowConfidenceItems).toEqual([]);
    expect(result.rawQrValue).toBe("QR-SYNTH-001");
    expect(result.qrDecodeStage).toBe(1);

    for (let i = 1; i <= 60; i += 1) {
      const conf = result.perBubbleConfidence[String(i)];
      expect(conf).toBeDefined();
      for (const c of CHOICES) {
        expect(Number.isFinite(conf![c])).toBe(true);
        expect(conf![c]).toBeGreaterThanOrEqual(0);
        expect(conf![c]).toBeLessThanOrEqual(1);
      }
    }
  });

  it("RED-6: 90°, 180°, and 270° rotated synthetic zg60 sheets auto-orient and produce identical 60-item readings and scores as 0°", async () => {
    const expectedAnswers = makePatternAnswers();
    const keySlice = [{ set: "A" as const, answers: expectedAnswers }];

    const baseSheet = renderSyntheticZg60Sheet({
      answers: expectedAnswers,
      set: "A",
      rotationDeg: 0,
    });
    const baseRes = await runOmrPipeline(baseSheet, {
      layout: DEFAULT_ZG60_LAYOUT,
      qrDecoder: () => "QR-ROT-001",
      jpegEncoder: dummyJpegEncoder,
    });
    expect(baseRes.outcome).toBe("parsed");
    if (baseRes.outcome !== "parsed") return;

    const baseScored = scoreSubmission({
      itemCount: 60,
      answers: baseRes.answers,
      set: baseRes.detectedSet,
      answerKeys: keySlice,
    });
    expect(baseScored.ok).toBe(true);

    for (const rot of [90, 180, 270] as const) {
      const rotatedSheet = renderSyntheticZg60Sheet({
        answers: expectedAnswers,
        set: "A",
        rotationDeg: rot,
      });
      const res = await runOmrPipeline(rotatedSheet, {
        layout: DEFAULT_ZG60_LAYOUT,
        qrDecoder: () => "QR-ROT-001",
        jpegEncoder: dummyJpegEncoder,
      });
      expect(res.outcome).toBe("parsed");
      if (res.outcome !== "parsed") continue;

      expect(res.detectedRotationDeg).toBe(rot);
      expect(res.answers).toEqual(baseRes.answers);
      expect(res.detectedSet).toBe(baseRes.detectedSet);

      const scored = scoreSubmission({
        itemCount: 60,
        answers: res.answers,
        set: res.detectedSet,
        answerKeys: keySlice,
      });
      expect(scored.ok).toBe(true);
      if (scored.ok && baseScored.ok) {
        expect(scored.data.score_raw).toBe(baseScored.data.score_raw);
        expect(scored.data.score_pct).toBe(baseScored.data.score_pct);
      }
    }
  });

  it("RED-7: uneven linear lighting gradient across synthetic zg60 sheet still reads all 60 bubbles accurately via relative per-sheet thresholding", async () => {
    const expectedAnswers = makePatternAnswers();
    const gradientSheet = renderSyntheticZg60Sheet({
      answers: expectedAnswers,
      set: "C",
      lightingGradient: {
        topLeftBrightness: 1.0,
        bottomRightBrightness: 0.42,
      },
    });

    const result = await runOmrPipeline(gradientSheet, {
      layout: DEFAULT_ZG60_LAYOUT,
      qrDecoder: () => "QR-GRAD-001",
      jpegEncoder: dummyJpegEncoder,
    });

    expect(result.outcome).toBe("parsed");
    if (result.outcome !== "parsed") return;
    expect(result.answers).toEqual(expectedAnswers);
    expect(result.detectedSet).toBe("C");
  });

  it("RED-8: missing page or block corner registration mark rejects cleanly with MARKS_NOT_FOUND", async () => {
    const missingPageMark = renderSyntheticZg60Sheet({
      answers: makePatternAnswers(),
      omitPageCorner: "bottomRight",
    });
    const pageRes = await runOmrPipeline(missingPageMark, {
      layout: DEFAULT_ZG60_LAYOUT,
      jpegEncoder: dummyJpegEncoder,
    });
    expect(pageRes.outcome).toBe("rejected");
    if (pageRes.outcome === "rejected") {
      expect(pageRes.rejectionFlag).toBe("MARKS_NOT_FOUND");
    }

    const missingBlockMark = renderSyntheticZg60Sheet({
      answers: makePatternAnswers(),
      omitBlockCorner: { blockId: "c1-b2", corner: "topRight" },
    });
    const blockRes = await runOmrPipeline(missingBlockMark, {
      layout: DEFAULT_ZG60_LAYOUT,
      jpegEncoder: dummyJpegEncoder,
    });
    expect(blockRes.outcome).toBe("rejected");
    if (blockRes.outcome === "rejected") {
      expect(blockRes.rejectionFlag).toBe("MARKS_NOT_FOUND");
    }
  });

  it("RED-9: smudged/borderline bubble inside ambiguous band emits LOW_CONFIDENCE:<item> and sets status flagged instead of silent misread", async () => {
    const answers = makePatternAnswers();
    // Make Q7 have a smudged/borderline bubble on choice B (intensity ~0.38, inside [0.22..0.55] ambiguous band)
    answers[6] = "" as AnswerChoice;
    const smudgedSheet = renderSyntheticZg60Sheet({
      answers,
      set: "A",
      bubbleOverrides: [{ itemNumber: 7, choice: "B", fillIntensity: 0.38 }],
    });

    const result = await runOmrPipeline(smudgedSheet, {
      layout: DEFAULT_ZG60_LAYOUT,
      qrDecoder: () => "QR-SMUDGE-001",
      jpegEncoder: dummyJpegEncoder,
    });

    expect(result.outcome).toBe("parsed");
    if (result.outcome !== "parsed") return;

    expect(result.lowConfidenceItems).toContain(7);

    const scored = scoreSubmission({
      itemCount: 60,
      answers: result.answers,
      set: result.detectedSet,
      answerKeys: [{ set: "A", answers: makePatternAnswers() }],
      lowConfidenceItems: result.lowConfidenceItems,
    });
    expect(scored.ok).toBe(true);
    if (scored.ok) {
      expect(scored.data.status).toBe("flagged");
      expect(scored.data.flags).toContain(
        formatItemFlag(ITEM_FLAG_CODES.LOW_CONFIDENCE, 7),
      );
    }
  });

  it("multi-stage QR decode tries stages 1 -> 2 -> 3 and flags QR_UNREADABLE if all fail", async () => {
    const stagesSeen: number[] = [];
    const qrDecoder = vi.fn((_img: unknown, stage: 1 | 2 | 3) => {
      stagesSeen.push(stage);
      return null;
    });

    const sheet = renderSyntheticZg60Sheet({
      answers: makePatternAnswers(),
      set: "A",
    });

    const result = await runOmrPipeline(sheet, {
      layout: DEFAULT_ZG60_LAYOUT,
      qrDecoder,
      jpegEncoder: dummyJpegEncoder,
    });

    expect(result.outcome).toBe("parsed");
    if (result.outcome !== "parsed") return;
    expect(stagesSeen).toEqual([1, 2, 3]);
    expect(result.rawQrValue).toBeNull();
    expect(result.qrDecodeStage).toBeNull();
    expect(result.sheetFlags).toContain("QR_UNREADABLE");
  });
});
