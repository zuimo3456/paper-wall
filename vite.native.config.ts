import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root:path.resolve("accounts-web"),publicDir:path.resolve("public"),base:"/",plugins:[react()],
  define:{"import.meta.env.VITE_PAPER_NATIVE":JSON.stringify("1"),"import.meta.env.VITE_WALL_API_BASE":JSON.stringify("")},
  build:{outDir:path.resolve("outputs/clients/web"),emptyOutDir:true},
});
