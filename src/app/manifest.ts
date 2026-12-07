import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Tract Messenger",
    short_name: "Tract",
    description: "Общение, которое всегда с вами",
    lang: "ru",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#11171e",
    theme_color: "#141a22",
    categories: ["social", "communication", "productivity"],
    icons: [
      {
        src: "/icon-192-v2.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512-v2.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-maskable-v2.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Сообщения",
        url: "/?view=chats",
        icons: [{ src: "/icon-192-v2.png", sizes: "192x192" }],
      },
      {
        name: "Избранное",
        url: "/?view=saved",
        icons: [{ src: "/icon-192-v2.png", sizes: "192x192" }],
      },
    ],
  };
}
