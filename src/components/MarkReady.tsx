"use client";
import { useEffect } from "react";
import { markAppReady } from "./Splash";
export function MarkReady() {
  useEffect(() => markAppReady(), []);
  return null;
}
