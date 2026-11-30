// CSS zoom scales DOM rectangles but popup positioning uses unscaled CSS pixels.
export function layoutViewport() {
  const scale = Number(document.documentElement.style.zoom) || 1;
  return { width: window.innerWidth / scale, height: window.innerHeight / scale, scale };
}

export function layoutBounds(element, scale) {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
  return { left: left / scale, top: top / scale, right: right / scale, bottom: bottom / scale,
    width: width / scale, height: height / scale };
}
