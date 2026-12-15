import { useEffect, useState } from "react";
import {
  DEVICE_MEDIA_QUERIES,
  detectDeviceMode,
  type DeviceModeState,
} from "@/lib/deviceMode";

export function useDeviceMode(): DeviceModeState {
  const [deviceMode, setDeviceMode] = useState<DeviceModeState>(() =>
    detectDeviceMode(),
  );

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const handleChange = () => {
      const next = detectDeviceMode();
      setDeviceMode((prev) => (prev.mode === next.mode ? prev : next));
    };

    const mediaQueryLists: MediaQueryList[] = DEVICE_MEDIA_QUERIES.map(
      (query) => window.matchMedia(query),
    );

    for (const mql of mediaQueryLists) {
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", handleChange);
      } else if (typeof mql.addListener === "function") {
        mql.addListener(handleChange);
      }
    }

    return () => {
      for (const mql of mediaQueryLists) {
        if (typeof mql.removeEventListener === "function") {
          mql.removeEventListener("change", handleChange);
        } else if (typeof mql.removeListener === "function") {
          mql.removeListener(handleChange);
        }
      }
    };
  }, []);

  return deviceMode;
}
