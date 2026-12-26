import {build,preview} from "vite";
import {resolve} from "node:path";
import react from "@vitejs/plugin-react";
const config={configFile:false,root:resolve("examples/reliability"),publicDir:resolve("public"),plugins:[react()],
  build:{outDir:resolve("outputs/reliability-015/review"),emptyOutDir:true},
  preview:{host:"127.0.0.1",port:5185,strictPort:true}};
await build(config);
if(!process.argv.includes("--build-only"))(await preview(config)).printUrls();
