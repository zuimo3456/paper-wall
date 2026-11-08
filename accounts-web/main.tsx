import React from "react";
import {createRoot} from "react-dom/client";
import AccountsApp from "./app";
import "../app/globals.css";
import "../app/paper-motion.css";
import "./accounts.css";
import "./account-security.css";
createRoot(document.getElementById("root")!).render(<AccountsApp/>);
