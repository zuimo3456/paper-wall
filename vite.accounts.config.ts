import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import {accountsOfflinePlugin} from "./scripts/vite/accounts-offline-plugin";
export default defineConfig({root:path.resolve("accounts-web"),publicDir:path.resolve("public"),base:"/",plugins:[react(),accountsOfflinePlugin()],define:{"import.meta.env.VITE_WALL_API_BASE":JSON.stringify("")},build:{outDir:path.resolve("outputs/accounts-preview/public"),emptyOutDir:true}});
