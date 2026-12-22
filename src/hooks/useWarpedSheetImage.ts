import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import type {
  SignedWarpedSheetUrl,
  SubmissionsService,
  SubmissionsServiceError,
} from "@/services/submissionsService";

export type WarpedSheetImageState = "idle" | "loading" | "ready" | "error";

export interface UseWarpedSheetImageResult {
  readonly imageUrl: string | null;
  readonly imageState: WarpedSheetImageState;
  readonly imageError: SubmissionsServiceError | null;
  readonly retry: () => void;
}

const SIGNED_URL_EXPIRY_SEC = 3600;
const REFRESH_MARGIN_MS = 60_000;

export function useWarpedSheetImage(params: {
  readonly submissionId: string | null;
  readonly warpedImagePath: string | null;
  readonly submissionsService: SubmissionsService;
  readonly enabled?: boolean;
}): UseWarpedSheetImageResult {
  const {
    submissionId,
    warpedImagePath,
    submissionsService,
    enabled = true,
  } = params;
  const { reportAuthError } = useAuth();

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageState, setImageState] = useState<WarpedSheetImageState>("idle");
  const [imageError, setImageError] =
    useState<SubmissionsServiceError | null>(null);

  const cacheRef = useRef<Map<string, SignedWarpedSheetUrl>>(new Map());
  const attemptIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    const cache = cacheRef.current;
    return () => {
      isMountedRef.current = false;
      cache.clear();
    };
  }, []);

  const fetchSignedUrl = useCallback(
    async (options?: { readonly bypassCache?: boolean }) => {
      const attemptId = ++attemptIdRef.current;

      if (!enabled || !submissionId) {
        setImageUrl(null);
        setImageState("idle");
        setImageError(null);
        return;
      }

      const trimmedPath = warpedImagePath?.trim() ?? "";
      if (trimmedPath.length === 0) {
        setImageUrl(null);
        setImageState("error");
        setImageError({
          code: "NOT_FOUND",
          sqlState: null,
          httpStatus: 404,
          userMessage: "No warped sheet image is stored for this submission.",
          retryable: false,
          constraint: null,
          rawError: null,
          stage: "storage_signed_url",
          orphanStoragePath: null,
        });
        return;
      }

      const cacheKey = `${submissionId}::${trimmedPath}`;
      if (!options?.bypassCache) {
        const cached = cacheRef.current.get(cacheKey);
        if (cached && cached.expiresAtMs - REFRESH_MARGIN_MS > Date.now()) {
          setImageUrl(cached.signedUrl);
          setImageState("ready");
          setImageError(null);
          return;
        }
      }

      setImageState("loading");
      setImageError(null);

      const res = await submissionsService.createWarpedSheetSignedUrl(
        trimmedPath,
        SIGNED_URL_EXPIRY_SEC,
      );

      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return;
      }

      if (!res.ok) {
        if (res.error.code === "AUTH_REQUIRED") {
          reportAuthError(res.error.rawError);
          setImageState("error");
          setImageError(res.error);
          return;
        }
        setImageUrl(null);
        setImageState("error");
        setImageError(res.error);
        return;
      }

      cacheRef.current.set(cacheKey, res.data);
      setImageUrl(res.data.signedUrl);
      setImageState("ready");
      setImageError(null);
    },
    [enabled, reportAuthError, submissionId, submissionsService, warpedImagePath],
  );

  useEffect(() => {
    void fetchSignedUrl();
  }, [fetchSignedUrl]);

  const retry = useCallback(() => {
    void fetchSignedUrl({ bypassCache: true });
  }, [fetchSignedUrl]);

  return { imageUrl, imageState, imageError, retry };
}
