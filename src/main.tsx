import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { loadMe } from "./store/me";
import { loadSnapshot } from "./store/snapshot";
import "./styles.css";
import { App } from "./App";

void loadMe();
void loadSnapshot();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
