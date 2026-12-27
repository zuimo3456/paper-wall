declare module "*.woff2?inline" {
  const dataUrl: string;
  export default dataUrl;
}

interface ImportMetaEnv {
  readonly VITE_WALL_API_BASE?: string;
  readonly VITE_PAPER_NATIVE?: string;
  readonly VITE_PAPER_BETA_VERSION?: string;
}
