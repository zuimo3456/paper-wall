import React from "react";
import {createRoot} from "react-dom/client";
import AccountsApp from "./app";
import {nativeClient} from "./transport";
import "../app/globals.css";
import "../app/paper-motion.css";
import "./accounts.css";
import "./account-security.css";
import "./account-redesign.css";
import "../app/reliability.css";
createRoot(document.getElementById("root")!).render(<AccountsApp/>);
if(!nativeClient&&"serviceWorker" in navigator&&import.meta.env.PROD){
  window.addEventListener("load",()=>{void navigator.serviceWorker.register("/sw.js").catch(()=>{/* Network failures do not block the wall. */});});
}
