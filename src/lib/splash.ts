import { withBase } from "@/lib/base";

// iOS only shows a launch image whose size matches the device exactly. The
// images are plain #060a09 so the system screen blends into the animated
// in-page splash (see Splash.tsx) without a visible cut.
const DEVICES: [number, number, number][] = [
  [440, 956, 3], [430, 932, 3], [420, 912, 3], [402, 874, 3], [393, 852, 3],
  [428, 926, 3], [390, 844, 3], [414, 896, 3], [414, 896, 2], [375, 812, 3],
  [414, 736, 3], [375, 667, 2], [320, 568, 2],
  [1032, 1376, 2], [1024, 1366, 2], [834, 1210, 2], [834, 1194, 2],
  [820, 1180, 2], [834, 1112, 2], [810, 1080, 2], [768, 1024, 2],
  [744, 1133, 2],
];

export function startupImages() {
  return DEVICES.flatMap(([w, h, r]) =>
    (["portrait", "landscape"] as const).map((orientation) => {
      const [pw, ph] =
        orientation === "portrait" ? [w * r, h * r] : [h * r, w * r];
      return {
        url: withBase(`/splash/splash-${pw}x${ph}.png`),
        media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: ${orientation})`,
      };
    }),
  );
}
