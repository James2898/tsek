/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "libheif-js/wasm-bundle" {
  interface LibheifImage {
    get_width(): number;
    get_height(): number;
    display(
      imageData: { data: Uint8ClampedArray; width: number; height: number },
      callback: (displayData: unknown) => void,
    ): void;
  }
  interface LibheifModule {
    HeifDecoder: new () => {
      decode(data: Uint8Array): LibheifImage[];
    };
  }
  const libheif: LibheifModule;
  export default libheif;
}
