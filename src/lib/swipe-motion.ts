export type SwipeSample = { x: number; time: number };

const VELOCITY_WINDOW = 80;
const FRAME = 1000 / 60;
// UIKit's fast deceleration, expressed as projected ms for a velocity in px/ms.
const DECELERATION = 0.99;
// A 0.5s, zero-bounce spring, following the SwiftUI smooth spring convention.
const RESPONSE = 500;
const FREQUENCY = (2 * Math.PI) / RESPONSE;
const SAMPLE_INTERVAL = FRAME / 2;

export function recordSwipeSample(samples: SwipeSample[], x: number, time: number) {
  if (time <= samples[samples.length - 1].time) return;
  samples.push({ x, time });
  while (samples.length > 2 && samples[1].time < time - VELOCITY_WINDOW) samples.shift();
}

export function swipeVelocity(samples: SwipeSample[], releaseTime: number) {
  const last = samples[samples.length - 1];
  const idle = Math.max(0, releaseTime - last.time - FRAME);
  if (idle >= VELOCITY_WINDOW - FRAME) return 0;

  let distance = 0;
  let duration = 0;
  let direction = 0;
  for (let index = samples.length - 1; index > 0; index -= 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    const delta = current.x - previous.x;
    if (Math.abs(delta) > 1) {
      if (direction && Math.sign(delta) !== direction) break;
      direction = Math.sign(delta);
    }
    const interval = current.time - previous.time;
    const recent = current.time - Math.max(previous.time, last.time - VELOCITY_WINDOW);
    const weight = Math.exp((current.time - last.time) / (2 * FRAME));
    distance += delta * (recent / interval) * weight;
    duration += recent * weight;
  }
  return duration ? (distance / duration) * (1 - idle / (VELOCITY_WINDOW - FRAME)) : 0;
}

export function projectedSwipeOffset(offset: number, velocity: number) {
  return offset + velocity * (DECELERATION / (1 - DECELERATION));
}

export function edgeSwipeOffset(offset: number, width: number) {
  const limit = width * 0.15;
  return (offset * limit) / (Math.abs(offset) + 2 * limit);
}

export function swipeSpring(from: number, to: number, velocity: number) {
  const displacement = from - to;
  const maxVelocity = Math.abs(displacement) * FREQUENCY;
  const toward = Math.sign(to - from);
  // Only cap motion toward the destination, to prevent crossing a page seam.
  const initialVelocity = Math.min(velocity * toward, maxVelocity) * toward;
  const drift = initialVelocity + displacement * FREQUENCY;
  const positions = [from];

  // Sample the exact critically damped solution. The browser can then run
  // all the transforms on the compositor with no JS work while settling.
  for (let i = 1; i <= (RESPONSE * 2) / SAMPLE_INTERVAL; i += 1) {
    const time = i * SAMPLE_INTERVAL;
    const remaining = (displacement + drift * time) * Math.exp(-FREQUENCY * time);
    const position = to + remaining;
    const speed = (position - positions[positions.length - 1]) / SAMPLE_INTERVAL;
    if (Math.abs(remaining) < 0.5 && Math.abs(speed) < 0.01) break;
    positions.push(position);
  }
  positions.push(to);
  return { positions, duration: (positions.length - 1) * SAMPLE_INTERVAL };
}
