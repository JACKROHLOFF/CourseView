import React from "react";
import { createRoot } from "react-dom/client";
import "@/styles/global.css";
import { applyAppearance, resolveAppearance, systemPrefersDark } from "@/lib/theme";
import { installMotionTokens } from "@/lib/motionDom";
import { PopupApp, readAppearanceHint } from "./PopupApp";

installMotionTokens(document);
// Before the first paint, so the popup never opens in the wrong tone.
applyAppearance(document.documentElement, resolveAppearance(readAppearanceHint(), systemPrefersDark()));

const root = document.getElementById("root");

if (!root) {
  throw new Error("CourseView popup root missing");
}

createRoot(root).render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>,
);
