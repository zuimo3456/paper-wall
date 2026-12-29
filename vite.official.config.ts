import {defineConfig} from "vite";
import {resolve} from "node:path";
import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {Home} from "./website/page";

export default defineConfig({
  root: resolve("website"),
  publicDir: false,
  base: "/site/",
  plugins: [{
    name: "paperwall-static-page",
    generateBundle() {
      for(const font of ["Manrope","NotoSerifSC"]) {
        this.emitFile({type:"asset",fileName:`assets/OFL-${font}.txt`,
          source:readFileSync(`public/font-licenses/OFL-${font}.txt`)});
      }
    },
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace("<!--home-->", () => renderToStaticMarkup(createElement(Home))),
    },
  }],
  build: {outDir:resolve("outputs/official-site"),emptyOutDir:true,assetsInlineLimit:0},
});
