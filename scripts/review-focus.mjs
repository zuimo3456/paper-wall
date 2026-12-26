import {build,preview} from "vite";
import {resolve} from "node:path";
import react from "@vitejs/plugin-react";
const config={configFile:false,root:resolve("examples/focus"),publicDir:resolve("public"),plugins:[react()],
  build:{outDir:resolve("outputs/focus-017/review"),emptyOutDir:true},
  preview:{host:"127.0.0.1",port:5187,strictPort:true}};
await build(config);
if(!process.argv.includes("--build-only"))(await preview(config)).printUrls();
