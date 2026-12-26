import React from "react";
import { createRoot } from "react-dom/client";
import "@/styles/global.css";
import "./setup.css";
import { installMotionTokens } from "@/lib/motionDom";
import { SetupApp } from "./SetupApp";

installMotionTokens(document);

const root = document.getElementById("root");
if (!root) {
  throw new Error("CourseView setup root missing");
}

createRoot(root).render(
  <React.StrictMode>
    <SetupApp />
  </React.StrictMode>,
);
