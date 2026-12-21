import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ToastProvider } from "./components/ui";
import { FileReady } from "./lib/saveFile";
import { LangProvider, initLang } from "./components/Lang";
import "./styles.css";
import "./square.css";
import { applyTheme, getSaved, watchSystem } from "./lib/theme";

// Jovita HQ lives at /admin/
if (location.pathname === "/admin") location.replace("/admin/");

applyTheme(getSaved());
watchSystem();

// The language's words load first (nothing to wait for in English), so the first screen is already in the right language
initLang().finally(() => ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <LangProvider>
          <App />
          <FileReady />
        </LangProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>
));
