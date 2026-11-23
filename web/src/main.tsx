import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import EnvironmentGate from "./EnvironmentGate";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <EnvironmentGate><App /></EnvironmentGate>
  </StrictMode>,
);
