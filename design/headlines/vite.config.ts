import {defineConfig} from "vite";
import {resolve} from "node:path";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {Home} from "../../website/page";
import {Board} from "./variants";

export default defineConfig({
  root:resolve("design/headlines"),
  publicDir:false,
  build:{outDir:resolve("outputs/title-board"),emptyOutDir:true},
  preview:{host:"127.0.0.1",port:5197,strictPort:true,
    proxy:{"/downloads":"http://127.0.0.1:5196","/personal":"http://127.0.0.1:5196"}},
  plugins:[{
    name:"paperwall-local-art-direction",
    transformIndexHtml:{order:"pre",handler(html){
      const hero=renderToStaticMarkup(createElement(Home))
        .replace(/<h1\b[^>]*>[\s\S]+?<\/h1>/,'<h1 class="display" aria-label="把想法，贴在纸上"></h1>')
        .replace(/<button [^>]*id="replay"[\s\S]+?<\/button>/,"");
      return html.replace("<!--board-->",()=>renderToStaticMarkup(createElement(Board)))
        .replace("<!--home-->",()=>hero);
    }},
  }],
});
