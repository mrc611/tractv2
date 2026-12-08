import type { MetadataRoute } from "next";
import { withBase } from "@/lib/base";
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: withBase("/"),
    name: "Tract Messenger",
    short_name: "Tract",
    description: "Общение, которое всегда с вами",
    lang: "ru",
    start_url: withBase("/"),
    scope: withBase("/"),
    display: "standalone",
    orientation: "any",
    // Match Signal's chat canvas and navigation chrome.
    background_color: "#0e1723",
    theme_color: "#131e2c",
    categories: ["social", "communication", "productivity"],
    icons: [
      {
        src: withBase("/icon-192-v3.png"),
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: withBase("/icon-512-v3.png"),
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: withBase("/icon-maskable-v2.png"),
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Сообщения",
        url: withBase("/?view=chats"),
        icons: [{ src: withBase("/icon-192-v3.png"), sizes: "192x192" }],
      },
      {
        name: "Избранное",
        url: withBase("/?view=saved"),
        icons: [{ src: withBase("/icon-192-v3.png"), sizes: "192x192" }],
      },
    ],
  };
}
